import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/utils/dhaka_time.dart';
import 'package:build_ai/core/utils/number_parse.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/confirm_dialog.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/core/widgets/key_value_row.dart';
import 'package:build_ai/features/couriers/application/courier_providers.dart';
import 'package:build_ai/features/couriers/domain/courier.dart';
import 'package:build_ai/features/couriers/label/label_data.dart';
import 'package:build_ai/features/couriers/label/label_service.dart';
import 'package:build_ai/features/orders/application/order_providers.dart';
import 'package:build_ai/features/orders/domain/order.dart';
import 'package:build_ai/features/shop/application/shop_providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

/// The courier part of the order screen: book a parcel, or follow, print and cancel the booked one.
class OrderCourierSection extends ConsumerStatefulWidget {
  const OrderCourierSection({super.key, required this.order});

  final Order order;

  @override
  ConsumerState<OrderCourierSection> createState() => _OrderCourierSectionState();
}

class _OrderCourierSectionState extends ConsumerState<OrderCourierSection> {
  bool _busy = false;
  String? _notice;
  String? _error;

  Future<void> _run(Future<String?> Function() action) async {
    setState(() {
      _busy = true;
      _notice = null;
      _error = null;
    });
    try {
      final message = await action();
      refreshOrders(ref, orderId: widget.order.id, customerId: widget.order.customerId);
      if (mounted) setState(() => _notice = message);
    } on CourierException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } catch (_) {
      if (mounted) setState(() => _error = 'That did not work. Check your connection and try again.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _refresh() {
    return _run(() async {
      final status = await ref.read(courierRepositoryProvider).refreshParcel(widget.order.id);
      return status == null ? 'Checked with the courier.' : 'Courier status: $status';
    });
  }

  Future<void> _cancel() async {
    final name = CourierDirectory.nameOf(widget.order.courierProvider ?? '');
    final sure = await confirmDialog(
      context,
      title: 'Cancel the parcel?',
      message: 'The parcel is cancelled with $name and the order goes back to Confirmed, so you can book it again.',
      confirmLabel: 'Cancel parcel',
    );
    if (!sure) return;
    await _run(() async {
      final outcome = await ref.read(courierRepositoryProvider).cancelParcel(widget.order.id);
      return outcome.message;
    });
  }

  Future<void> _label({required bool print}) async {
    setState(() {
      _busy = true;
      _notice = null;
      _error = null;
    });
    try {
      final shop = ref.read(currentShopProvider).valueOrNull;
      final data = ParcelLabelData.fromOrder(widget.order, shopName: shop?.name ?? '');
      const service = LabelService();
      if (print) {
        await service.print(data);
      } else {
        await service.share(data);
      }
    } catch (_) {
      if (mounted) setState(() => _error = 'Could not make the label. Try again.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _copy(String code) async {
    await Clipboard.setData(ClipboardData(text: code));
    if (mounted) setState(() => _notice = 'Tracking code copied.');
  }

  @override
  Widget build(BuildContext context) {
    final order = widget.order;
    final text = Theme.of(context).textTheme;

    // Test chat orders cannot be shipped.
    if (order.isTest) return const SizedBox.shrink();

    final children = <Widget>[];
    if (order.hasParcel) {
      children.addAll(_parcel(order));
    } else if (order.isBooking) {
      children.add(
        const InlineNotice.info(
          'A booking for this order is running, or was cut off. Check your courier panel before you book again. '
          'The order unlocks by itself after a few minutes.',
        ),
      );
    } else if (order.status == OrderStatus.confirmed) {
      children.add(
        Align(
          alignment: Alignment.centerLeft,
          child: AppButton(
            label: 'Book a courier',
            icon: Icons.local_shipping_outlined,
            onPressed: _busy ? null : () => context.push('/orders/${order.id}/courier'),
          ),
        ),
      );
    } else {
      return const SizedBox.shrink();
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        Text('Courier', style: text.titleSmall),
        const SizedBox(height: AppSpacing.xs),
        const Divider(),
        if (_notice != null) ...<Widget>[InlineNotice.info(_notice!), const SizedBox(height: AppSpacing.m)],
        if (_error != null) ...<Widget>[InlineNotice.error(_error!), const SizedBox(height: AppSpacing.m)],
        ...children,
      ],
    );
  }

  List<Widget> _parcel(Order order) {
    final provider = order.courierProvider ?? '';
    final code = order.parcelCode ?? '';
    final checked = order.courierSyncedAt;
    final cod = order.courierCod;
    final weight = order.courierWeightGrams;
    return <Widget>[
      KeyValueRow(label: 'Courier', value: CourierDirectory.nameOf(provider)),
      const Divider(),
      KeyValueRow(label: 'Tracking', value: code),
      const Divider(),
      KeyValueRow(label: 'Status', value: order.courierStatusLabel ?? 'Booked'),
      if (cod != null) ...<Widget>[
        const Divider(),
        KeyValueRow(label: 'Cash to collect', value: cod > 0 ? formatTaka(cod) : 'Nothing (already paid)'),
      ],
      if (weight != null) ...<Widget>[
        const Divider(),
        KeyValueRow(label: 'Weight', value: '$weight g'),
      ],
      if (checked != null) ...<Widget>[
        const Divider(),
        KeyValueRow(label: 'Last checked', value: timeAgo(checked, DateTime.now())),
      ],
      const Divider(),
      const SizedBox(height: AppSpacing.s),
      Wrap(
        spacing: AppSpacing.s,
        runSpacing: AppSpacing.s,
        children: <Widget>[
          AppButton(
            label: 'Refresh status',
            icon: Icons.refresh,
            style: AppButtonStyle.outlined,
            loading: _busy,
            onPressed: _busy ? null : _refresh,
          ),
          AppButton(
            label: 'Print label',
            icon: Icons.print_outlined,
            style: AppButtonStyle.outlined,
            onPressed: _busy ? null : () => _label(print: true),
          ),
          AppButton(
            label: 'Share label',
            icon: Icons.ios_share,
            style: AppButtonStyle.outlined,
            onPressed: _busy ? null : () => _label(print: false),
          ),
          AppButton(
            label: 'Copy tracking code',
            icon: Icons.copy_outlined,
            style: AppButtonStyle.outlined,
            onPressed: code.isEmpty ? null : () => _copy(code),
          ),
          if (order.status == OrderStatus.booked)
            AppButton(
              label: 'Cancel parcel',
              style: AppButtonStyle.outlined,
              onPressed: _busy ? null : _cancel,
            ),
        ],
      ),
    ];
  }
}
