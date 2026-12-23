import 'dart:async';

import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/utils/number_parse.dart';
import 'package:build_ai/core/utils/request_key.dart';
import 'package:build_ai/core/validation/validators.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/app_input.dart';
import 'package:build_ai/core/widgets/caution_badge.dart';
import 'package:build_ai/core/widgets/choice_group.dart';
import 'package:build_ai/core/widgets/confirm_dialog.dart';
import 'package:build_ai/core/widgets/empty_state.dart';
import 'package:build_ai/core/widgets/form_label.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/features/customers/application/customer_providers.dart';
import 'package:build_ai/features/customers/domain/customer.dart';
import 'package:build_ai/features/inventory/application/inventory_providers.dart';
import 'package:build_ai/features/inventory/domain/item.dart';
import 'package:build_ai/features/orders/application/order_providers.dart';
import 'package:build_ai/features/orders/data/order_repository.dart';
import 'package:build_ai/features/customers/presentation/network_flag_notice.dart';
import 'package:build_ai/features/orders/domain/order.dart';
import 'package:build_ai/features/shop/application/shop_providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

/// Add an order yourself: a phone call, a message in another app, a customer at the counter.
class ManualOrderScreen extends ConsumerStatefulWidget {
  const ManualOrderScreen({super.key, this.basePath = '/orders'});

  final String basePath;

  @override
  ConsumerState<ManualOrderScreen> createState() => _ManualOrderScreenState();
}

class _ManualOrderScreenState extends ConsumerState<ManualOrderScreen> {
  final _formKey = GlobalKey<FormState>();
  final _name = TextEditingController();
  final _phone = TextEditingController();
  final _address = TextEditingController();
  final _delivery = TextEditingController();
  final _discount = TextEditingController();
  final _note = TextEditingController();

  final List<_LineEntry> _lines = <_LineEntry>[];
  bool _deliveryFilled = false;
  String _status = OrderStatus.confirmed;
  bool _busy = false;
  String? _error;

  /// Sent with every try of this order. It changes only after the server said no (then nothing was created), never
  /// after a lost connection (the order may exist): the server then returns that order instead of making a second.
  String _requestKey = newRequestKey();

  /// The existing customer chosen with "Choose existing", while the phone box still holds their number.
  Customer? _picked;

  @override
  void dispose() {
    _name.dispose();
    _phone.dispose();
    _address.dispose();
    _delivery.dispose();
    _discount.dispose();
    _note.dispose();
    super.dispose();
  }

  double get _subtotal => _lines.fold<double>(0, (sum, e) => sum + e.line.lineTotal);
  double get _deliveryValue => parseMoney(_delivery.text) ?? 0;
  double get _discountValue => _discount.text.trim().isEmpty ? 0 : (parseMoney(_discount.text) ?? 0);
  double get _total => _subtotal + _deliveryValue - _discountValue;

  void _back() => context.go(widget.basePath);

