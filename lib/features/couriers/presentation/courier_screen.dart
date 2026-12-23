import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/utils/number_parse.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/app_input.dart';
import 'package:build_ai/core/widgets/confirm_dialog.dart';
import 'package:build_ai/core/widgets/empty_state.dart';
import 'package:build_ai/core/widgets/form_label.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/core/widgets/key_value_row.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/core/widgets/status_badge.dart';
import 'package:build_ai/features/couriers/application/courier_providers.dart';
import 'package:build_ai/features/couriers/domain/courier.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

/// One courier: connect it (the login form), or manage it (pickup store, default weight, disconnect).
class CourierScreen extends ConsumerStatefulWidget {
  const CourierScreen({super.key, required this.provider});

  final String provider;

  @override
  ConsumerState<CourierScreen> createState() => _CourierScreenState();
}

class _CourierScreenState extends ConsumerState<CourierScreen> {
  final Map<String, TextEditingController> _controllers = <String, TextEditingController>{};
  final TextEditingController _weight = TextEditingController();
  bool _sandbox = false;
  bool _showSecrets = false;
  bool _busy = false;
  String? _error;
  String? _notice;

  /// Stores offered right after connecting, when the account has several.
  List<CourierStore> _choose = const <CourierStore>[];
  String? _weightFor;

  @override
  void dispose() {
    for (final c in _controllers.values) {
      c.dispose();
    }
    _weight.dispose();
    super.dispose();
  }

  TextEditingController _controller(String key) => _controllers.putIfAbsent(key, TextEditingController.new);

  void _back() => context.go('/more/couriers');

