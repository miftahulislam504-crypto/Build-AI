import 'package:build_ai/core/constants/business_types.dart';
import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/utils/number_parse.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/app_input.dart';
import 'package:build_ai/core/widgets/choice_group.dart';
import 'package:build_ai/core/widgets/form_label.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/features/shop/application/shop_providers.dart';
import 'package:build_ai/features/shop/domain/shop.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

TimeOfDay? _parseTime(String? value) {
  if (value == null) return null;
  final parts = value.split(':');
  if (parts.length < 2) return null;
  final hour = int.tryParse(parts[0]);
  final minute = int.tryParse(parts[1]);
  if (hour == null || minute == null) return null;
  return TimeOfDay(hour: hour, minute: minute);
}

String _formatTime24(TimeOfDay time) {
  return '${time.hour.toString().padLeft(2, '0')}:${time.minute.toString().padLeft(2, '0')}';
}

/// Onboarding (first sign-in) and "Edit shop profile" use the same form.
class ShopFormScreen extends ConsumerStatefulWidget {
  const ShopFormScreen({super.key, this.editing = false});

  final bool editing;

  @override
  ConsumerState<ShopFormScreen> createState() => _ShopFormScreenState();
}

class _ShopFormScreenState extends ConsumerState<ShopFormScreen> {
  final _formKey = GlobalKey<FormState>();
  final _name = TextEditingController();
  final _delivery = TextEditingController();
  final _contactPhone = TextEditingController();
  final _address = TextEditingController();

