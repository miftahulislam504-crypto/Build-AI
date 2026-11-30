import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/core/widgets/status_badge.dart';
import 'package:build_ai/features/admin/application/admin_providers.dart';
import 'package:build_ai/features/admin/domain/admin.dart';
import 'package:build_ai/features/admin/presentation/admin_widgets.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

/// Plan prices and limits, extra message packs, and the payment settings (the bKash number and the rules).
/// Plan and pack prices are drafts until the real cost per reply is measured (plan section 12).
class AdminPlansScreen extends ConsumerStatefulWidget {
  const AdminPlansScreen({super.key});

  @override
  ConsumerState<AdminPlansScreen> createState() => _AdminPlansScreenState();
}

class _AdminPlansScreenState extends ConsumerState<AdminPlansScreen> {
  bool _busy = false;

  void _reload() => ref.invalidate(adminPlansProvider);

  Future<void> _save(Future<void> Function() action, String done) async {
    setState(() => _busy = true);
    final ok = await runAdminAction(context, action, done: done);
    if (mounted) setState(() => _busy = false);
    if (ok) _reload();
  }

  int? _number(String text) => int.tryParse(text.replaceAll(',', '').trim());

  Future<void> _editPlan(AdminPlan p) async {
    final v = await promptFields(
      context,
      title: 'Edit ${p.name}',
      fields: <AdminField>[
        AdminField('Name', initial: p.name, maxLength: 40),
        AdminField('Price per month (taka)', initial: '${p.priceBdt}', number: true),
        AdminField('AI replies per day', initial: '${p.aiRepliesPerDay}', number: true),
        AdminField('Channels', initial: '${p.channels}', number: true),
        AdminField('Content credits per month', initial: '${p.contentCreditsPerMonth}', number: true),
        AdminField('Ad plans per month', initial: '${p.adPlansPerMonth}', number: true),
      ],
      confirmLabel: 'Save',
    );
    if (v == null || !mounted) return;
    final numbers = <int?>[for (var i = 1; i < v.length; i++) _number(v[i])];
    if (v[0].isEmpty || numbers.contains(null)) {
      adminSnack(context, 'Fill every field. The numbers must be whole numbers.');
      return;
    }
    await _save(
      () => ref.read(adminRepositoryProvider).updatePlan(p.id, <String, dynamic>{
        'name': v[0],
        'price_bdt': numbers[0],
        'ai_replies_per_day': numbers[1],
        'channels': numbers[2],
        'content_credits_per_month': numbers[3],
        'ad_plans_per_month': numbers[4],
      }),
      'Plan saved. New payments use the new price.',
    );
  }

  Future<void> _editPack(AdminPack p) async {
    final v = await promptFields(
      context,
      title: 'Edit ${p.name}',
      fields: <AdminField>[
        AdminField('Name', initial: p.name, maxLength: 80),
        AdminField('Messages in the pack', initial: '${p.replies}', number: true),
        AdminField('Price (taka)', initial: '${p.priceBdt}', number: true),
      ],
      confirmLabel: 'Save',
    );
    if (v == null || !mounted) return;
    final replies = _number(v[1]);
    final price = _number(v[2]);
    if (v[0].isEmpty || replies == null || price == null) {
      adminSnack(context, 'Fill every field. The numbers must be whole numbers.');
      return;
    }
    await _save(
      () => ref.read(adminRepositoryProvider).updatePack(p.id, <String, dynamic>{'name': v[0], 'replies': replies, 'price_bdt': price}),
      'Pack saved.',
    );
  }

  Future<void> _editSettings(AdminBillingSettings s) async {
    final v = await promptFields(
      context,
      title: 'Payment settings',
      fields: <AdminField>[
        AdminField('bKash number', hint: '01XXXXXXXXX', initial: s.bkashNumber, maxLength: 14),
        AdminField('Note shown to the owner', initial: s.instructions, lines: 3, maxLength: 1500),
        AdminField('Plan length (days)', initial: '${s.periodDays}', number: true),
        AdminField('Grace days after the end date', initial: '${s.graceDays}', number: true),
        AdminField('Reminder email (days before the end)', initial: '${s.remindDays}', number: true),
        AdminField('Payments per shop per day', initial: '${s.submitsPerDay}', number: true),
        AdminField('Payments waiting per shop', initial: '${s.maxPending}', number: true),
        AdminField('Use a bKash message up to (days old)', initial: '${s.receiptMaxAgeDays}', number: true),
      ],
      confirmLabel: 'Save',
    );
    if (v == null || !mounted) return;
    final numbers = <int?>[for (var i = 2; i < v.length; i++) _number(v[i])];
    if (numbers.contains(null)) {
      adminSnack(context, 'The day and limit fields must be whole numbers.');
      return;
    }
    await _save(
      () => ref.read(adminRepositoryProvider).updateSettings(<String, dynamic>{
        'bkash_number': v[0],
        'instructions': v[1],
        'period_days': numbers[0],
        'grace_days': numbers[1],
        'remind_days': numbers[2],
        'submits_per_day': numbers[3],
        'max_pending': numbers[4],
        'receipt_max_age_days': numbers[5],
      }),
      'Settings saved.',
    );
  }

