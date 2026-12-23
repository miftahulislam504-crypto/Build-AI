import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/utils/dhaka_time.dart';
import 'package:build_ai/core/utils/number_parse.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/app_input.dart';
import 'package:build_ai/core/widgets/caution_badge.dart';
import 'package:build_ai/core/widgets/empty_state.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/core/widgets/key_value_row.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/core/widgets/status_badge.dart';
import 'package:build_ai/features/customers/application/customer_providers.dart';
import 'package:build_ai/features/customers/domain/customer.dart';
import 'package:build_ai/features/orders/application/order_providers.dart';
import 'package:build_ai/features/orders/presentation/orders_screen.dart';
import 'package:build_ai/core/widgets/glass_card.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

class CustomerDetailScreen extends ConsumerStatefulWidget {
  const CustomerDetailScreen({super.key, required this.customerId});

  final String customerId;

  @override
  ConsumerState<CustomerDetailScreen> createState() => _CustomerDetailScreenState();
}

class _CustomerDetailScreenState extends ConsumerState<CustomerDetailScreen> {
  bool _busy = false;
  String? _error;

  void _back() => context.go('/more/customers');

  void _reload() {
    ref.invalidate(customerProvider(widget.customerId));
    ref.invalidate(customersProvider);
    ref.invalidate(customerOrdersProvider(widget.customerId));
  }

  Future<void> _toggleCaution(Customer customer) async {
    if (_busy) return;
    if (customer.caution) {
      await _save(() => ref.read(customerRepositoryProvider).setCaution(customer.id, caution: false));
      return;
    }
    final note = await showDialog<String>(context: context, builder: (_) => const _CautionDialog());
    if (note == null || !mounted) return;
    await _save(() => ref.read(customerRepositoryProvider).setCaution(customer.id, caution: true, note: note));
  }

  Future<void> _edit(Customer customer) async {
    final changed = await showDialog<bool>(
      context: context,
      builder: (_) => _EditDialog(customer: customer),
    );
    if (changed == true && mounted) _reload();
  }

  Future<void> _save(Future<void> Function() action) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await action();
      _reload();
    } catch (_) {
      if (mounted) setState(() => _error = 'Could not save. Check your connection and try again.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final async = ref.watch(customerProvider(widget.customerId));
    return async.when(
      loading: () => ScreenScaffold(
        title: 'Customer',
        onBack: _back,
        backLabel: 'Customers',
        children: const <Widget>[Center(child: CircularProgressIndicator())],
      ),
      error: (_, __) => ScreenScaffold(
        title: 'Customer',
        onBack: _back,
        backLabel: 'Customers',
        children: <Widget>[
          const InlineNotice.error('Could not load this customer.'),
          const SizedBox(height: AppSpacing.m),
          AppButton(
            label: 'Try again',
            style: AppButtonStyle.outlined,
            onPressed: () => ref.invalidate(customerProvider(widget.customerId)),
          ),
        ],
      ),
      data: (customer) {
        if (customer == null) {
          return ScreenScaffold(
            title: 'Customer',
            onBack: _back,
            backLabel: 'Customers',
            children: const <Widget>[EmptyState(title: 'Customer not found', message: 'They may have been removed.')],
          );
        }
        return _content(context, customer);
      },
    );
  }

  Widget _content(BuildContext context, Customer c) {
    final text = Theme.of(context).textTheme;
    final orders = ref.watch(customerOrdersProvider(c.id));

    return ScreenScaffold(
      title: c.displayName,
      subtitle: c.phone,
      onBack: _back,
      backLabel: 'Customers',
      children: <Widget>[
        Wrap(
          spacing: AppSpacing.s,
          runSpacing: AppSpacing.s,
          children: <Widget>[
            if (c.needsCaution) const CautionBadge(),
            if (c.hasBlockedChat) const StatusBadge(label: 'Blocked in chat'),
          ],
        ),
        if (c.caution) ...<Widget>[
          const SizedBox(height: AppSpacing.m),
          InlineNotice.info(
            c.cautionNote == null || c.cautionNote!.isEmpty
                ? 'You marked this customer with a caution. Their new orders from your AI agent wait for your review.'
                : 'Your note: ${c.cautionNote} Their new orders from your AI agent wait for your review.',
          ),
        ],
        if (c.networkFlagged) ...<Widget>[
          const SizedBox(height: AppSpacing.m),
          InlineNotice.info(
            'Other EZ Sales AI shops had parcels to this number cancelled '
            '(${c.networkCancelled} cancelled, ${c.networkDelivered} delivered, ${c.networkReturned} returned). '
            'This is a warning, not a block. New orders from your AI agent for this number wait in Needs review.',
          ),
        ],
        if (_error != null) ...<Widget>[
          const SizedBox(height: AppSpacing.m),
          InlineNotice.error(_error!),
        ],
        const SizedBox(height: AppSpacing.l),
        Wrap(
          spacing: AppSpacing.s,
          runSpacing: AppSpacing.s,
          children: <Widget>[
            AppButton(
              label: c.caution ? 'Remove caution' : 'Mark with caution',
              icon: c.caution ? Icons.check : Icons.flag_outlined,
              style: c.caution ? AppButtonStyle.outlined : AppButtonStyle.filled,
              loading: _busy,
              onPressed: () => _toggleCaution(c),
            ),
            AppButton(
              label: 'Edit details',
              icon: Icons.edit_outlined,
              style: AppButtonStyle.outlined,
              onPressed: _busy ? null : () => _edit(c),
            ),
          ],
        ),
        const SizedBox(height: AppSpacing.xl),
        Text('Details', style: text.titleSmall),
        const SizedBox(height: AppSpacing.xs),
        const Divider(),
        KeyValueRow(label: 'Phone', value: c.phone ?? 'Not given'),
        const Divider(),
        KeyValueRow(label: 'Address', value: c.address ?? 'Not given'),
        const Divider(),
        KeyValueRow(label: 'Note', value: c.note ?? 'None'),
        const Divider(),
        KeyValueRow(label: 'Customer since', value: dhakaDateLabel(c.createdAt)),
        const Divider(),
        const SizedBox(height: AppSpacing.xl),
        Text('History', style: text.titleSmall),
        const SizedBox(height: AppSpacing.xs),
        const Divider(),
        KeyValueRow(label: 'Orders', value: '${c.ordersCount}'),
        const Divider(),
        KeyValueRow(label: 'Delivered', value: '${c.deliveredCount}'),
        const Divider(),
        KeyValueRow(label: 'Cancelled', value: '${c.cancelledCount}'),
        const Divider(),
        KeyValueRow(label: 'Returned', value: '${c.returnedCount}'),
        const Divider(),
        KeyValueRow(
          label: 'Spent',
          value: '${formatTaka(c.totalSpent)} (confirmed orders, not cancelled or returned)',
        ),
        const Divider(),
        const SizedBox(height: AppSpacing.xl),
        Text('Orders', style: text.titleSmall),
        const SizedBox(height: AppSpacing.xs),
        const Divider(),
        orders.when(
          loading: () => const Padding(
            padding: EdgeInsets.all(AppSpacing.l),
            child: Center(child: CircularProgressIndicator()),
          ),
          error: (_, __) => EmptyState(
            icon: Icons.error_outline,
            title: 'Could not load the orders',
            message: 'Check your connection and try again.',
            actionLabel: 'Try again',
            onAction: () => ref.invalidate(customerOrdersProvider(c.id)),
          ),
          data: (list) {
            if (list.isEmpty) {
              return const Padding(
                padding: EdgeInsets.symmetric(vertical: AppSpacing.m),
                child: Text('No orders yet.'),
              );
            }
            return GlassCard(
  padding: const EdgeInsets.symmetric(horizontal: AppSpacing.l, vertical: AppSpacing.xs),
  child: Column(
    children: <Widget>[
      for (var i = 0; i < list.length; i++) ...<Widget>[
        if (i > 0) const Divider(),
        OrderTile(order: list[i]),
      ],
    ],
  ),
);
          },
        ),
      ],
    );
  }
}

