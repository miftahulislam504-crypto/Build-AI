import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/choice_group.dart';
import 'package:build_ai/core/widgets/confirm_dialog.dart';
import 'package:build_ai/core/widgets/empty_state.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/core/widgets/status_badge.dart';
import 'package:build_ai/features/admin/application/admin_providers.dart';
import 'package:build_ai/features/admin/domain/admin.dart';
import 'package:build_ai/features/admin/presentation/admin_widgets.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

/// bKash payments: check the TrxID in the bKash app, then approve or reject. Approving applies the plan or
/// the extra messages at once and emails the owner.
class AdminPaymentsScreen extends ConsumerStatefulWidget {
  const AdminPaymentsScreen({super.key});

  @override
  ConsumerState<AdminPaymentsScreen> createState() => _AdminPaymentsScreenState();
}

class _AdminPaymentsScreenState extends ConsumerState<AdminPaymentsScreen> {
  static const List<String> _filters = <String>['pending', 'approved', 'rejected', 'all'];
  String _filter = 'pending';
  String? _busyId;

  void _reload() {
    ref.invalidate(adminPaymentsProvider(_filter));
    ref.invalidate(adminOverviewProvider);
  }

  Future<void> _approve(AdminPayment p) async {
    final sure = await confirmDialog(
      context,
      title: 'Approve this payment?',
      message: '${p.shopName}: ${p.productName}, ${taka(p.amountBdt)}, TrxID ${p.trxId}. '
          'Check it in the bKash app first. This gives the plan or the messages now.',
      confirmLabel: 'Approve',
    );
    if (!sure || !mounted) return;
    setState(() => _busyId = p.id);
    final done = await runAdminAction(context, () => ref.read(adminRepositoryProvider).approvePayment(p.id), done: 'Approved. The owner was emailed.');
    if (mounted) setState(() => _busyId = null);
    if (done) _reload();
  }

  Future<void> _reject(AdminPayment p) async {
    final values = await promptFields(
      context,
      title: 'Reject this payment',
      message: 'The owner reads the reason in an email.',
      fields: const <AdminField>[AdminField('Reason', hint: 'For example: the amount was too low', lines: 2, maxLength: 300)],
      confirmLabel: 'Reject',
    );
    if (values == null || values.first.isEmpty || !mounted) return;
    setState(() => _busyId = p.id);
    final done = await runAdminAction(context, () => ref.read(adminRepositoryProvider).rejectPayment(p.id, values.first), done: 'Rejected. The owner was emailed.');
    if (mounted) setState(() => _busyId = null);
    if (done) _reload();
  }

  @override
  Widget build(BuildContext context) {
    final payments = ref.watch(adminPaymentsProvider(_filter));
    final text = Theme.of(context).textTheme;

    return ScreenScaffold(
      title: 'Payments',
      subtitle: 'bKash TrxID payments',
      onBack: () => context.go('/more/admin'),
      children: <Widget>[
        ChoiceGroup<String>(
          options: _filters,
          selected: _filter,
          labelOf: (f) => f[0].toUpperCase() + f.substring(1),
          onChanged: (f) => setState(() => _filter = f),
        ),
        const SizedBox(height: AppSpacing.l),
        adminAsync<List<AdminPayment>>(
          payments,
          onRetry: _reload,
          builder: (rows) {
            if (rows.isEmpty) {
              return const EmptyState(title: 'Nothing here', message: 'No payments with this status.');
            }
            return Column(
              children: <Widget>[
                for (final p in rows)
                  AdminCard(
                    children: <Widget>[
                      Row(
                        children: <Widget>[
                          Expanded(child: Text('${p.productName} - ${taka(p.amountBdt)}', style: text.titleSmall)),
                          StatusBadge(label: p.status == 'approved' ? 'Approved' : p.status == 'rejected' ? 'Rejected' : 'Waiting', filled: p.status == 'approved'),
                        ],
                      ),
                      const SizedBox(height: AppSpacing.xs),
                      Text(p.shopName, style: text.bodyMedium),
                      Text('TrxID ${p.trxId}  from ${p.senderPhone}', style: text.bodyMedium),
                      Text(
                        '${dateTimeLabel(p.createdAt)}${p.verifiedBy == null ? '' : '  (checked by ${p.verifiedBy == 'sms' ? 'bKash message' : 'admin'})'}',
                        style: text.bodySmall?.copyWith(color: AppColors.gray500),
                      ),
                      if (p.note != null) ...<Widget>[
                        const SizedBox(height: AppSpacing.xs),
                        Text(p.note!, style: text.bodySmall),
                      ],
                      if (p.status == 'pending') ...<Widget>[
                        const SizedBox(height: AppSpacing.m),
                        Row(
                          children: <Widget>[
                            Expanded(
                              child: AppButton(label: 'Approve', loading: _busyId == p.id, onPressed: _busyId == null ? () => _approve(p) : null),
                            ),
                            const SizedBox(width: AppSpacing.s),
                            Expanded(
                              child: AppButton(label: 'Reject', style: AppButtonStyle.outlined, onPressed: _busyId == null ? () => _reject(p) : null),
                            ),
                          ],
                        ),
                      ],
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