  @override
  Widget build(BuildContext context) {
    final data = ref.watch(adminPlansProvider);
    final text = Theme.of(context).textTheme;

    return ScreenScaffold(
      title: 'Plans and payments',
      subtitle: 'Prices are drafts until the real cost per reply is measured',
      onBack: () => context.go('/more/admin'),
      children: <Widget>[
        adminAsync<AdminPlansData>(
          data,
          onRetry: _reload,
          builder: (d) => Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              Text('Payment settings', style: text.titleMedium),
              const SizedBox(height: AppSpacing.s),
              AdminCard(
                children: <Widget>[
                  Row(
                    children: <Widget>[
                      Expanded(child: Text(d.settings.bkashNumber.isEmpty ? 'No bKash number yet' : 'bKash ${d.settings.bkashNumber}', style: text.titleSmall)),
                      StatusBadge(label: d.settings.enabled ? 'Open' : 'Closed', filled: d.settings.enabled),
                    ],
                  ),
                  const SizedBox(height: AppSpacing.xs),
                  Text(
                    'Plan ${d.settings.periodDays} days, grace ${d.settings.graceDays} days, reminder ${d.settings.remindDays} days before. '
                    '${d.settings.submitsPerDay} payments a day and ${d.settings.maxPending} waiting per shop.',
                    style: text.bodyMedium,
                  ),
                  const SizedBox(height: AppSpacing.m),
                  SwitchListTile(
                    contentPadding: EdgeInsets.zero,
                    title: const Text('Accept payments'),
                    subtitle: const Text('Owners can pay on the billing page. Needs a bKash number.'),
                    value: d.settings.enabled,
                    onChanged: _busy
                        ? null
                        : (value) => _save(() => ref.read(adminRepositoryProvider).updateSettings(<String, dynamic>{'enabled': value}),
                            value ? 'Payments are open.' : 'Payments are closed.'),
                  ),
                  SwitchListTile(
                    contentPadding: EdgeInsets.zero,
                    title: const Text('Approve matching bKash messages by itself'),
                    subtitle: const Text(
                      'Off: a match is only noted and you approve it. On: a forwarded bKash message with the same TrxID, '
                      'a high enough amount and the same number approves the payment at once.',
                    ),
                    value: d.settings.autoApprove,
                    onChanged: _busy
                        ? null
                        : (value) => _save(() => ref.read(adminRepositoryProvider).updateSettings(<String, dynamic>{'auto_approve': value}),
                            value ? 'Automatic approval is on.' : 'Automatic approval is off.'),
                  ),
                  if (d.settings.autoApprove)
                    const Padding(
                      padding: EdgeInsets.only(top: AppSpacing.s),
                      child: InlineNotice.info('A text message from a fake sender could imitate a bKash message. Keep an eye on the approved payments.'),
                    ),
                  const SizedBox(height: AppSpacing.s),
                  AppButton(label: 'Edit payment settings', style: AppButtonStyle.outlined, onPressed: _busy ? null : () => _editSettings(d.settings)),
                ],
              ),
              const SizedBox(height: AppSpacing.xl),
              Text('Plans', style: text.titleMedium),
              const SizedBox(height: AppSpacing.s),
              for (final p in d.plans)
                AdminCard(
                  children: <Widget>[
                    Row(
                      children: <Widget>[
                        Expanded(child: Text('${p.name} - ${taka(p.priceBdt)} a month', style: text.titleSmall)),
                        StatusBadge(label: p.isActive ? 'On sale' : 'Hidden', filled: p.isActive),
                      ],
                    ),
                    const SizedBox(height: AppSpacing.xs),
                    Text(
                      '${groupDigits(p.aiRepliesPerDay)} AI replies a day, ${p.channels} channels, '
                      '${p.contentCreditsPerMonth} content credits, ${p.adPlansPerMonth} ad plans a month',
                      style: text.bodyMedium,
                    ),
                    const SizedBox(height: AppSpacing.m),
                    Row(
                      children: <Widget>[
                        Expanded(child: AppButton(label: 'Edit', style: AppButtonStyle.outlined, onPressed: _busy ? null : () => _editPlan(p))),
                        const SizedBox(width: AppSpacing.s),
                        Expanded(
                          child: AppButton(
                            label: p.isActive ? 'Hide' : 'Put on sale',
                            style: AppButtonStyle.outlined,
                            onPressed: _busy
                                ? null
                                : () => _save(() => ref.read(adminRepositoryProvider).updatePlan(p.id, <String, dynamic>{'is_active': !p.isActive}),
                                    p.isActive ? 'Plan hidden.' : 'Plan on sale.'),
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              const SizedBox(height: AppSpacing.l),
              Text('Extra message packs', style: text.titleMedium),
              const SizedBox(height: AppSpacing.s),
              for (final p in d.packs)
                AdminCard(
                  children: <Widget>[
                    Row(
                      children: <Widget>[
                        Expanded(child: Text('${p.name} - ${taka(p.priceBdt)}', style: text.titleSmall)),
                        StatusBadge(label: p.isActive ? 'On sale' : 'Hidden', filled: p.isActive),
                      ],
                    ),
                    const SizedBox(height: AppSpacing.m),
                    Row(
                      children: <Widget>[
                        Expanded(child: AppButton(label: 'Edit', style: AppButtonStyle.outlined, onPressed: _busy ? null : () => _editPack(p))),
                        const SizedBox(width: AppSpacing.s),
                        Expanded(
                          child: AppButton(
                            label: p.isActive ? 'Hide' : 'Put on sale',
                            style: AppButtonStyle.outlined,
                            onPressed: _busy
                                ? null
                                : () => _save(() => ref.read(adminRepositoryProvider).updatePack(p.id, <String, dynamic>{'is_active': !p.isActive}),
                                    p.isActive ? 'Pack hidden.' : 'Pack on sale.'),
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
            ],
          ),
        ),
      ],
    );
  }
}