  Future<void> _pickCustomer() async {
    final picked = await showModalBottomSheet<Customer>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => const _CustomerPicker(),
    );
    if (picked == null) return;
    setState(() {
      _picked = picked;
      _name.text = picked.name ?? '';
      _phone.text = picked.phone ?? '';
      _address.text = picked.address ?? '';
    });
  }

  Future<void> _addItem() async {
    final line = await showModalBottomSheet<OrderLine>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => const _ItemPicker(),
    );
    if (line != null) setState(() => _lines.add(_LineEntry(line)));
  }

  Future<void> _addCustom() async {
    final line = await showDialog<OrderLine>(context: context, builder: (_) => const _CustomLineDialog());
    if (line != null) setState(() => _lines.add(_LineEntry(line)));
  }

  Future<void> _create({bool allowShort = false}) async {
    final shop = ref.read(currentShopProvider).valueOrNull;
    if (shop == null || _busy) return;
    if (!(_formKey.currentState?.validate() ?? false)) return;
    if (_lines.isEmpty) {
      setState(() => _error = 'Add at least one item.');
      return;
    }
    if (_discountValue > _subtotal + _deliveryValue) {
      setState(() => _error = 'The discount is more than the order total.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final order = await ref.read(orderRepositoryProvider).createManual(
            shopId: shop.id,
            name: _name.text.trim(),
            phone: _phone.text.trim(),
            address: _address.text.trim(),
            lines: <OrderLine>[for (final e in _lines) e.line],
            deliveryCharge: _deliveryValue,
            discount: _discountValue,
            note: _note.text.trim(),
            status: _status,
            idempotencyKey: _requestKey,
            allowShort: allowShort,
          );
      refreshOrders(ref, orderId: order.id, customerId: order.customerId);
      ref.invalidate(customersProvider);
      if (mounted) context.go('${widget.basePath}/${order.id}');
    } on OrderException catch (e) {
      _requestKey = newRequestKey();
      if (e.isShortStock && mounted) {
        final confirm = await confirmDialog(
          context,
          title: 'Not enough stock',
          message: '${e.message} Create the order anyway? Stock will go down to zero for the short item.',
          confirmLabel: 'Create anyway',
        );
        if (confirm && mounted) {
          setState(() => _busy = false);
          await _create(allowShort: true);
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

  @override
  Widget build(BuildContext context) {
    final shop = ref.watch(currentShopProvider).valueOrNull;
    if (!_deliveryFilled && shop != null) {
      _deliveryFilled = true;
      _delivery.text = formatMoney(shop.deliveryCharge);
    }
    final text = Theme.of(context).textTheme;

    return ScreenScaffold(
      title: 'New order',
      subtitle: 'Add an order you took outside your AI agent',
      card: true,
      onBack: _back,
      backLabel: 'Orders',
      children: <Widget>[
        Form(
          key: _formKey,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: <Widget>[
              Row(
                children: <Widget>[
                  Expanded(child: Text('Customer', style: text.titleSmall)),
                  AppButton(
                    label: 'Choose existing',
                    icon: Icons.person_search_outlined,
                    style: AppButtonStyle.text,
                    onPressed: _busy ? null : _pickCustomer,
                  ),
                ],
              ),
              const SizedBox(height: AppSpacing.s),
              TextFormField(
                controller: _name,
                enabled: !_busy,
                maxLength: 200,
                textInputAction: TextInputAction.next,
                validator: (v) => (v == null || v.trim().isEmpty) ? 'Enter the customer\'s name.' : null,
                decoration: appInputDecoration(label: 'Name'),
              ),
              const SizedBox(height: AppSpacing.s),
              TextFormField(
                controller: _phone,
                enabled: !_busy,
                keyboardType: TextInputType.phone,
                validator: validateOptionalBdPhone,
                // The warning belongs to the chosen customer's number: gone as soon as the number is edited.
                onChanged: (_) {
                  if (_picked != null) setState(() => _picked = null);
                },
                decoration: appInputDecoration(label: 'Phone', hint: '01712345678'),
              ),
              if (_picked != null && _picked!.networkFlagged)
                const Padding(
                  padding: EdgeInsets.only(top: AppSpacing.s),
                  child: InlineNotice.info(networkFlagWarning),
                ),
              const SizedBox(height: AppSpacing.l),
              TextFormField(
                controller: _address,
                enabled: !_busy,
                maxLength: 500,
                maxLines: 2,
                decoration: appInputDecoration(label: 'Address'),
              ),
              const FormLabel('Items'),
              if (_lines.isEmpty)
                Padding(
                  padding: const EdgeInsets.only(bottom: AppSpacing.s),
                  child: Text('No items yet.', style: text.bodyMedium?.copyWith(color: AppColors.gray500)),
                ),
              for (var i = 0; i < _lines.length; i++)
                _LineRow(
                  key: _lines[i].key,
                  line: _lines[i].line,
                  enabled: !_busy,
                  onChanged: (next) => setState(() => _lines[i].line = next),
                  onRemove: () => setState(() => _lines.removeAt(i)),
                ),
              Wrap(
                spacing: AppSpacing.s,
                runSpacing: AppSpacing.s,
                children: <Widget>[
                  AppButton(
                    label: 'Add from inventory',
                    icon: Icons.add,
                    style: AppButtonStyle.outlined,
                    onPressed: _busy ? null : _addItem,
                  ),
                  AppButton(
                    label: 'Add custom item',
                    icon: Icons.edit_note,
                    style: AppButtonStyle.outlined,
                    onPressed: _busy ? null : _addCustom,
                  ),
                ],
              ),
              const FormLabel('Charges'),
              TextFormField(
                controller: _delivery,
                enabled: !_busy,
                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                onChanged: (_) => setState(() {}),
                validator: (v) => parseMoney(v) == null ? 'Enter a valid amount.' : null,
                decoration: appInputDecoration(label: 'Delivery charge'),
              ),
              const SizedBox(height: AppSpacing.l),
              TextFormField(
                controller: _discount,
                enabled: !_busy,
                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                onChanged: (_) => setState(() {}),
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
                maxLines: 2,
                decoration: appInputDecoration(label: 'Note'),
              ),
              const SizedBox(height: AppSpacing.m),
              _SummaryRow(label: 'Subtotal', value: formatTaka(_subtotal)),
              _SummaryRow(label: 'Delivery charge', value: formatTaka(_deliveryValue)),
              if (_discountValue > 0) _SummaryRow(label: 'Discount', value: '-${formatTaka(_discountValue)}'),
              _SummaryRow(label: 'Total', value: formatTaka(_total < 0 ? 0 : _total), bold: true),
              const FormLabel(
                'Start as',
                help: 'Confirmed takes the stock from your inventory now. Pending waits until you confirm.',
              ),
              ChoiceGroup<String>(
                options: const <String>[OrderStatus.confirmed, OrderStatus.pending],
                selected: _status,
                onChanged: (s) => setState(() => _status = s),
                labelOf: OrderStatus.label,
              ),
              if (_error != null) ...<Widget>[
                const SizedBox(height: AppSpacing.l),
                InlineNotice.error(_error!),
              ],
              const SizedBox(height: AppSpacing.xl),
              AppButton(
                label: 'Create order',
                loading: _busy,
                onPressed: _busy ? null : () => _create(),
                expand: true,
              ),
            ],
          ),
        ),
      ],
    );
  }
}

/// An order line with a key that stays the same while its quantity or price changes, so a price
/// field keeps its focus while the owner types.
class _LineEntry {
  _LineEntry(this.line);

  final Key key = UniqueKey();
  OrderLine line;
}

class _SummaryRow extends StatelessWidget {
  const _SummaryRow({required this.label, required this.value, this.bold = false});

  final String label;
  final String value;
  final bool bold;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final style = bold ? text.titleMedium : text.bodyMedium;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 2),
      child: Row(
        children: <Widget>[
          Expanded(child: Text(label, style: style)),
          Text(value, style: style),
        ],
      ),
    );
  }
}

