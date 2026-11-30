import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/utils/number_parse.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/app_input.dart';
import 'package:build_ai/core/widgets/choice_group.dart';
import 'package:build_ai/core/widgets/form_label.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/features/ad_plan/application/ad_plan_providers.dart';
import 'package:build_ai/features/ad_plan/domain/ad_plan.dart';
import 'package:build_ai/features/ad_plan/presentation/ad_plan_view.dart';
import 'package:build_ai/features/content/presentation/content_screen.dart' show ItemPickerSheet;
import 'package:build_ai/features/inventory/domain/item.dart';
import 'package:build_ai/features/shop/application/shop_providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

const String _fromInventory = 'item';
const String _typedIn = 'manual';

/// Build a day-by-day ad plan with an exact budget split. The plan is written by a background job: the
/// screen shows its progress, and the finished plan stays in History.
class AdPlanScreen extends ConsumerStatefulWidget {
  const AdPlanScreen({super.key});

  @override
  ConsumerState<AdPlanScreen> createState() => _AdPlanScreenState();
}

class _AdPlanScreenState extends ConsumerState<AdPlanScreen> {
  final _name = TextEditingController();
  final _about = TextEditingController();
  final _price = TextEditingController();
  final _notes = TextEditingController();
  final _districts = TextEditingController();
  final _amount = TextEditingController();
  final _days = TextEditingController(text: '14');

  String _goal = AdPlanGoal.whatsapp;
  String _source = _fromInventory;
  String? _category;
  String? _language;
  String _mode = AdPlanBudgetMode.daily;
  final Set<String> _divisions = <String>{};
  Item? _item;

  bool _busy = false;
  String? _error;

  /// The plan being watched: the one just started, or one still running from an earlier visit.
  String? _activeId;

  /// Plans the owner has closed, so a stale history never brings them back.
  final Set<String> _dismissed = <String>{};

  @override
  void dispose() {
    _name.dispose();
    _about.dispose();
    _price.dispose();
    _notes.dispose();
    _districts.dispose();
    _amount.dispose();
    _days.dispose();
    super.dispose();
  }

  /// The plan text follows the shop's reply language; "both" means Bengali.
  String get _languageOrDefault {
    final chosen = _language;
    if (chosen != null) return chosen;
    final shopLanguage = ref.read(currentShopProvider).valueOrNull?.replyLanguage;
    return shopLanguage == 'en' ? AdPlanLanguage.en : AdPlanLanguage.bn;
  }

