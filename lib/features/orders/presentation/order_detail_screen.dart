import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/utils/dhaka_time.dart';
import 'package:build_ai/core/utils/number_parse.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/app_input.dart';
import 'package:build_ai/core/widgets/confirm_dialog.dart';
import 'package:build_ai/core/widgets/empty_state.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/core/widgets/key_value_row.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/core/widgets/status_badge.dart';
import 'package:build_ai/features/couriers/presentation/order_courier_section.dart';
import 'package:build_ai/features/customers/presentation/network_flag_notice.dart';
import 'package:build_ai/features/orders/application/order_providers.dart';
import 'package:build_ai/features/orders/data/order_repository.dart';
import 'package:build_ai/features/orders/domain/order.dart';
import 'package:build_ai/features/orders/invoice/invoice_data.dart';
import 'package:build_ai/features/orders/invoice/invoice_service.dart';
import 'package:build_ai/features/shop/application/shop_providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:url_launcher/url_launcher.dart';

class OrderDetailScreen extends ConsumerStatefulWidget {
  const OrderDetailScreen({super.key, required this.orderId, this.basePath = '/orders'});

  final String orderId;

  /// Where the list lives, so the back link and the edit link stay inside the same tab.
  final String basePath;

  @override
  ConsumerState<OrderDetailScreen> createState() => _OrderDetailScreenState();
}

class _OrderDetailScreenState extends ConsumerState<OrderDetailScreen> {
  bool _busy = false;
  String? _notice;
  String? _error;

  void _back() => context.go(widget.basePath);

  Future<void> _changeStatus(Order order, StatusAction action) async {
    if (_busy) return;
    final stockNote = OrderStatus.stockNote(order.status, action.status);
    final cancelRequest = OrderStatus.isCancelRequest(order.status, action.status);
    if (action.destructive) {
      final ok = await confirmDialog(
        context,
        title: '${action.label}?',
        message: <String>[
          if (cancelRequest)
            'Order #${order.orderNo} stays "In transit" because the parcel is with the courier. Ask the courier to bring it back.'
          else
            'Order #${order.orderNo} will be marked as ${OrderStatus.label(action.status).toLowerCase()}. This cannot be undone.',
          if (stockNote != null) stockNote,
        ].join(' '),
        confirmLabel: action.label,
      );
      if (!ok || !mounted) return;
    }
    await _runStatus(order, action.status);
  }

