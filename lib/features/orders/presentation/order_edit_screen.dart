import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/utils/number_parse.dart';
import 'package:build_ai/core/validation/validators.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/app_input.dart';
import 'package:build_ai/core/widgets/empty_state.dart';
import 'package:build_ai/core/widgets/form_label.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/features/orders/application/order_providers.dart';
import 'package:build_ai/features/orders/data/order_repository.dart';
import 'package:build_ai/features/orders/domain/order.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

/// Fix the contact details, note, delivery charge and discount of an order.
/// The items stay as they are: to change them, cancel the order and add a new one.
class OrderEditScreen extends ConsumerStatefulWidget {
  const OrderEditScreen({super.key, required this.orderId, this.basePath = '/orders'});

  final String orderId;
  final String basePath;

  @override
  ConsumerState<OrderEditScreen> createState() => _OrderEditScreenState();
}

class _OrderEditScreenState extends ConsumerState<OrderEditScreen> {
  final _formKey = GlobalKey<FormState>();
  final _name = TextEditingController();
  final _phone = TextEditingController();
  final _address = TextEditingController();
  final _note = TextEditingController();
  final _delivery = TextEditingController();
  final _discount = TextEditingController();

  Order? _order;
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _name.dispose();
    _phone.dispose();
    _address.dispose();
    _note.dispose();
    _delivery.dispose();
    _discount.dispose();
    super.dispose();
  }

  void _fill(Order order) {
    if (_order != null) return;
    _order = order;
    _name.text = order.customerName ?? '';
    _phone.text = order.customerPhone ?? '';
    _address.text = order.customerAddress ?? '';
    _note.text = order.note ?? '';
    _delivery.text = formatMoney(order.deliveryCharge);
    _discount.text = order.discount > 0 ? formatMoney(order.discount) : '';
  }

  void _back() => context.go('${widget.basePath}/${widget.orderId}');

  Future<void> _save() async {
    final order = _order;
    if (order == null || !(_formKey.currentState?.validate() ?? false)) return;

    String? changed(String text, String? old) {
      final t = text.trim();
      return t == (old ?? '') ? null : t;
    }

    final changes = <String, dynamic>{};
    final name = changed(_name.text, order.customerName);
    final phone = changed(_phone.text, order.customerPhone);
    final address = changed(_address.text, order.customerAddress);
    final note = changed(_note.text, order.note);
    if (name != null) changes['customer_name'] = name;
    if (phone != null) changes['customer_phone'] = phone;
    if (address != null) changes['customer_address'] = address;
    if (note != null) changes['note'] = note;
    final delivery = parseMoney(_delivery.text) ?? 0.0;
    final discount = _discount.text.trim().isEmpty ? 0.0 : (parseMoney(_discount.text) ?? 0.0);
    if (delivery != order.deliveryCharge) changes['delivery_charge'] = delivery;
    if (discount != order.discount) changes['discount'] = discount;

    if (changes.isEmpty) {
      _back();
      return;
    }

    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref.read(orderRepositoryProvider).update(order.id, changes);
      refreshOrders(ref, orderId: order.id, customerId: order.customerId);
      if (mounted) _back();
    } on OrderException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } catch (_) {
      if (mounted) setState(() => _error = 'Could not save. Check your connection and try again.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final async = ref.watch(orderProvider(widget.orderId));
    return async.when(
      loading: () => ScreenScaffold(
        title: 'Edit order',
        onBack: _back,
        backLabel: 'Order',
        children: const <Widget>[Center(child: CircularProgressIndicator())],
      ),
      error: (_, __) => ScreenScaffold(
        title: 'Edit order',
        onBack: _back,
        backLabel: 'Order',
        children: <Widget>[
          EmptyState(
            icon: Icons.error_outline,
            title: 'Could not load this order',
            message: 'Check your connection and try again.',
            actionLabel: 'Try again',
            onAction: () => ref.invalidate(orderProvider(widget.orderId)),
          ),
        ],
      ),
      data: (order) {
        if (order == null) {
          return ScreenScaffold(
            title: 'Edit order',
            onBack: () => context.go(widget.basePath),
            backLabel: 'Orders',
            children: const <Widget>[InlineNotice.error('This order was not found.')],
          );
        }
        if (OrderStatus.isFinal(order.status)) {
          return ScreenScaffold(
            title: 'Edit order',
            card: true,
            onBack: _back,
            backLabel: 'Order',
            children: const <Widget>[
              InlineNotice.info('A cancelled or returned order cannot be edited.'),
            ],
          );
        }
        _fill(order);
        return ScreenScaffold(
          title: 'Edit order #${order.orderNo}',
          subtitle: 'Items cannot be changed here. To change items, cancel this order and add a new one.',
          onBack: _back,
          backLabel: 'Order',
          children: <Widget>[
            Form(
              key: _formKey,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: <Widget>[
                  TextFormField(
                    controller: _name,
                    enabled: !_busy,
                    maxLength: 200,
                    textInputAction: TextInputAction.next,
                    validator: (v) => (v == null || v.trim().isEmpty) ? 'Enter the customer\'s name.' : null,
                    decoration: appInputDecoration(label: 'Customer name'),
                  ),
                  const SizedBox(height: AppSpacing.s),
                  TextFormField(
                    controller: _phone,
                    enabled: !_busy,
                    keyboardType: TextInputType.phone,
                    validator: validateOptionalBdPhone,
                    decoration: appInputDecoration(label: 'Phone', hint: '01712345678'),
                  ),
                  const SizedBox(height: AppSpacing.l),
                  TextFormField(
                    controller: _address,
                    enabled: !_busy,
                    maxLength: 500,
                    maxLines: 3,
                    decoration: appInputDecoration(label: 'Address'),
                  ),
                  const FormLabel('Charges'),
                  TextFormField(
                    controller: _delivery,
                    enabled: !_busy,
                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                    validator: (v) => parseMoney(v) == null ? 'Enter a valid amount.' : null,
                    decoration: appInputDecoration(label: 'Delivery charge'),
                  ),
                  const SizedBox(height: AppSpacing.l),
                  TextFormField(
                    controller: _discount,
                    enabled: !_busy,
                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                    validator: (v) {
                      if (v == null || v.trim().isEmpty) return null;
                      return parseMoney(v) == null ? 'Enter a valid amount.' : null;
                    },
                    decoration: appInputDecoration(label: 'Discount', hint: '0'),
                  ),
                  const SizedBox(height: AppSpacing.l),
                  TextFormField(
                    controller: _note,
                    enabled: !_busy,
                    maxLength: 1000,
                    maxLines: 3,
                    decoration: appInputDecoration(label: 'Note'),
                  ),
                  if (_error != null) ...<Widget>[
                    const SizedBox(height: AppSpacing.m),
                    InlineNotice.error(_error!),
                  ],
                  const SizedBox(height: AppSpacing.xl),
                  AppButton(
                    label: 'Save changes',
                    loading: _busy,
                    onPressed: _busy ? null : _save,
                    expand: true,
                  ),
                ],
              ),
            ),
          ],
        );
      },
    );
  }
}