  Future<void> _chooseItem() async {
    final picked = await showModalBottomSheet<Item>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => const ItemPickerSheet(),
    );
    if (picked != null && mounted) setState(() => _item = picked);
  }

  /// The request, or a message about what is missing. The server checks everything again.
  (Map<String, dynamic>?, String?) _request(AdPlanStatus? status) {
    final Map<String, dynamic> product;
    if (_source == _fromInventory) {
      final item = _item;
      if (item == null) return (null, 'Choose a product from your inventory, or type it in.');
      product = <String, dynamic>{'type': 'item', 'item_id': item.id};
    } else {
      final name = _name.text.trim();
      if (name.isEmpty) return (null, 'Write the name of the product.');
      final priceText = _price.text.trim();
      final price = priceText.isEmpty ? null : parseWholeNumber(priceText);
      if (priceText.isNotEmpty && price == null) return (null, 'The price must be a whole number of taka.');
      product = <String, dynamic>{'type': 'manual', 'name': name, 'about': _about.text.trim(), 'price': price};
    }

    final amount = parseWholeNumber(_amount.text);
    if (amount == null || amount < 1) return (null, 'Enter your budget as a whole number of taka.');
    final days = parseWholeNumber(_days.text);
    final minDays = status?.minDays ?? 7;
    final maxDays = status?.maxDays ?? 30;
    if (days == null || days < minDays || days > maxDays) return (null, 'Choose how long the ads run: $minDays to $maxDays days.');
    final minDaily = status?.minDailyBudget ?? 100;
    final daily = _mode == AdPlanBudgetMode.daily ? amount : (amount / days).round();
    if (daily < minDaily) return (null, 'The budget is too small. Plan for at least ${taka(minDaily)} a day.');

    return (
      <String, dynamic>{
        'goal': _goal,
        'language': _languageOrDefault,
        'category': _category ?? '',
        'product': product,
        'notes': _notes.text.trim(),
        'area': <String, dynamic>{'divisions': _divisions.toList(), 'districts': _districts.text.trim()},
        'budget': <String, dynamic>{'mode': _mode, 'amount': amount, 'days': days},
      },
      null,
    );
  }

  Future<void> _start() async {
    if (_busy) return;
    final (request, problem) = _request(ref.read(adPlanStatusProvider).valueOrNull);
    if (request == null) {
      setState(() => _error = problem);
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final id = await ref.read(adPlanRepositoryProvider).start(request);
      if (!mounted) return;
      setState(() => _activeId = id);
      ref.invalidate(adPlanStatusProvider);
      ref.invalidate(adPlanHistoryProvider);
    } on AdPlanException catch (e) {
      if (!mounted) return;
      setState(() => _error = e.message);
      if (e.limitReached || e.busy) ref.invalidate(adPlanStatusProvider);
      if (e.busy) ref.invalidate(adPlanHistoryProvider);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _close(String id) {
    setState(() {
      _dismissed.add(id);
      _activeId = null;
      _error = null;
    });
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    // The plan's default language follows the shop, which may load after this screen opens.
    ref.watch(currentShopProvider);
    final status = ref.watch(adPlanStatusProvider).valueOrNull;
    final history = ref.watch(adPlanHistoryProvider).valueOrNull ?? const <AdPlan>[];

    String? running;
    for (final plan in history) {
      if (plan.isRunning && !_dismissed.contains(plan.id)) {
        running = plan.id;
        break;
      }
    }
    final activeId = _activeId ?? running;

    if (activeId != null) {
      // When the plan ends, the credits and the history change.
      ref.listen<AsyncValue<AdPlan?>>(adPlanLiveProvider(activeId), (previous, next) {
        final wasRunning = previous?.valueOrNull?.isRunning ?? true;
        final nowRunning = next.valueOrNull?.isRunning ?? true;
        if (wasRunning && !nowRunning) {
          ref.invalidate(adPlanStatusProvider);
          ref.invalidate(adPlanHistoryProvider);
        }
      });
    }

    return ScreenScaffold(
      title: 'Ad plan',
      subtitle: 'A day-by-day plan with an exact budget split',
      onBack: () => context.go('/more'),
      children: <Widget>[
        Row(
          children: <Widget>[
            Expanded(
              child: Text(
                status == null ? 'Ad plans' : 'Ad plans left this month: ${status.credits.left} of ${status.credits.limit}',
                style: text.bodyMedium?.copyWith(color: AppColors.gray500),
              ),
            ),
            TextButton(onPressed: () => context.go('/more/ad-plan/history'), child: const Text('History')),
          ],
        ),
        const SizedBox(height: AppSpacing.s),
        if (activeId != null) _activePlan(activeId, text) else ..._form(status, text),
      ],
    );
  }

  Widget _activePlan(String id, TextTheme text) {
    final live = ref.watch(adPlanLiveProvider(id));
    return live.when(
      loading: () => const Center(child: Padding(padding: EdgeInsets.all(AppSpacing.xl), child: CircularProgressIndicator())),
      error: (_, __) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          const InlineNotice.error('The plan could not be loaded. Check your connection. It is saved in History when it is ready.'),
          const SizedBox(height: AppSpacing.m),
          AppButton(label: 'Try again', style: AppButtonStyle.outlined, onPressed: () => ref.invalidate(adPlanLiveProvider(id))),
        ],
      ),
      data: (plan) {
        if (plan == null) {
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: <Widget>[
              const InlineNotice.info('That plan was not found. It may have been deleted.'),
              const SizedBox(height: AppSpacing.m),
              AppButton(label: 'Make a new plan', style: AppButtonStyle.outlined, onPressed: () => _close(id)),
            ],
          );
        }
        if (plan.isRunning) return _progress(plan, text);
        if (plan.isFailed || !plan.isDone) {
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: <Widget>[
              InlineNotice.error(plan.failureMessage),
              const SizedBox(height: AppSpacing.m),
              AppButton(label: 'Back to the form', style: AppButtonStyle.outlined, onPressed: () => _close(id)),
            ],
          );
        }
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: <Widget>[
            Text(plan.title, style: text.titleLarge),
            const SizedBox(height: AppSpacing.xs),
            Text(
              '${AdPlanGoal.label(plan.goal)}. Saved in History: open it again for free.',
              style: text.bodySmall?.copyWith(color: AppColors.gray500),
            ),
            const SizedBox(height: AppSpacing.l),
            AdPlanView(plan: plan),
            const SizedBox(height: AppSpacing.xl),
            AppButton(label: 'Make another plan', icon: Icons.add, style: AppButtonStyle.outlined, expand: true, onPressed: () => _close(id)),
          ],
        );
      },
    );
  }

  Widget _progress(AdPlan plan, TextTheme text) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: <Widget>[
        Text('Writing your plan for ${plan.title.isEmpty ? 'your product' : plan.title}', style: text.titleMedium),
        const SizedBox(height: AppSpacing.m),
        const LinearProgressIndicator(minHeight: 2),
        const SizedBox(height: AppSpacing.m),
        Text(
          'This takes a minute or two. The AI thinks the plan through and then checks it. You can leave this screen: the plan is saved in History, and you get an email when it is ready if the Ad plan alert is on in Settings.',
          style: text.bodyMedium?.copyWith(color: AppColors.gray500),
        ),
      ],
    );
  }

  List<Widget> _form(AdPlanStatus? status, TextTheme text) {
    final language = _languageOrDefault;
    final minDaily = status?.minDailyBudget ?? 100;
    return <Widget>[
      if (status != null && !status.configured) ...<Widget>[
        const InlineNotice.error('The AI service is not set up on the server yet, so plans cannot be made.'),
        const SizedBox(height: AppSpacing.m),
      ],
      const FormLabel('What are the ads for?'),
      ChoiceGroup<String>(
        options: AdPlanGoal.all,
        selected: _goal,
        labelOf: AdPlanGoal.label,
        onChanged: (value) => setState(() => _goal = value),
      ),
      const SizedBox(height: AppSpacing.s),
      Text(AdPlanGoal.hint(_goal), style: text.bodySmall?.copyWith(color: AppColors.gray500)),
      const FormLabel('Product'),
      ChoiceGroup<String>(
        options: const <String>[_fromInventory, _typedIn],
        selected: _source,
        labelOf: (s) => s == _fromInventory ? 'From inventory' : 'Type it in',
        onChanged: (value) => setState(() {
          _source = value;
          _error = null;
        }),
      ),
      const SizedBox(height: AppSpacing.m),
      if (_source == _fromInventory) _itemSection(text) else ..._manualSection(),
      const FormLabel('Category (optional)'),
      ChoiceGroup<String>(
        options: AdPlanCategory.all.map((c) => c.key).toList(),
        selected: _category,
        labelOf: (key) => AdPlanCategory.all.firstWhere((c) => c.key == key).label,
        onChanged: (value) => setState(() => _category = value),
      ),
      const FormLabel('Where to show the ads', help: 'Choose divisions, or leave all unselected for the whole of Bangladesh.'),
      Wrap(
        spacing: AppSpacing.s,
        runSpacing: AppSpacing.s,
        children: <Widget>[
          for (final division in AdPlanDivision.all)
            FilterChip(
              label: Text(division.label),
              selected: _divisions.contains(division.key),
              onSelected: (on) => setState(() => on ? _divisions.add(division.key) : _divisions.remove(division.key)),
            ),
        ],
      ),
      const SizedBox(height: AppSpacing.m),
      TextField(
        controller: _districts,
        maxLength: 200,
        decoration: appInputDecoration(label: 'Districts or areas (optional)', hint: 'For example Mirpur, Uttara'),
      ),
      const FormLabel('Budget'),
      ChoiceGroup<String>(
        options: AdPlanBudgetMode.all,
        selected: _mode,
        labelOf: AdPlanBudgetMode.label,
        onChanged: (value) => setState(() => _mode = value),
      ),
      const SizedBox(height: AppSpacing.m),
      TextField(
        controller: _amount,
        keyboardType: TextInputType.number,
        decoration: appInputDecoration(
          label: _mode == AdPlanBudgetMode.daily ? 'Daily budget in taka' : 'Total budget in taka',
          hint: 'At least ${taka(minDaily)} a day',
        ),
      ),
      const SizedBox(height: AppSpacing.m),
      TextField(
        controller: _days,
        keyboardType: TextInputType.number,
        decoration: appInputDecoration(label: 'How many days', hint: '${status?.minDays ?? 7} to ${status?.maxDays ?? 30}'),
      ),
      const FormLabel('Language of the plan', help: 'The ad copies are always in Bengali.'),
      ChoiceGroup<String>(
        options: AdPlanLanguage.all,
        selected: language,
        labelOf: AdPlanLanguage.label,
        onChanged: (value) => setState(() => _language = value),
      ),
      const SizedBox(height: AppSpacing.m),
      TextField(
        controller: _notes,
        minLines: 2,
        maxLines: 4,
        maxLength: 600,
        decoration: appInputDecoration(label: 'Notes (optional)', hint: 'An offer you really run, a deadline, anything the plan should know'),
      ),
      const SizedBox(height: AppSpacing.xl),
      AppButton(
        label: 'Make the plan',
        icon: Icons.campaign_outlined,
        loading: _busy,
        expand: true,
        onPressed: status != null && !status.configured ? null : _start,
      ),
      const SizedBox(height: AppSpacing.s),
      Text(
        'Uses 1 ad plan credit. If the plan cannot be made, the credit is given back. The plan uses only the facts you give and rough benchmark ranges: check everything in Ads Manager before you spend money.',
        style: text.bodySmall?.copyWith(color: AppColors.gray500),
      ),
      if (_error != null) ...<Widget>[
        const SizedBox(height: AppSpacing.l),
        InlineNotice.error(_error!),
      ],
    ];
  }

  Widget _itemSection(TextTheme text) {
    final item = _item;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        if (item != null) ...<Widget>[
          Text(item.name, style: text.titleSmall),
          const SizedBox(height: AppSpacing.xs),
          Text('The plan uses this product\'s name, description, price and sizes.', style: text.bodySmall?.copyWith(color: AppColors.gray500)),
          const SizedBox(height: AppSpacing.s),
        ],
        AppButton(
          label: item == null ? 'Choose a product' : 'Choose another',
          icon: Icons.inventory_2_outlined,
          style: AppButtonStyle.outlined,
          onPressed: _chooseItem,
        ),
      ],
    );
  }

  List<Widget> _manualSection() {
    return <Widget>[
      TextField(controller: _name, maxLength: 120, decoration: appInputDecoration(label: 'Product name')),
      const SizedBox(height: AppSpacing.s),
      TextField(
        controller: _about,
        minLines: 2,
        maxLines: 5,
        maxLength: 600,
        decoration: appInputDecoration(label: 'About the product (optional)', hint: 'What it is, what is good about it'),
      ),
      const SizedBox(height: AppSpacing.s),
      TextField(
        controller: _price,
        keyboardType: TextInputType.number,
        decoration: appInputDecoration(label: 'Price in taka (optional)', hint: 'Ad copies only name this price'),
      ),
    ];
  }
}