  Future<void> _run(Future<void> Function() action) async {
    setState(() {
      _busy = true;
      _error = null;
      _notice = null;
    });
    try {
      await action();
    } on CourierException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } catch (_) {
      if (mounted) setState(() => _error = 'That did not work. Check your connection and try again.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _connect(CourierProviderInfo info) {
    return _run(() async {
      final fields = <String, String>{
        for (final f in info.fields) f.key: _controller(f.key).text.trim(),
      };
      final outcome = await ref.read(courierRepositoryProvider).connect(
            provider: info.provider,
            fields: fields,
            sandbox: _sandbox && info.hasSandbox,
          );
      // The login is on the server now. Do not keep it in the form.
      for (final c in _controllers.values) {
        c.clear();
      }
      ref.invalidate(courierDirectoryProvider);
      if (!mounted) return;
      setState(() {
        _choose = outcome.needsStore ? outcome.stores : const <CourierStore>[];
        _notice = outcome.message ??
            (outcome.needsStore && outcome.stores.isEmpty
                ? 'Connected, but your ${info.name} account has no pickup store yet.'
                : '${info.name} is connected.');
      });
    });
  }

  Future<void> _setStore(CourierProviderInfo info, CourierStore store) {
    return _run(() async {
      await ref.read(courierRepositoryProvider).updateSettings(provider: info.provider, storeId: store.id);
      ref.invalidate(courierDirectoryProvider);
      if (mounted) {
        setState(() {
          _choose = const <CourierStore>[];
          _notice = 'Pickup store: ${store.name}.';
        });
      }
    });
  }

  Future<void> _changeStore(CourierProviderInfo info) {
    return _run(() async {
      final stores = await ref.read(courierRepositoryProvider).stores(info.provider);
      if (!mounted) return;
      setState(() {
        _choose = stores;
        if (stores.isEmpty) _notice = 'Your ${info.name} account has no pickup store.';
      });
    });
  }

  Future<void> _saveWeight(CourierProviderInfo info) {
    final grams = parseWholeNumber(_weight.text);
    if (grams == null || grams < 1 || grams > 25000) {
      setState(() => _error = 'Enter the weight in grams, from 1 to 25000.');
      return Future<void>.value();
    }
    return _run(() async {
      await ref.read(courierRepositoryProvider).updateSettings(provider: info.provider, defaultWeightGrams: grams);
      ref.invalidate(courierDirectoryProvider);
      if (mounted) setState(() => _notice = 'Default weight saved.');
    });
  }

  Future<void> _saveStoreName(CourierProviderInfo info, String name) {
    return _run(() async {
      await ref.read(courierRepositoryProvider).updateSettings(provider: info.provider, storeName: name);
      ref.invalidate(courierDirectoryProvider);
      if (mounted) setState(() => _notice = 'Store name saved.');
    });
  }

  Future<void> _disconnect(CourierProviderInfo info) async {
    final sure = await confirmDialog(
      context,
      title: 'Disconnect ${info.name}?',
      message: 'Your saved login is deleted. Parcels already booked stay on their orders, but the app can '
          'no longer follow them until you connect ${info.name} again.',
      confirmLabel: 'Disconnect',
    );
    if (!sure) return;
    await _run(() async {
      await ref.read(courierRepositoryProvider).disconnect(info.provider);
      ref.invalidate(courierDirectoryProvider);
      if (mounted) _back();
    });
  }

  @override
  Widget build(BuildContext context) {
    final directory = ref.watch(courierDirectoryProvider);
    final name = CourierDirectory.nameOf(widget.provider);

    return directory.when(
      loading: () => ScreenScaffold(
        title: name,
        onBack: _back,
        backLabel: 'Couriers',
        children: const <Widget>[Padding(padding: EdgeInsets.all(AppSpacing.xl), child: Center(child: CircularProgressIndicator()))],
      ),
      error: (error, stack) => ScreenScaffold(
        title: name,
        onBack: _back,
        backLabel: 'Couriers',
        children: <Widget>[
          EmptyState(
            icon: Icons.error_outline,
            title: 'Could not load this courier',
            message: error is CourierException ? error.message : 'Check your connection and try again.',
            actionLabel: 'Try again',
            onAction: () => ref.invalidate(courierDirectoryProvider),
          ),
        ],
      ),
      data: (data) {
        final info = data.infoOf(widget.provider);
        if (info == null) {
          return ScreenScaffold(
            title: name,
            onBack: _back,
            backLabel: 'Couriers',
            children: const <Widget>[EmptyState(icon: Icons.local_shipping_outlined, title: 'Unknown courier', message: 'Go back and choose one from the list.')],
          );
        }
        final account = data.accountOf(info.provider);
        return ScreenScaffold(
          title: info.name,
          subtitle: account == null ? 'Not connected' : (account.needsReconnect ? 'Needs reconnecting' : 'Connected'),
          onBack: _back,
          backLabel: 'Couriers',
          children: <Widget>[
            if (_notice != null) ...<Widget>[InlineNotice.info(_notice!), const SizedBox(height: AppSpacing.m)],
            if (_error != null) ...<Widget>[InlineNotice.error(_error!), const SizedBox(height: AppSpacing.m)],
            if (info.note != null) ...<Widget>[InlineNotice.info(info.note!), const SizedBox(height: AppSpacing.m)],
            if (account != null && account.needsReconnect) ...<Widget>[
              InlineNotice.error(account.lastError ?? '${info.name} did not accept the saved login. Enter it again below.'),
              const SizedBox(height: AppSpacing.m),
            ],
            if (account != null && !account.needsReconnect) ..._manage(info, account) else ..._connectForm(info),
          ],
        );
      },
    );
  }

  List<Widget> _connectForm(CourierProviderInfo info) {
    return <Widget>[
      const FormLabel('Login', help: 'Copy these from your courier panel. They are encrypted and never shown again.'),
      for (final field in info.fields) ...<Widget>[
        TextField(
          controller: _controller(field.key),
          obscureText: field.secret && !_showSecrets,
          autocorrect: false,
          enableSuggestions: false,
          decoration: appInputDecoration(label: field.label),
        ),
        const SizedBox(height: AppSpacing.m),
      ],
      Align(
        alignment: Alignment.centerLeft,
        child: TextButton.icon(
          onPressed: () => setState(() => _showSecrets = !_showSecrets),
          icon: Icon(_showSecrets ? Icons.visibility_off_outlined : Icons.visibility_outlined, size: 18),
          label: Text(_showSecrets ? 'Hide' : 'Show'),
        ),
      ),
      if (info.hasSandbox)
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: const Text('Use the test server'),
          subtitle: Text('Only to try the connection. Parcels made on ${info.name}\'s test server are not real.'),
          value: _sandbox,
          onChanged: _busy ? null : (v) => setState(() => _sandbox = v),
        ),
      const SizedBox(height: AppSpacing.m),
      AppButton(
        label: 'Connect ${info.name}',
        loading: _busy,
        onPressed: _busy ? null : () => _connect(info),
      ),
      if (_choose.isNotEmpty) ..._storeChooser(info),
    ];
  }