  Future<void> _runStatus(Order order, String status, {bool allowShort = false}) async {
    setState(() {
      _busy = true;
      _error = null;
      _notice = null;
    });
    try {
      final updated = await ref.read(orderRepositoryProvider).setStatus(order.id, status, allowShort: allowShort);
      refreshOrders(ref, orderId: order.id, customerId: order.customerId);
      if (mounted) {
        // The server may keep the order where it is (a cancel while the parcel is out): say what really happened.
        setState(() => _notice = updated.status == status
            ? 'Order is now ${OrderStatus.label(status).toLowerCase()}.'
            : 'Cancel requested. The order stays ${OrderStatus.label(updated.status).toLowerCase()} until the parcel is back.');
      }
    } on OrderException catch (e) {
      if (e.isShortStock && mounted) {
        final confirm = await confirmDialog(
          context,
          title: 'Not enough stock',
          message: '${e.message} Confirm anyway? Stock will go down to zero for the short item.',
          confirmLabel: 'Confirm anyway',
        );
        if (confirm && mounted) {
          setState(() => _busy = false);
          await _runStatus(order, status, allowShort: true);
          return;
        }
      } else if (mounted) {
        setState(() => _error = e.message);
      }
    } catch (_) {
      if (mounted) setState(() => _error = 'Could not save. Check your connection and try again.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _invoice(Order order, {required bool print}) async {
    final shop = ref.read(currentShopProvider).valueOrNull;
    if (shop == null || _busy) return;
    setState(() {
      _busy = true;
      _error = null;
      _notice = null;
    });
    try {
      final data = InvoiceData.from(order, shop);
      const service = InvoiceService();
      if (print) {
        await service.print(data);
      } else {
        await service.share(data);
      }
    } catch (_) {
      if (mounted) setState(() => _error = 'Could not make the invoice. Try again.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _call(String phone) async {
    final ok = await launchUrl(Uri(scheme: 'tel', path: phone));
    if (!ok && mounted) setState(() => _error = 'Could not open the phone app.');
  }

  Future<void> _message(Order order) async {
    final sent = await showDialog<String>(
      context: context,
      builder: (_) => _MessageDialog(order: order),
    );
    if (sent == null || !mounted) return;
    refreshOrders(ref, orderId: order.id);
    setState(() {
      _notice = sent;
      _error = null;
    });
  }

  @override
  Widget build(BuildContext context) {
    final async = ref.watch(orderProvider(widget.orderId));
    return async.when(
      loading: () => ScreenScaffold(
        title: 'Order',
        onBack: _back,
        backLabel: 'Orders',
        children: const <Widget>[Center(child: CircularProgressIndicator())],
      ),
      error: (_, __) => ScreenScaffold(
        title: 'Order',
        onBack: _back,
        backLabel: 'Orders',
        children: <Widget>[
          const InlineNotice.error('Could not load this order. Check your connection.'),
          const SizedBox(height: AppSpacing.m),
          AppButton(
            label: 'Try again',
            style: AppButtonStyle.outlined,
            onPressed: () => ref.invalidate(orderProvider(widget.orderId)),
          ),
        ],
      ),
      data: (order) {
        if (order == null) {
          return ScreenScaffold(
            title: 'Order',
            onBack: _back,
            backLabel: 'Orders',
            children: const <Widget>[
              EmptyState(title: 'Order not found', message: 'It may have been removed.'),
            ],
          );
        }
        return _content(context, order);
      },
    );
  }

  Widget _content(BuildContext context, Order order) {
    final text = Theme.of(context).textTheme;
    // A second cancel request is refused by the server, so the button is not shown again.
    final actions = OrderStatus.actions(order.status)
        .where((a) => !(order.cancelRequested && a.status == OrderStatus.cancelled))
        .toList();
    final events = ref.watch(orderEventsProvider(order.id));
    final canEdit = !OrderStatus.isFinal(order.status);

    return ScreenScaffold(
      title: 'Order #${order.orderNo}',
      subtitle:
          '${order.sourceLabel}  |  ${dhakaDateTimeLabel(order.createdAt)}',
      onBack: _back,
      backLabel: 'Orders',
      children: <Widget>[
        Row(
          children: <Widget>[
            StatusBadge(
              label: OrderStatus.label(order.status),
              filled: OrderStatus.needsAttention(order.status),
            ),
          ],
        ),
        const SizedBox(height: AppSpacing.m),
        if (_notice != null) ...<Widget>[
          InlineNotice.info(_notice!),
          const SizedBox(height: AppSpacing.m),
        ],
        if (_error != null) ...<Widget>[
          InlineNotice.error(_error!),
          const SizedBox(height: AppSpacing.m),
        ],
        if (order.isTest) ...<Widget>[
          const InlineNotice.info(
            'This order came from the test chat. It is not counted in your sales and cannot be confirmed.',
          ),
          const SizedBox(height: AppSpacing.m),
        ],
        if (order.cancelRequested) ...<Widget>[
          const InlineNotice.info(
            'A cancel was requested while the parcel is with the courier. When the parcel is back, mark the order as returned and the stock goes back to your inventory.',
          ),
          const SizedBox(height: AppSpacing.m),
        ],
        if (order.status == OrderStatus.needsReview) ...<Widget>[
          InlineNotice.info(
            order.reviewReason ?? 'Your AI agent asks you to check this order before it goes ahead.',
          ),
          const SizedBox(height: AppSpacing.m),
        ],
        if (actions.isNotEmpty) ...<Widget>[
          Wrap(
            spacing: AppSpacing.s,
            runSpacing: AppSpacing.s,
            children: <Widget>[
              for (var i = 0; i < actions.length; i++)
                AppButton(
                  label: actions[i].label,
                  style: i == 0 ? AppButtonStyle.filled : AppButtonStyle.outlined,
                  onPressed: _busy ? null : () => _changeStatus(order, actions[i]),
                ),
            ],
          ),
          const SizedBox(height: AppSpacing.l),
        ],
        Text('Customer', style: text.titleSmall),
        NetworkFlagNotice(customerId: order.customerId),
        const SizedBox(height: AppSpacing.xs),
        const Divider(),
        KeyValueRow(label: 'Name', value: order.customerName ?? 'Not given'),
        const Divider(),
        KeyValueRow(label: 'Phone', value: order.customerPhone ?? 'Not given'),
        const Divider(),
        KeyValueRow(label: 'Address', value: order.customerAddress ?? 'Not given'),
        for (final entry in order.extra.entries) ...<Widget>[
          const Divider(),
          KeyValueRow(label: _titleCase(entry.key), value: entry.value),
        ],
        const Divider(),
        const SizedBox(height: AppSpacing.s),
        Wrap(
          spacing: AppSpacing.s,
          runSpacing: AppSpacing.s,
          children: <Widget>[
            if (order.customerPhone != null && order.customerPhone!.isNotEmpty)
              AppButton(
                label: 'Call',
                icon: Icons.call_outlined,
                style: AppButtonStyle.outlined,
                onPressed: () => _call(order.customerPhone!),
              ),
            if (order.customerId != null)
              AppButton(
                label: 'View customer',
                icon: Icons.person_outline,
                style: AppButtonStyle.outlined,
                onPressed: () => context.go('/more/customers/${order.customerId}'),
              ),
            if (order.hasChat && !OrderStatus.isFinal(order.status))
              AppButton(
                label: 'Message customer',
                icon: Icons.chat_bubble_outline,
                style: AppButtonStyle.outlined,
                onPressed: _busy ? null : () => _message(order),
              ),
          ],
        ),
        const SizedBox(height: AppSpacing.xl),
        Text('Items', style: text.titleSmall),
        const SizedBox(height: AppSpacing.xs),
        const Divider(),
        for (final line in order.lines) ...<Widget>[
          Padding(
            padding: const EdgeInsets.symmetric(vertical: AppSpacing.s),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Expanded(
                  child: Text('${line.quantity} x ${line.label}', style: text.bodyMedium),
                ),
                Text(formatTaka(line.lineTotal), style: text.bodyMedium),
              ],
            ),
          ),
        ],
        const Divider(),
        _TotalRow(label: 'Subtotal', value: formatTaka(order.subtotal)),
        _TotalRow(label: 'Delivery charge', value: formatTaka(order.deliveryCharge)),
        if (order.discount > 0) _TotalRow(label: 'Discount', value: '-${formatTaka(order.discount)}'),
        _TotalRow(label: 'Total', value: formatTaka(order.total), bold: true),
        if (order.note != null && order.note!.isNotEmpty) ...<Widget>[
          const SizedBox(height: AppSpacing.l),
          Text('Note', style: text.titleSmall),
          const SizedBox(height: AppSpacing.xs),
          Text(order.note!, style: text.bodyMedium),
        ],
        const SizedBox(height: AppSpacing.xl),
        OrderCourierSection(order: order),
        const SizedBox(height: AppSpacing.xl),
        Wrap(
          spacing: AppSpacing.s,
          runSpacing: AppSpacing.s,
          children: <Widget>[
            AppButton(
              label: 'Share invoice',
              icon: Icons.ios_share,
              style: AppButtonStyle.outlined,
              loading: _busy,
              onPressed: () => _invoice(order, print: false),
            ),
            AppButton(
              label: 'Print invoice',
              icon: Icons.print_outlined,
              style: AppButtonStyle.outlined,
              onPressed: _busy ? null : () => _invoice(order, print: true),
            ),
            if (canEdit)
              AppButton(
                label: 'Edit details',
                icon: Icons.edit_outlined,
                style: AppButtonStyle.outlined,
                onPressed: _busy ? null : () => context.go('${widget.basePath}/${order.id}/edit'),
              ),
          ],
        ),
        const SizedBox(height: AppSpacing.xl),
        Text('History', style: text.titleSmall),
        const SizedBox(height: AppSpacing.xs),
        const Divider(),
        events.when(
          loading: () => const Padding(
            padding: EdgeInsets.all(AppSpacing.l),
            child: Center(child: CircularProgressIndicator()),
          ),
          error: (_, __) => EmptyState(
            icon: Icons.error_outline,
            title: 'Could not load the history',
            message: 'Check your connection and try again.',
            actionLabel: 'Try again',
            onAction: () => ref.invalidate(orderEventsProvider(order.id)),
          ),
          data: (list) {
            if (list.isEmpty) {
              return const Padding(
                padding: EdgeInsets.symmetric(vertical: AppSpacing.m),
                child: Text('No history yet.'),
              );
            }
            return Column(
              children: <Widget>[
                for (final e in list) ...<Widget>[
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: AppSpacing.s),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: <Widget>[
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: <Widget>[
                              Text(e.title, style: text.titleSmall),
                              if (e.note != null && e.note!.isNotEmpty)
                                Text(e.note!, style: text.bodyMedium?.copyWith(color: AppColors.gray500)),
                            ],
                          ),
                        ),
                        Text(
                          dhakaDateTimeLabel(e.createdAt),
                          style: text.bodySmall,
                        ),
                      ],
                    ),
                  ),
                  const Divider(),
                ],
              ],
            );
          },
        ),
      ],
    );
  }

  static String _titleCase(String key) {
    final spaced = key.replaceAll('_', ' ').trim();
    if (spaced.isEmpty) return key;
    return spaced[0].toUpperCase() + spaced.substring(1);
  }
}