  Shop? _existing;
  String? _businessType;
  String _replyLanguage = 'bn';
  Set<String> _payments = <String>{'cod'};
  TimeOfDay? _open;
  TimeOfDay? _close;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    if (widget.editing) {
      final shop = ref.read(currentShopProvider).valueOrNull;
      if (shop != null) {
        _existing = shop;
        _name.text = shop.name;
        _businessType = shop.businessType;
        _replyLanguage = shop.replyLanguage;
        _delivery.text = formatMoney(shop.deliveryCharge);
        _contactPhone.text = shop.contactPhone ?? '';
        _address.text = shop.address ?? '';
        _payments = shop.paymentMethods.toSet();
        _open = _parseTime(shop.officeOpen);
        _close = _parseTime(shop.officeClose);
      }
    }
  }

  @override
  void dispose() {
    _name.dispose();
    _delivery.dispose();
    _contactPhone.dispose();
    _address.dispose();
    super.dispose();
  }

  Future<void> _pickTime({required bool opening}) async {
    final initial = (opening ? _open : _close) ?? TimeOfDay(hour: opening ? 9 : 21, minute: 0);
    final picked = await showTimePicker(context: context, initialTime: initial);
    if (picked == null || !mounted) return;
    setState(() {
      if (opening) {
        _open = picked;
      } else {
        _close = picked;
      }
    });
  }

  Future<void> _save() async {
    if (_busy) return;
    if (!(_formKey.currentState?.validate() ?? false)) return;
    if (_businessType == null) {
      setState(() => _error = 'Choose your business type.');
      return;
    }
    if ((_open == null) != (_close == null)) {
      setState(() => _error = 'Set both the opening and closing time, or neither.');
      return;
    }

    final type = BusinessTypes.byId(_businessType);
    final typeChanged = _existing == null || _existing!.businessType != type.id;
    final delivery = _delivery.text.trim().isEmpty ? 0.0 : (parseMoney(_delivery.text) ?? 0.0);

    final fields = Shop.writeJson(
      name: _name.text,
      businessType: type.id,
      replyLanguage: _replyLanguage,
      orderFields: typeChanged ? type.orderFields : _existing!.orderFields,
      deliveryCharge: delivery,
      paymentMethods: <String>[
        for (final id in PaymentMethods.ids)
          if (_payments.contains(id)) id,
      ],
      officeOpen: _open == null ? null : _formatTime24(_open!),
      officeClose: _close == null ? null : _formatTime24(_close!),
      contactPhone: _contactPhone.text,
      address: _address.text,
    );

    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final repo = ref.read(shopRepositoryProvider);
      if (widget.editing && _existing != null) {
        await repo.update(_existing!.id, fields);
        ref.invalidate(currentShopProvider);
        if (mounted) context.go('/more/settings');
      } else {
        await repo.create(fields);
        // The router sees the new shop and moves on to Home.
        ref.invalidate(currentShopProvider);
      }
    } catch (_) {
      if (mounted) setState(() => _error = 'Could not save your shop. Check your connection and try again.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;

    final form = Form(
      key: _formKey,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          TextFormField(
            controller: _name,
            enabled: !_busy,
            textInputAction: TextInputAction.next,
            maxLength: 120,
            validator: (v) => (v == null || v.trim().isEmpty) ? 'Enter your shop name.' : null,
            decoration: appInputDecoration(label: 'Shop name'),
          ),
          const FormLabel('Business type'),
          ChoiceGroup<String>(
            options: <String>[for (final t in BusinessTypes.all) t.id],
            selected: _businessType,
            onChanged: (id) => setState(() => _businessType = id),
            labelOf: (id) => BusinessTypes.byId(id).label,
          ),
          const FormLabel(
            'Reply language',
            help: 'The language your AI agent uses with customers.',
          ),
          ChoiceGroup<String>(
            options: ReplyLanguages.ids,
            selected: _replyLanguage,
            onChanged: (id) => setState(() => _replyLanguage = id),
            labelOf: ReplyLanguages.label,
          ),
          const FormLabel('Delivery charge'),
          TextFormField(
            controller: _delivery,
            enabled: !_busy,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            validator: (v) {
              if (v == null || v.trim().isEmpty) return null;
              return parseMoney(v) == null ? 'Enter a valid amount.' : null;
            },
            decoration: appInputDecoration(label: 'Amount in taka', hint: '0'),
          ),
          const FormLabel(
            'Contact on invoices',
            help: 'Optional. Printed at the top of the invoices you share with customers.',
          ),
          TextFormField(
            controller: _contactPhone,
            enabled: !_busy,
            keyboardType: TextInputType.phone,
            maxLength: 40,
            decoration: appInputDecoration(label: 'Shop phone'),
          ),
          TextFormField(
            controller: _address,
            enabled: !_busy,
            maxLength: 300,
            maxLines: 2,
            decoration: appInputDecoration(label: 'Shop address'),
          ),
          const FormLabel('Payment methods'),
          MultiChoiceGroup<String>(
            options: PaymentMethods.ids,
            selected: _payments,
            onChanged: (next) => setState(() => _payments = next),
            labelOf: PaymentMethods.label,
          ),
          const FormLabel(
            'Office hours',
            help: 'Optional. Customers can still message you at any time.',
          ),
          Wrap(
            spacing: AppSpacing.s,
            runSpacing: AppSpacing.s,
            children: <Widget>[
              AppButton(
                label: _open == null ? 'Set opening time' : 'Opens ${_open!.format(context)}',
                style: AppButtonStyle.outlined,
                onPressed: _busy ? null : () => _pickTime(opening: true),
              ),
              AppButton(
                label: _close == null ? 'Set closing time' : 'Closes ${_close!.format(context)}',
                style: AppButtonStyle.outlined,
                onPressed: _busy ? null : () => _pickTime(opening: false),
              ),
              if (_open != null || _close != null)
                AppButton(
                  label: 'Clear',
                  style: AppButtonStyle.text,
                  onPressed: _busy
                      ? null
                      : () => setState(() {
                            _open = null;
                            _close = null;
                          }),
                ),
            ],
          ),
          if (_error != null) ...<Widget>[
            const SizedBox(height: AppSpacing.l),
            InlineNotice.error(_error!),
          ],
          const SizedBox(height: AppSpacing.xl),
          AppButton(
            label: widget.editing ? 'Save changes' : 'Create my shop',
            loading: _busy,
            onPressed: _busy ? null : _save,
            expand: true,
          ),
        ],
      ),
    );

    final page = ScreenScaffold(
      title: widget.editing ? 'Edit shop profile' : 'Set up your shop',
      subtitle: widget.editing ? null : 'A few details so your AI agent can start. You can change them later.',
      onBack: widget.editing ? () => context.go('/more/settings') : null,
      backLabel: 'Settings',
      children: <Widget>[form],
    );

    if (widget.editing) return page;
    // Onboarding sits outside the navigation shell, so it needs its own Scaffold.
    return Scaffold(body: page);
  }
}