/// One item in the order, with quantity and price you can change.
class _LineRow extends StatefulWidget {
  const _LineRow({
    super.key,
    required this.line,
    required this.enabled,
    required this.onChanged,
    required this.onRemove,
  });

  final OrderLine line;
  final bool enabled;
  final ValueChanged<OrderLine> onChanged;
  final VoidCallback onRemove;

  @override
  State<_LineRow> createState() => _LineRowState();
}

class _LineRowState extends State<_LineRow> {
  late final TextEditingController _price =
      TextEditingController(text: formatMoney(widget.line.unitPrice));

  @override
  void dispose() {
    _price.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final line = widget.line;
    return Container(
      margin: const EdgeInsets.only(bottom: AppSpacing.s),
      padding: const EdgeInsets.all(AppSpacing.m),
      decoration: BoxDecoration(
        border: Border.all(color: AppColors.gray300),
        borderRadius: BorderRadius.circular(AppRadius.md),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Row(
            children: <Widget>[
              Expanded(child: Text(line.label, style: text.titleSmall)),
              IconButton(
                tooltip: 'Remove item',
                onPressed: widget.enabled ? widget.onRemove : null,
                icon: const Icon(Icons.close, size: 20),
              ),
            ],
          ),
          Row(
            children: <Widget>[
              IconButton(
                tooltip: 'Less',
                onPressed: widget.enabled && line.quantity > 1
                    ? () => widget.onChanged(line.copyWith(quantity: line.quantity - 1))
                    : null,
                icon: const Icon(Icons.remove, size: 20),
              ),
              SizedBox(
                width: 32,
                child: Text('${line.quantity}', textAlign: TextAlign.center, style: text.titleSmall),
              ),
              IconButton(
                tooltip: 'More',
                onPressed: widget.enabled && line.quantity < 99
                    ? () => widget.onChanged(line.copyWith(quantity: line.quantity + 1))
                    : null,
                icon: const Icon(Icons.add, size: 20),
              ),
              const Spacer(),
              SizedBox(
                width: 120,
                child: TextField(
                  controller: _price,
                  enabled: widget.enabled,
                  keyboardType: const TextInputType.numberWithOptions(decimal: true),
                  textAlign: TextAlign.right,
                  decoration: appInputDecoration(label: 'Price'),
                  onChanged: (v) {
                    final parsed = parseMoney(v);
                    if (parsed != null) widget.onChanged(line.copyWith(unitPrice: parsed));
                  },
                ),
              ),
            ],
          ),
          Align(
            alignment: Alignment.centerRight,
            child: Text(
              'Line total ${formatTaka(line.lineTotal)}',
              style: text.bodyMedium?.copyWith(color: AppColors.gray500),
            ),
          ),
        ],
      ),
    );
  }
}