class _TotalRow extends StatelessWidget {
  const _TotalRow({required this.label, required this.value, this.bold = false});

  final String label;
  final String value;
  final bool bold;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final style = bold ? text.titleMedium : text.bodyMedium;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: AppSpacing.xs),
      child: Row(
        children: <Widget>[
          Expanded(child: Text(label, style: style)),
          Text(value, style: style),
        ],
      ),
    );
  }
}

/// Write to the customer in the chat the order came from. Pops a sentence to show when sent.
class _MessageDialog extends ConsumerStatefulWidget {
  const _MessageDialog({required this.order});

  final Order order;

  @override
  ConsumerState<_MessageDialog> createState() => _MessageDialogState();
}

class _MessageDialogState extends ConsumerState<_MessageDialog> {
  final _text = TextEditingController();
  bool _sending = false;
  String? _error;

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    final value = _text.text.trim();
    if (value.isEmpty) {
      setState(() => _error = 'Write a message first.');
      return;
    }
    setState(() {
      _sending = true;
      _error = null;
    });
    try {
      final outcome = await ref.read(orderRepositoryProvider).messageCustomer(widget.order.id, value);
      if (!mounted) return;
      if (outcome.isSent) {
        Navigator.of(context).pop('Message sent to the customer. Your AI agent stays quiet in this chat for a while.');
      } else {
        setState(() {
          _error = outcome.problemText;
          _sending = false;
        });
      }
    } on OrderException catch (e) {
      if (mounted) {
        setState(() {
          _error = e.message;
          _sending = false;
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() {
          _error = 'Could not send. Check your connection and try again.';
          _sending = false;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: Text('Message ${widget.order.displayName}'),
      content: SizedBox(
        width: 420,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: <Widget>[
            const Text('Your words are sent as you write them, in the chat this order came from.'),
            const SizedBox(height: AppSpacing.m),
            TextField(
              controller: _text,
              enabled: !_sending,
              maxLines: 4,
              maxLength: 1000,
              decoration: appInputDecoration(label: 'Message', hint: 'For example: Did you send the advance?'),
            ),
            if (_error != null) ...<Widget>[
              const SizedBox(height: AppSpacing.s),
              InlineNotice.error(_error!),
            ],
          ],
        ),
      ),
      actions: <Widget>[
        TextButton(
          onPressed: _sending ? null : () => Navigator.of(context).pop(),
          child: const Text('Cancel'),
        ),
        TextButton(
          onPressed: _sending ? null : _send,
          child: _sending
              ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2))
              : const Text('Send'),
        ),
      ],
    );
  }
}
