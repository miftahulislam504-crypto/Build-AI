import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/app_input.dart';
import 'package:build_ai/core/widgets/confirm_dialog.dart';
import 'package:build_ai/core/widgets/empty_state.dart';
import 'package:build_ai/core/widgets/key_value_row.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/core/widgets/status_badge.dart';
import 'package:build_ai/features/admin/application/admin_providers.dart';
import 'package:build_ai/features/admin/domain/admin.dart';
import 'package:build_ai/features/admin/presentation/admin_widgets.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

/// Find a shop by its name or its owner's email.
class AdminShopsScreen extends ConsumerStatefulWidget {
  const AdminShopsScreen({super.key});

  @override
  ConsumerState<AdminShopsScreen> createState() => _AdminShopsScreenState();
}

class _AdminShopsScreenState extends ConsumerState<AdminShopsScreen> {
  final _search = TextEditingController();
  String _query = '';

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final shops = ref.watch(adminShopsProvider(_query));
    final text = Theme.of(context).textTheme;

    return ScreenScaffold(
      title: 'Shops',
      subtitle: 'Newest first',
      onBack: () => context.go('/more/admin'),
      children: <Widget>[
        TextField(
          controller: _search,
          textInputAction: TextInputAction.search,
          maxLength: 80,
          onSubmitted: (value) => setState(() => _query = value.trim()),
          decoration: appInputDecoration(
            label: 'Shop name or owner email',
            suffixIcon: IconButton(
              icon: const Icon(Icons.search),
              tooltip: 'Search',
              onPressed: () => setState(() => _query = _search.text.trim()),
            ),
          ),
        ),
        const SizedBox(height: AppSpacing.m),
        adminAsync<List<AdminShopRow>>(
          shops,
          onRetry: () => ref.invalidate(adminShopsProvider(_query)),
          builder: (rows) {
            if (rows.isEmpty) return const EmptyState(title: 'No shops found', message: 'Try another name or email.');
            return Column(
              children: <Widget>[
                for (final s in rows)
                  AdminCard(
                    onTap: () => context.go('/more/admin/shops/${s.shopId}'),
                    children: <Widget>[
                      Row(
                        children: <Widget>[
                          Expanded(child: Text(s.shopName, style: text.titleSmall)),
                          StatusBadge(label: s.planId ?? 'No plan', filled: s.planId != null),
                        ],
                      ),
                      Text(s.ownerEmail ?? 'No email', style: text.bodyMedium),
                      Text(
                        '${s.planExpiresAt == null ? '' : 'Plan ends ${dateLabel(s.planExpiresAt)}. '}AI: ${s.aiState}',
                        style: text.bodySmall?.copyWith(color: AppColors.gray500),
                      ),
                    ],
                  ),
              ],
            );
          },
        ),
      ],
    );
  }
}

/// One shop: its plan, extra messages, recent use and payments, with the operator's actions.
class AdminShopScreen extends ConsumerStatefulWidget {
  const AdminShopScreen({super.key, required this.shopId});

  final String shopId;

  @override
  ConsumerState<AdminShopScreen> createState() => _AdminShopScreenState();
}

class _AdminShopScreenState extends ConsumerState<AdminShopScreen> {
  bool _busy = false;

  void _reload() {
    ref.invalidate(adminShopProvider(widget.shopId));
    ref.invalidate(adminOverviewProvider);
  }

  Future<void> _run(Future<void> Function() action, String done) async {
    setState(() => _busy = true);
    final ok = await runAdminAction(context, action, done: done);
    if (mounted) setState(() => _busy = false);
    if (ok) _reload();
  }

  Future<void> _givePlan() async {
    final values = await promptFields(
      context,
      title: 'Give a plan',
      message: 'The same plan that is still running gets the days added. Anything else starts now. '
          'The AI agent is switched on.',
      fields: const <AdminField>[
        AdminField('Plan id', hint: 'starter, growth, pro or scale'),
        AdminField('Days', initial: '30', number: true),
        AdminField('Note (optional)', hint: 'For example: 7 day trial', maxLength: 200),
      ],
      confirmLabel: 'Give plan',
    );
    if (values == null || !mounted) return;
    final days = int.tryParse(values[1]);
    if (values[0].isEmpty || days == null) {
      adminSnack(context, 'Type a plan id and the number of days.');
      return;
    }
    await _run(
      () => ref.read(adminRepositoryProvider).grantPlan(shopId: widget.shopId, planId: values[0].toLowerCase(), days: days, note: values[2]),
      'Plan given.',
    );
  }