class _CautionDialog extends StatefulWidget {
  const _CautionDialog();

  @override
  State<_CautionDialog> createState() => _CautionDialogState();
}

class _CautionDialogState extends State<_CautionDialog> {
  final _note = TextEditingController();

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('Mark with caution'),
      content: SizedBox(
        width: 380,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: <Widget>[
            const Text(
              'This is a warning for you. It does not block the customer. New orders from your AI agent '
              'for this number will wait in Needs review until you approve them.',
            ),
            const SizedBox(height: AppSpacing.m),
            TextField(
              controller: _note,
              maxLength: 500,
              maxLines: 3,
              decoration: appInputDecoration(label: 'Why? (optional)', hint: 'For example: refused the last parcel'),
            ),
          ],
        ),
      ),
      actions: <Widget>[
        TextButton(onPressed: () => Navigator.of(context).pop(), child: const Text('Cancel')),
        TextButton(onPressed: () => Navigator.of(context).pop(_note.text), child: const Text('Mark')),
      ],
    );
  }
}

class _EditDialog extends ConsumerStatefulWidget {
  const _EditDialog({required this.customer});

  final Customer customer;

  @override
  ConsumerState<_EditDialog> createState() => _EditDialogState();
}

class _EditDialogState extends ConsumerState<_EditDialog> {
  late final TextEditingController _name = TextEditingController(text: widget.customer.name ?? '');
  late final TextEditingController _address = TextEditingController(text: widget.customer.address ?? '');
  late final TextEditingController _note = TextEditingController(text: widget.customer.note ?? '');
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _name.dispose();
    _address.dispose();
    _note.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref.read(customerRepositoryProvider).update(
            widget.customer.id,
            name: _name.text,
            address: _address.text,
            note: _note.text,
          );
      if (mounted) Navigator.of(context).pop(true);
    } catch (_) {
      if (mounted) {
        setState(() {
          _error = 'Could not save. Try again.';
          _busy = false;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('Edit customer'),
      content: SizedBox(
        width: 400,
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: <Widget>[
              TextField(
                controller: _name,
                enabled: !_busy,
                maxLength: 200,
                decoration: appInputDecoration(label: 'Name'),
              ),
              const SizedBox(height: AppSpacing.s),
              TextField(
                controller: _address,
                enabled: !_busy,
                maxLength: 500,
                maxLines: 2,
                decoration: appInputDecoration(label: 'Address'),
              ),
              const SizedBox(height: AppSpacing.s),
              TextField(
                controller: _note,
                enabled: !_busy,
                maxLength: 1000,
                maxLines: 3,
                decoration: appInputDecoration(label: 'Note'),
              ),
              if (_error != null) ...<Widget>[
                const SizedBox(height: AppSpacing.s),
                InlineNotice.error(_error!),
              ],
            ],
          ),
        ),
      ),
      actions: <Widget>[
        TextButton(
          onPressed: _busy ? null : () => Navigator.of(context).pop(false),
          child: const Text('Cancel'),
        ),
        TextButton(onPressed: _busy ? null : _save, child: const Text('Save')),
      ],
    );
  }
}