  List<Widget> _storeChooser(CourierProviderInfo info) {
    return <Widget>[
      const FormLabel('Pickup store', help: 'The store the rider collects parcels from.'),
      for (final store in _choose)
        ListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(store.name),
          subtitle: store.address == null ? null : Text(store.address!),
          trailing: const Icon(Icons.chevron_right),
          onTap: _busy ? null : () => _setStore(info, store),
        ),
    ];
  }

  List<Widget> _manage(CourierProviderInfo info, CourierAccount account) {
    if (_weightFor != info.provider) {
      _weight.text = account.defaultWeightGrams.toString();
      _weightFor = info.provider;
    }
    return <Widget>[
      Row(children: <Widget>[StatusBadge(label: account.sandbox ? 'Connected (test server)' : 'Connected', filled: true)]),
      const SizedBox(height: AppSpacing.m),
      if (!account.verified)
        const InlineNotice.info('This login has not been tested yet. It is checked when you book the first parcel.'),
      if (!account.verified) const SizedBox(height: AppSpacing.m),
      if (info.needsStore) ...<Widget>[
        const Divider(),
        KeyValueRow(label: 'Pickup store', value: account.storeName ?? 'Not chosen yet'),
        if (account.storeId == null)
          const InlineNotice.error('Choose a pickup store before you book a parcel.'),
        if (account.storeId == null) const SizedBox(height: AppSpacing.s),
        AppButton(
          label: account.storeId == null ? 'Choose a store' : 'Change store',
          style: AppButtonStyle.outlined,
          onPressed: _busy ? null : () => _changeStore(info),
        ),
        if (_choose.isNotEmpty) ..._storeChooser(info),
      ],
      if (info.provider == 'paperfly') ...<Widget>[
        const Divider(),
        KeyValueRow(label: 'Store name', value: account.storeName ?? 'Not set'),
        AppButton(
          label: 'Change store name',
          style: AppButtonStyle.outlined,
          onPressed: _busy ? null : () => _renamePaperfly(info, account),
        ),
      ],
      const Divider(),
      const FormLabel('Default weight', help: 'Put on every parcel unless you change it when booking. In grams.'),
      Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Expanded(
            child: TextField(
              controller: _weight,
              keyboardType: TextInputType.number,
              decoration: appInputDecoration(label: 'Weight (grams)'),
            ),
          ),
          const SizedBox(width: AppSpacing.m),
          AppButton(label: 'Save', style: AppButtonStyle.outlined, onPressed: _busy ? null : () => _saveWeight(info)),
        ],
      ),
      const SizedBox(height: AppSpacing.xl),
      Wrap(
        spacing: AppSpacing.s,
        runSpacing: AppSpacing.s,
        children: <Widget>[
          AppButton(
            label: 'Connect again',
            style: AppButtonStyle.outlined,
            onPressed: _busy ? null : () => _reconnect(info),
          ),
          AppButton(
            label: 'Disconnect',
            style: AppButtonStyle.outlined,
            onPressed: _busy ? null : () => _disconnect(info),
          ),
        ],
      ),
    ];
  }

  /// Shows the login form again (to change the login), without disconnecting first.
  void _reconnect(CourierProviderInfo info) {
    setState(() {
      _notice = null;
      _error = null;
    });
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (sheetContext) => Padding(
        padding: EdgeInsets.fromLTRB(AppSpacing.l, AppSpacing.l, AppSpacing.l, MediaQuery.of(sheetContext).viewInsets.bottom + AppSpacing.l),
        child: _ReconnectForm(
          info: info,
          onSubmit: (fields, sandbox) async {
            await ref.read(courierRepositoryProvider).connect(provider: info.provider, fields: fields, sandbox: sandbox);
            ref.invalidate(courierDirectoryProvider);
            if (sheetContext.mounted) Navigator.of(sheetContext).pop();
            if (mounted) setState(() => _notice = '${info.name} login saved.');
          },
        ),
      ),
    );
  }

  Future<void> _renamePaperfly(CourierProviderInfo info, CourierAccount account) async {
    final controller = TextEditingController(text: account.storeName ?? '');
    final name = await showDialog<String>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('Paperfly store name'),
        content: TextField(controller: controller, decoration: appInputDecoration(label: 'Store name')),
        actions: <Widget>[
          TextButton(onPressed: () => Navigator.of(dialogContext).pop(), child: const Text('Cancel')),
          TextButton(onPressed: () => Navigator.of(dialogContext).pop(controller.text.trim()), child: const Text('Save')),
        ],
      ),
    );
    controller.dispose();
    if (name == null || name.isEmpty || !mounted) return;
    await _saveStoreName(info, name);
  }
}

/// The login form in a sheet, for changing the login of a connected courier.
class _ReconnectForm extends StatefulWidget {
  const _ReconnectForm({required this.info, required this.onSubmit});

  final CourierProviderInfo info;
  final Future<void> Function(Map<String, String> fields, bool sandbox) onSubmit;

  @override
  State<_ReconnectForm> createState() => _ReconnectFormState();
}

class _ReconnectFormState extends State<_ReconnectForm> {
  late final Map<String, TextEditingController> _controllers = <String, TextEditingController>{
    for (final f in widget.info.fields) f.key: TextEditingController(),
  };
  bool _sandbox = false;
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    for (final c in _controllers.values) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _submit() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await widget.onSubmit(
        <String, String>{for (final e in _controllers.entries) e.key: e.value.text.trim()},
        _sandbox && widget.info.hasSandbox,
      );
    } on CourierException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } catch (_) {
      if (mounted) setState(() => _error = 'That did not work. Check your connection and try again.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return SingleChildScrollView(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Text('Change ${widget.info.name} login', style: Theme.of(context).textTheme.titleMedium),
          const SizedBox(height: AppSpacing.m),
          if (_error != null) ...<Widget>[InlineNotice.error(_error!), const SizedBox(height: AppSpacing.m)],
          for (final f in widget.info.fields) ...<Widget>[
            TextField(
              controller: _controllers[f.key],
              obscureText: f.secret,
              autocorrect: false,
              enableSuggestions: false,
              decoration: appInputDecoration(label: f.label),
            ),
            const SizedBox(height: AppSpacing.m),
          ],
          if (widget.info.hasSandbox)
            SwitchListTile(
              contentPadding: EdgeInsets.zero,
              title: const Text('Use the test server'),
              value: _sandbox,
              onChanged: _busy ? null : (v) => setState(() => _sandbox = v),
            ),
          AppButton(label: 'Save login', loading: _busy, onPressed: _busy ? null : _submit),
        ],
      ),
    );
  }
}