  Future<void> _endPlan() async {
    final sure = await confirmDialog(
      context,
      title: 'End this plan now?',
      message: 'The AI agent stops answering customers of this shop. Extra messages are kept.',
      confirmLabel: 'End plan',
    );
    if (!sure || !mounted) return;
    await _run(() => ref.read(adminRepositoryProvider).endPlan(widget.shopId), 'Plan ended.');
  }

  Future<void> _credits() async {
    final values = await promptFields(
      context,
      title: 'Extra messages',
      message: 'A positive number adds messages, a negative number takes them back. The balance cannot go below zero.',
      fields: const <AdminField>[
        AdminField('Messages', hint: '500 or -100', number: true),
        AdminField('Why', hint: 'Written in the log', maxLength: 200),
      ],
      confirmLabel: 'Save',
    );
    if (values == null || !mounted) return;
    final delta = int.tryParse(values[0]);
    if (delta == null || delta == 0 || values[1].isEmpty) {
      adminSnack(context, 'Type a number that is not zero, and a reason.');
      return;
    }
    await _run(() => ref.read(adminRepositoryProvider).addCredits(shopId: widget.shopId, delta: delta, note: values[1]), 'Saved.');
  }

  @override
  Widget build(BuildContext context) {
    final detail = ref.watch(adminShopProvider(widget.shopId));
    final text = Theme.of(context).textTheme;

    return ScreenScaffold(
      title: detail.valueOrNull?.shopName ?? 'Shop',
      subtitle: detail.valueOrNull?.ownerEmail,
      onBack: () => context.go('/more/admin/shops'),
      children: <Widget>[
        adminAsync<AdminShopDetail>(
          detail,
          onRetry: _reload,
          builder: (d) => Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              const Divider(),
              KeyValueRow(label: 'Plan', value: d.planName ?? d.planId ?? 'No plan'),
              const Divider(),
              KeyValueRow(label: 'Plan ends', value: d.planId == null ? '-' : (d.planExpiresAt == null ? 'No end date' : dateLabel(d.planExpiresAt))),
              const Divider(),
              KeyValueRow(label: 'AI state', value: d.aiState),
              const Divider(),
              KeyValueRow(label: 'Extra messages', value: groupDigits(d.extraMessages)),
              const Divider(),
              const SizedBox(height: AppSpacing.l),
              AppButton(label: 'Give a plan', expand: true, loading: _busy, onPressed: _busy ? null : _givePlan),
              const SizedBox(height: AppSpacing.s),
              AppButton(label: 'Add or take back messages', expand: true, style: AppButtonStyle.outlined, onPressed: _busy ? null : _credits),
              if (d.planId != null) ...<Widget>[
                const SizedBox(height: AppSpacing.s),
                AppButton(label: 'End plan now', expand: true, style: AppButtonStyle.outlined, onPressed: _busy ? null : _endPlan),
              ],
              const SizedBox(height: AppSpacing.xl),
              Text('Last 7 days', style: text.titleSmall),
              const SizedBox(height: AppSpacing.s),
              if (d.usage.isEmpty)
                Text('No AI replies yet.', style: text.bodyMedium?.copyWith(color: AppColors.gray500))
              else
                for (final u in d.usage)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 2),
                    child: Text('${u.day}: ${u.aiReplies} from the plan, ${u.creditReplies} from extra messages', style: text.bodyMedium),
                  ),
              const SizedBox(height: AppSpacing.xl),
              Text('Plan history', style: text.titleSmall),
              const SizedBox(height: AppSpacing.s),
              if (d.grants.isEmpty)
                Text('Nothing yet.', style: text.bodyMedium?.copyWith(color: AppColors.gray500))
              else
                for (final g in d.grants)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 2),
                    child: Text(
                      '${dateLabel(g.createdAt)}: ${g.kind}${g.planId == null ? '' : ' ${g.planId}'}'
                      '${g.endsAt == null ? '' : ', until ${dateLabel(g.endsAt)}'}${g.note == null ? '' : ' (${g.note})'}',
                      style: text.bodyMedium,
                    ),
                  ),
              const SizedBox(height: AppSpacing.xl),
              Text('Payments', style: text.titleSmall),
              const SizedBox(height: AppSpacing.s),
              if (d.payments.isEmpty)
                Text('No payments.', style: text.bodyMedium?.copyWith(color: AppColors.gray500))
              else
                for (final p in d.payments)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 2),
                    child: Text('${dateLabel(p.createdAt)}: ${p.productName} ${taka(p.amountBdt)}, ${p.status}, TrxID ${p.trxId}', style: text.bodyMedium),
                  ),
            ],
          ),
        ),
      ],
    );
  }
}
