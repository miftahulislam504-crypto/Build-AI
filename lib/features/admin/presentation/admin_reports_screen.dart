import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/app_input.dart';
import 'package:build_ai/core/widgets/choice_group.dart';
import 'package:build_ai/core/widgets/confirm_dialog.dart';
import 'package:build_ai/core/widgets/empty_state.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/core/widgets/status_badge.dart';
import 'package:build_ai/features/admin/application/admin_providers.dart';
import 'package:build_ai/features/admin/domain/admin.dart';
import 'package:build_ai/features/admin/presentation/admin_widgets.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

/// Fraud network reports (an owner says a flag is wrong, or a customer proved their number by SMS).
/// The network keeps only hashes: to look at or clear a number, type it here. The number is not logged.
class AdminReportsScreen extends ConsumerStatefulWidget {
  const AdminReportsScreen({super.key});

  @override
  ConsumerState<AdminReportsScreen> createState() => _AdminReportsScreenState();
}

class _AdminReportsScreenState extends ConsumerState<AdminReportsScreen> {
  static const List<String> _filters = <String>['open', 'resolved', 'rejected', 'all'];
  final _phone = TextEditingController();
  String _filter = 'open';
  bool _busy = false;
  Map<String, dynamic>? _check;
  String? _checkedPhone;

  @override
  void dispose() {
    _phone.dispose();
    super.dispose();
  }

  void _reload() {
    ref.invalidate(adminAppealsProvider(_filter));
    ref.invalidate(adminOverviewProvider);
  }

  Future<void> _close(AdminAppeal a, String status) async {
    final values = await promptFields(
      context,
      title: status == 'resolved' ? 'Report was right' : 'Report was not upheld',
      message: status == 'resolved'
          ? 'Close the report. To clear the number record, use "Look at a number" below.'
          : 'Close the report with a note.',
      fields: const <AdminField>[AdminField('Note (optional)', lines: 2, maxLength: 300)],
      confirmLabel: 'Close report',
    );
    if (values == null || !mounted) return;
    setState(() => _busy = true);
    final ok = await runAdminAction(context, () => ref.read(adminRepositoryProvider).resolveAppeal(a.id, status: status, note: values.first), done: 'Report closed.');
    if (mounted) setState(() => _busy = false);
    if (ok) _reload();
  }

  Future<void> _lookup() async {
    final phone = _phone.text.trim();
    if (phone.isEmpty) {
      adminSnack(context, 'Type a phone number.');
      return;
    }
    setState(() => _busy = true);
    try {
      final result = await ref.read(adminRepositoryProvider).fraudCheck(phone);
      if (mounted) {
        setState(() {
          _check = result;
          _checkedPhone = phone;
        });
      }
    } on AdminException catch (e) {
      if (mounted) adminSnack(context, e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _clear() async {
    final phone = _checkedPhone;
    if (phone == null) return;
    final sure = await confirmDialog(
      context,
      title: 'Clear this number?',
      message: 'The totals go to zero and the stored events are marked cleared, so they are not loaded again. '
          'Do this only when a report was upheld.',
      confirmLabel: 'Clear',
    );
    if (!sure || !mounted) return;
    setState(() => _busy = true);
    final ok = await runAdminAction(context, () => ref.read(adminRepositoryProvider).fraudClear(phone), done: 'The record was cleared.');
    if (mounted) setState(() => _busy = false);
    if (ok && mounted) setState(() => _check = null);
  }

  @override
  Widget build(BuildContext context) {
    final appeals = ref.watch(adminAppealsProvider(_filter));
    final text = Theme.of(context).textTheme;
    final check = _check;

    return ScreenScaffold(
      title: 'Fraud reports',
      subtitle: 'Oldest first',
      onBack: () => context.go('/more/admin'),
      children: <Widget>[
        ChoiceGroup<String>(
          options: _filters,
          selected: _filter,
          labelOf: (f) => f[0].toUpperCase() + f.substring(1),
          onChanged: (f) => setState(() => _filter = f),
        ),
        const SizedBox(height: AppSpacing.l),
        adminAsync<List<AdminAppeal>>(
          appeals,
          onRetry: _reload,
          builder: (rows) {
            if (rows.isEmpty) return const EmptyState(title: 'Nothing here', message: 'No reports with this status.');
            return Column(
              children: <Widget>[
                for (final a in rows)
                  AdminCard(
                    children: <Widget>[
                      Row(
                        children: <Widget>[
                          Expanded(child: Text(a.source == 'customer' ? 'From a customer' : 'From a shop', style: text.titleSmall)),
                          if (a.verified) const StatusBadge(label: 'Number proved', filled: true),
                          const SizedBox(width: AppSpacing.s),
                          StatusBadge(label: a.status),
                        ],
                      ),
                      const SizedBox(height: AppSpacing.xs),
                      Text(a.message, style: text.bodyMedium),
                      if (a.contact != null) Text('Contact: ${a.contact}', style: text.bodyMedium),
                      Text(dateTimeLabel(a.createdAt), style: text.bodySmall?.copyWith(color: AppColors.gray500)),
                      if (a.status == 'open') ...<Widget>[
                        const SizedBox(height: AppSpacing.m),
                        Row(
                          children: <Widget>[
                            Expanded(child: AppButton(label: 'Was right', onPressed: _busy ? null : () => _close(a, 'resolved'))),
                            const SizedBox(width: AppSpacing.s),
                            Expanded(child: AppButton(label: 'Not upheld', style: AppButtonStyle.outlined, onPressed: _busy ? null : () => _close(a, 'rejected'))),
                          ],
                        ),
                      ],
                    ],
                  ),
              ],
            );
          },
        ),
        const SizedBox(height: AppSpacing.xl),
        Text('Look at a number', style: text.titleMedium),
        const SizedBox(height: AppSpacing.s),
        TextField(
          controller: _phone,
          keyboardType: TextInputType.phone,
          maxLength: 20,
          decoration: appInputDecoration(label: 'Phone number', hint: '01712345678'),
        ),
        AppButton(label: 'Look up', style: AppButtonStyle.outlined, loading: _busy, onPressed: _busy ? null : _lookup),
        if (check != null) ...<Widget>[
          const SizedBox(height: AppSpacing.m),
          InlineNotice.info(
            'Delivered ${check['delivered'] ?? 0}, cancelled ${check['cancelled'] ?? 0}, returned ${check['returned'] ?? 0}'
            '${check['flagged'] == true ? '. Flagged.' : '.'}',
          ),
          const SizedBox(height: AppSpacing.s),
          AppButton(label: 'Clear this number', style: AppButtonStyle.outlined, onPressed: _busy ? null : _clear),
        ],
      ],
    );
  }
}