/// Pick a customer you already have.
class _CustomerPicker extends ConsumerStatefulWidget {
  const _CustomerPicker();

  @override
  ConsumerState<_CustomerPicker> createState() => _CustomerPickerState();
}

class _CustomerPickerState extends ConsumerState<_CustomerPicker> {
  String _query = '';

  @override
  Widget build(BuildContext context) {
    final customers = ref.watch(customersProvider);
    final text = Theme.of(context).textTheme;
    final height = MediaQuery.of(context).size.height * 0.75;
    return Padding(
      padding: EdgeInsets.fromLTRB(
        AppSpacing.l,
        0,
        AppSpacing.l,
        MediaQuery.of(context).viewInsets.bottom + AppSpacing.l,
      ),
      child: SizedBox(
        height: height,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: <Widget>[
            Text('Choose a customer', style: text.titleMedium),
            const SizedBox(height: AppSpacing.m),
            TextField(
              autofocus: true,
              onChanged: (v) => setState(() => _query = v),
              decoration: appInputDecoration(label: 'Search', hint: 'Name or phone'),
            ),
            const SizedBox(height: AppSpacing.m),
            Expanded(
              child: customers.when(
                loading: () => const Center(child: CircularProgressIndicator()),
                error: (_, __) => SingleChildScrollView(
                  child: EmptyState(
                    icon: Icons.error_outline,
                    title: 'Could not load customers',
                    message: 'Check your connection and try again.',
                    actionLabel: 'Try again',
                    onAction: () => ref.invalidate(customersProvider),
                  ),
                ),
                data: (list) {
                  final shown = list.where((c) => c.matchesSearch(_query)).take(100).toList();
                  if (shown.isEmpty) return const Center(child: Text('No customers found.'));
                  return ListView.separated(
                    itemCount: shown.length,
                    separatorBuilder: (_, __) => const Divider(height: 1),
                    itemBuilder: (_, i) {
                      final c = shown[i];
                      return ListTile(
                        contentPadding: EdgeInsets.zero,
                        title: Text(c.displayName),
                        subtitle: Text(<String>[
                          if (c.phone != null) c.phone!,
                          '${c.ordersCount} order${c.ordersCount == 1 ? '' : 's'}',
                        ].join('  |  ')),
                        trailing: c.caution ? const CautionBadge() : null,
                        onTap: () => Navigator.of(context).pop(c),
                      );
                    },
                  );
                },
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Pick an item (and a variant) from the inventory.
class _ItemPicker extends ConsumerStatefulWidget {
  const _ItemPicker();

  @override
  ConsumerState<_ItemPicker> createState() => _ItemPickerState();
}

class _ItemPickerState extends ConsumerState<_ItemPicker> {
  Timer? _debounce;
  String _query = '';
  Future<List<Item>>? _future;
  bool _opening = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _future = _load();
  }

  @override
  void dispose() {
    _debounce?.cancel();
    super.dispose();
  }

  Future<List<Item>> _load() async {
    final shop = ref.read(currentShopProvider).valueOrNull;
    if (shop == null) return <Item>[];
    return ref.read(itemRepositoryProvider).list(shop.id, query: _query);
  }

  void _onChanged(String value) {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 350), () {
      setState(() {
        _query = value;
        _future = _load();
      });
    });
  }

  Future<void> _choose(Item summary) async {
    if (_opening) return;
    setState(() {
      _opening = true;
      _error = null;
    });
    try {
      final item = await ref.read(itemRepositoryProvider).get(summary.id) ?? summary;
      if (!mounted) return;
      if (item.variants.isEmpty) {
        Navigator.of(context).pop(OrderLine(itemId: item.id, name: item.name, quantity: 1, unitPrice: item.price));
        return;
      }
      final variant = await showDialog<ItemVariant>(
        context: context,
        builder: (dialogContext) => SimpleDialog(
          title: Text('Choose for ${item.name}'),
          children: <Widget>[
            for (final v in item.variants)
              SimpleDialogOption(
                onPressed: () => Navigator.of(dialogContext).pop(v),
                child: Text(<String>[
                  v.name,
                  formatTaka(v.price ?? item.price),
                  if (v.stock != null) 'Stock ${v.stock}',
                ].join('  |  ')),
              ),
          ],
        ),
      );
      if (variant != null && mounted) {
        Navigator.of(context).pop(
          OrderLine(
            itemId: item.id,
            name: item.name,
            variant: variant.name,
            quantity: 1,
            unitPrice: variant.price ?? item.price,
          ),
        );
      }
    } catch (_) {
      if (mounted) setState(() => _error = 'Could not open this item. Try again.');
    } finally {
      if (mounted) setState(() => _opening = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final height = MediaQuery.of(context).size.height * 0.75;
    return Padding(
      padding: EdgeInsets.fromLTRB(
        AppSpacing.l,
        0,
        AppSpacing.l,
        MediaQuery.of(context).viewInsets.bottom + AppSpacing.l,
      ),
      child: SizedBox(
        height: height,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: <Widget>[
            Text('Add from inventory', style: text.titleMedium),
            const SizedBox(height: AppSpacing.m),
            TextField(
              autofocus: true,
              onChanged: _onChanged,
              decoration: appInputDecoration(label: 'Search items', hint: 'Name or category'),
            ),
            if (_error != null) ...<Widget>[
              const SizedBox(height: AppSpacing.s),
              InlineNotice.error(_error!),
            ],
            const SizedBox(height: AppSpacing.m),
            Expanded(
              child: FutureBuilder<List<Item>>(
                future: _future,
                builder: (context, snapshot) {
                  if (snapshot.connectionState != ConnectionState.done) {
                    return const Center(child: CircularProgressIndicator());
                  }
                  if (snapshot.hasError) return const Center(child: Text('Could not load items.'));
                  final items = snapshot.data ?? const <Item>[];
                  if (items.isEmpty) return const Center(child: Text('No items found.'));
                  return ListView.separated(
                    itemCount: items.length,
                    separatorBuilder: (_, __) => const Divider(height: 1),
                    itemBuilder: (_, i) {
                      final item = items[i];
                      return ListTile(
                        contentPadding: EdgeInsets.zero,
                        title: Text(item.name),
                        subtitle: Text(<String>[
                          formatTaka(item.price),
                          item.stock == null ? 'Stock not tracked' : 'Stock ${item.stock}',
                        ].join('  |  ')),
                        enabled: !_opening,
                        onTap: () => _choose(item),
                      );
                    },
                  );
                },
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// A line that is not in the inventory (a service, a special order).
class _CustomLineDialog extends StatefulWidget {
  const _CustomLineDialog();

  @override
  State<_CustomLineDialog> createState() => _CustomLineDialogState();
}

class _CustomLineDialogState extends State<_CustomLineDialog> {
  final _name = TextEditingController();
  final _price = TextEditingController();
  String? _error;

  @override
  void dispose() {
    _name.dispose();
    _price.dispose();
    super.dispose();
  }

  void _add() {
    final name = _name.text.trim();
    final price = parseMoney(_price.text);
    if (name.isEmpty) {
      setState(() => _error = 'Enter a name.');
      return;
    }
    if (price == null) {
      setState(() => _error = 'Enter a valid price.');
      return;
    }
    Navigator.of(context).pop(OrderLine(name: name, quantity: 1, unitPrice: price));
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('Add custom item'),
      content: SizedBox(
        width: 380,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: <Widget>[
            TextField(
              controller: _name,
              autofocus: true,
              maxLength: 200,
              decoration: appInputDecoration(label: 'Name'),
            ),
            const SizedBox(height: AppSpacing.s),
            TextField(
              controller: _price,
              keyboardType: const TextInputType.numberWithOptions(decimal: true),
              decoration: appInputDecoration(label: 'Price'),
            ),
            if (_error != null) ...<Widget>[
              const SizedBox(height: AppSpacing.s),
              InlineNotice.error(_error!),
            ],
          ],
        ),
      ),
      actions: <Widget>[
        TextButton(onPressed: () => Navigator.of(context).pop(), child: const Text('Cancel')),
        TextButton(onPressed: _add, child: const Text('Add')),
      ],
    );
  }
}
