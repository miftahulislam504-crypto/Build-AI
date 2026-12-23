import 'dart:async';

import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/utils/number_parse.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/app_input.dart';
import 'package:build_ai/core/widgets/choice_group.dart';
import 'package:build_ai/core/widgets/empty_state.dart';
import 'package:build_ai/core/widgets/form_label.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/core/widgets/key_value_row.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/features/couriers/application/courier_providers.dart';
import 'package:build_ai/features/couriers/domain/courier.dart';
import 'package:build_ai/features/customers/presentation/network_flag_notice.dart';
import 'package:build_ai/features/orders/application/order_providers.dart';
import 'package:build_ai/features/orders/domain/order.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

/// Book a parcel for a confirmed order: choose the courier, check the details, book.
class BookCourierScreen extends ConsumerStatefulWidget {
  const BookCourierScreen({super.key, required this.orderId});

  final String orderId;

  @override
  ConsumerState<BookCourierScreen> createState() => _BookCourierScreenState();
}

class _BookCourierScreenState extends ConsumerState<BookCourierScreen> {
  final TextEditingController _cod = TextEditingController();
  final TextEditingController _weight = TextEditingController();
  final TextEditingController _note = TextEditingController();

  String? _provider;
  ParcelArea _area = const ParcelArea();
  String? _cityName;
  String? _zoneName;
  bool _seededCod = false;
  String? _seededWeightFor;
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _cod.dispose();
    _weight.dispose();
    _note.dispose();
    super.dispose();
  }

  void _back() => context.go('/orders/${widget.orderId}');

  /// Fills the fields once from the order and the chosen courier.
  void _seed(Order order, CourierAccount? account) {
    if (!_seededCod) {
      _cod.text = formatMoney(order.total.roundToDouble());
      _seededCod = true;
    }
    if (account != null && _seededWeightFor != account.provider) {
      _weight.text = account.defaultWeightGrams.toString();
      _seededWeightFor = account.provider;
    }
  }

  void _choose(CourierProviderInfo info) {
    setState(() {
      _provider = info.provider;
      _area = const ParcelArea();
      _cityName = null;
      _zoneName = null;
      _error = null;
    });
  }

  Future<CourierArea?> _pick(String provider, String level, {int? parentId}) {
    return showModalBottomSheet<CourierArea>(
      context: context,
      isScrollControlled: true,
      builder: (_) => _AreaSheet(provider: provider, level: level, parentId: parentId),
    );
  }

  Future<void> _pickCity(String provider) async {
    final city = await _pick(provider, 'city');
    if (city == null || !mounted) return;
    setState(() {
      _area = ParcelArea(cityId: city.id);
      _cityName = city.name;
      _zoneName = null;
    });
  }

  Future<void> _pickZone(String provider) async {
    final cityId = _area.cityId;
    if (cityId == null) return;
    final zone = await _pick(provider, 'zone', parentId: cityId);
    if (zone == null || !mounted) return;
    setState(() {
      _area = ParcelArea(cityId: cityId, zoneId: zone.id);
      _zoneName = zone.name;
    });
  }

  Future<void> _pickPlace(String provider) async {
    final zoneId = _area.zoneId;
    final area = await _pick(provider, 'area', parentId: zoneId);
    if (area == null || !mounted) return;
    setState(() {
      _area = ParcelArea(cityId: _area.cityId, zoneId: zoneId, areaId: area.id, areaName: area.name);
    });
  }

  Future<void> _book(Order order, CourierProviderInfo info, CourierAccount account) async {
    final cod = parseWholeNumber(_cod.text);
    final grams = parseWholeNumber(_weight.text);
    if (cod == null || cod < 0) {
      setState(() => _error = 'Enter the cash to collect as a whole number of taka. Use 0 if the customer already paid.');
      return;
    }
    if (grams == null || grams < 1 || grams > 25000) {
      setState(() => _error = 'Enter the weight in grams, from 1 to 25000.');
      return;
    }
    if (info.needsArea && _area.areaId == null) {
      setState(() => _error = 'Choose the delivery area for ${info.name}.');
      return;
    }
    if (info.needsStore && account.storeId == null) {
      setState(() => _error = 'Choose a pickup store for ${info.name} first.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref.read(courierRepositoryProvider).book(
            orderId: order.id,
            provider: info.provider,
            area: info.hasAreas ? _area : null,
            weightGrams: grams,
            codAmount: cod,
            note: _note.text,
          );
      refreshOrders(ref, orderId: order.id, customerId: order.customerId);
      if (mounted) _back();
    } on CourierException catch (e) {
      // After a cut-off booking the order stays locked, so reload it to show that.
      refreshOrders(ref, orderId: order.id, customerId: order.customerId);
      if (mounted) setState(() => _error = e.message);
    } catch (_) {
      if (mounted) setState(() => _error = 'Could not confirm the booking. Check the order before you book again.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final orderAsync = ref.watch(orderProvider(widget.orderId));
    final directoryAsync = ref.watch(courierDirectoryProvider);

    Widget scaffold(List<Widget> children, {String? subtitle}) => ScreenScaffold(
          title: 'Book a courier',
          subtitle: subtitle,
          onBack: _back,
          backLabel: 'Order',
          children: children,
        );

    if (orderAsync.isLoading || directoryAsync.isLoading) {
      return scaffold(const <Widget>[Padding(padding: EdgeInsets.all(AppSpacing.xl), child: Center(child: CircularProgressIndicator()))]);
    }
    if (orderAsync.hasError || directoryAsync.hasError) {
      final error = directoryAsync.error;
      return scaffold(<Widget>[
        EmptyState(
          icon: Icons.error_outline,
          title: 'Could not load this page',
          message: error is CourierException ? error.message : 'Check your connection and try again.',
          actionLabel: 'Try again',
          onAction: () {
            ref.invalidate(orderProvider(widget.orderId));
            ref.invalidate(courierDirectoryProvider);
          },
        ),
      ]);
    }

    final order = orderAsync.value;
    final directory = directoryAsync.value;
    if (order == null || directory == null) {
      return scaffold(const <Widget>[EmptyState(icon: Icons.search_off, title: 'Order not found', message: 'It may have been removed.')]);
    }
    if (order.hasParcel || order.status != OrderStatus.confirmed) {
      return scaffold(<Widget>[
        const InlineNotice.info('Only a confirmed order without a parcel can be booked.'),
        const SizedBox(height: AppSpacing.l),
        AppButton(label: 'Back to the order', style: AppButtonStyle.outlined, onPressed: _back),
      ], subtitle: 'Order #${order.orderNo}');
    }

    final bookable = directory.bookable;
    if (bookable.isEmpty) {
      final broken = directory.accounts.any((a) => a.needsReconnect);
      return scaffold(<Widget>[
        EmptyState(
          icon: Icons.local_shipping_outlined,
          title: broken ? 'Your courier needs reconnecting' : 'No courier is connected',
          message: broken
              ? 'A courier did not accept its saved login. Open Couriers and enter it again.'
              : 'Connect a courier once, then you can book parcels from any confirmed order.',
          actionLabel: 'Open Couriers',
          onAction: () => context.go('/more/couriers'),
        ),
      ], subtitle: 'Order #${order.orderNo}');
    }

    // One courier needs no choosing.
    final chosenProvider = _provider ?? (bookable.length == 1 ? bookable.first.provider : null);
    final info = chosenProvider == null ? null : directory.infoOf(chosenProvider);
    final account = chosenProvider == null ? null : directory.accountOf(chosenProvider);
    _seed(order, account);

    return scaffold(<Widget>[
      if (_error != null) ...<Widget>[InlineNotice.error(_error!), const SizedBox(height: AppSpacing.m)],
      NetworkFlagNotice(customerId: order.customerId),
      const Divider(),
      KeyValueRow(label: 'Customer', value: order.customerName ?? 'Not given'),
      const Divider(),
      KeyValueRow(label: 'Phone', value: order.customerPhone ?? 'Not given'),
      const Divider(),
      KeyValueRow(label: 'Address', value: order.customerAddress ?? 'Not given'),
      const Divider(),
      KeyValueRow(label: 'Order total', value: formatTaka(order.total)),
      const Divider(),
      Align(
        alignment: Alignment.centerLeft,
        child: TextButton(onPressed: () => context.go('/orders/${order.id}/edit'), child: const Text('Edit the order details')),
      ),
      const FormLabel('Courier'),
      ChoiceGroup<CourierProviderInfo>(
        options: bookable,
        selected: info,
        onChanged: _choose,
        labelOf: (p) => p.name,
      ),
      if (info != null && account != null) ..._form(order, info, account),
    ], subtitle: 'Order #${order.orderNo}');
  }

  List<Widget> _form(Order order, CourierProviderInfo info, CourierAccount account) {
    final noStore = info.needsStore && account.storeId == null;
    return <Widget>[
      if (account.sandbox)
        const Padding(
          padding: EdgeInsets.only(top: AppSpacing.m),
          child: InlineNotice.info('This courier is connected to its test server. The parcel will not be real.'),
        ),
      if (noStore)
        Padding(
          padding: const EdgeInsets.only(top: AppSpacing.m),
          child: InlineNotice.error('Choose a pickup store for ${info.name} first (More, Couriers, ${info.name}).'),
        ),
      if (info.hasAreas) ..._areaFields(info),
      const FormLabel('Cash to collect (taka)', help: 'What the rider takes from the customer. Enter 0 if they already paid.'),
      TextField(
        controller: _cod,
        keyboardType: TextInputType.number,
        decoration: appInputDecoration(label: 'Cash to collect'),
      ),
      const FormLabel('Weight (grams)'),
      TextField(
        controller: _weight,
        keyboardType: TextInputType.number,
        decoration: appInputDecoration(label: 'Weight'),
      ),
      const FormLabel('Note for the rider (optional)'),
      TextField(
        controller: _note,
        maxLength: 200,
        decoration: appInputDecoration(label: 'Note'),
      ),
      const SizedBox(height: AppSpacing.l),
      AppButton(
        label: 'Book with ${info.name}',
        loading: _busy,
        onPressed: _busy || noStore ? null : () => _book(order, info, account),
      ),
      const SizedBox(height: AppSpacing.s),
      Text(
        'The order moves to Booked. You can print the label from the order screen.',
        style: Theme.of(context).textTheme.bodySmall,
      ),
    ];
  }

  List<Widget> _areaFields(CourierProviderInfo info) {
    final mustPick = info.needsArea;
    final place = _area.areaName;
    if (info.provider == 'redx') {
      return <Widget>[
        FormLabel('Delivery area', help: mustPick ? 'RedX needs the area for every parcel.' : null),
        Row(
          children: <Widget>[
            Expanded(child: Text(place ?? 'Not chosen', style: Theme.of(context).textTheme.bodyMedium)),
            AppButton(
              label: place == null ? 'Choose' : 'Change',
              style: AppButtonStyle.outlined,
              onPressed: _busy ? null : () => _pickPlace(info.provider),
            ),
          ],
        ),
      ];
    }
    // Pathao: city, zone and area, all optional. Pathao works them out from the address when left out.
    return <Widget>[
      const FormLabel('Delivery place (optional)', help: 'Helps Pathao find the address. Leave empty and Pathao reads it from the address.'),
      Wrap(
        spacing: AppSpacing.s,
        runSpacing: AppSpacing.s,
        crossAxisAlignment: WrapCrossAlignment.center,
        children: <Widget>[
          AppButton(label: _cityName ?? 'City', style: AppButtonStyle.outlined, onPressed: _busy ? null : () => _pickCity(info.provider)),
          AppButton(
            label: _zoneName ?? 'Zone',
            style: AppButtonStyle.outlined,
            onPressed: _busy || _area.cityId == null ? null : () => _pickZone(info.provider),
          ),
          AppButton(
            label: place ?? 'Area',
            style: AppButtonStyle.outlined,
            onPressed: _busy || _area.zoneId == null ? null : () => _pickPlace(info.provider),
          ),
          if (!_area.isEmpty)
            TextButton(
              onPressed: _busy
                  ? null
                  : () => setState(() {
                        _area = const ParcelArea();
                        _cityName = null;
                        _zoneName = null;
                      }),
              child: const Text('Clear'),
            ),
        ],
      ),
    ];
  }
}

/// A list of places to choose from. Pathao's lists are loaded once and filtered here; RedX has one long
/// list, so it is searched on the server.
class _AreaSheet extends ConsumerStatefulWidget {
  const _AreaSheet({required this.provider, required this.level, this.parentId});

  final String provider;
  final String level;
  final int? parentId;

  @override
  ConsumerState<_AreaSheet> createState() => _AreaSheetState();
}

class _AreaSheetState extends ConsumerState<_AreaSheet> {
  final TextEditingController _search = TextEditingController();
  Timer? _debounce;
  List<CourierArea> _all = const <CourierArea>[];
  bool _loading = true;
  String? _error;

  bool get _serverSearch => widget.provider == 'redx';

  @override
  void initState() {
    super.initState();
    if (!_serverSearch) _load();
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _search.dispose();
    super.dispose();
  }

  Future<void> _load({String? search}) async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final list = await ref.read(courierRepositoryProvider).areas(
            provider: widget.provider,
            level: widget.level,
            parentId: widget.parentId,
            search: search,
          );
      if (mounted) setState(() => _all = list);
    } on CourierException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } catch (_) {
      if (mounted) setState(() => _error = 'Could not load the list. Try again.');
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  void _changed(String value) {
    if (!_serverSearch) {
      setState(() {});
      return;
    }
    _debounce?.cancel();
    final word = value.trim();
    if (word.length < 2) {
      setState(() {
        _all = const <CourierArea>[];
        _loading = false;
      });
      return;
    }
    _debounce = Timer(const Duration(milliseconds: 400), () => _load(search: word));
  }

  List<CourierArea> get _shown {
    if (_serverSearch) return _all;
    final word = _search.text.trim().toLowerCase();
    if (word.isEmpty) return _all;
    return _all.where((a) => a.name.toLowerCase().contains(word)).toList();
  }

  @override
  Widget build(BuildContext context) {
    final title = switch (widget.level) {
      'city' => 'Choose the city',
      'zone' => 'Choose the zone',
      _ => 'Choose the area',
    };
    final shown = _shown;
    return Padding(
      padding: EdgeInsets.fromLTRB(AppSpacing.l, AppSpacing.l, AppSpacing.l, MediaQuery.of(context).viewInsets.bottom + AppSpacing.l),
      child: SizedBox(
        height: MediaQuery.of(context).size.height * 0.7,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Text(title, style: Theme.of(context).textTheme.titleMedium),
            const SizedBox(height: AppSpacing.m),
            TextField(
              controller: _search,
              autofocus: _serverSearch,
              onChanged: _changed,
              decoration: appInputDecoration(label: _serverSearch ? 'Type at least 2 letters' : 'Search'),
            ),
            const SizedBox(height: AppSpacing.m),
            if (_error != null) ...<Widget>[InlineNotice.error(_error!), const SizedBox(height: AppSpacing.m)],
            Expanded(
              child: _loading
                  ? const Center(child: CircularProgressIndicator())
                  : shown.isEmpty
                      ? Center(
                          child: Text(
                            _serverSearch && _search.text.trim().length < 2 ? 'Search for an area.' : 'Nothing found.',
                            style: Theme.of(context).textTheme.bodyMedium,
                          ),
                        )
                      : ListView.separated(
                          itemCount: shown.length,
                          separatorBuilder: (context, index) => const Divider(height: 1),
                          itemBuilder: (context, index) {
                            final place = shown[index];
                            return ListTile(
                              contentPadding: EdgeInsets.zero,
                              title: Text(place.name),
                              subtitle: place.detail == null ? null : Text(place.detail!),
                              onTap: () => Navigator.of(context).pop(place),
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
