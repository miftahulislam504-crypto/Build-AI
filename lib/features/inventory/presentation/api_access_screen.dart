import 'package:build_ai/core/config/app_env.dart';
import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/app_input.dart';
import 'package:build_ai/core/widgets/confirm_dialog.dart';
import 'package:build_ai/core/widgets/empty_state.dart';
import 'package:build_ai/core/widgets/form_label.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/core/widgets/status_badge.dart';
import 'package:build_ai/features/inventory/application/inventory_providers.dart';
import 'package:build_ai/features/inventory/domain/api_key.dart';
import 'package:build_ai/features/shop/application/shop_providers.dart';
import 'package:build_ai/core/widgets/glass_card.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

String _date(DateTime? value) {
  if (value == null) return 'never';
  String two(int n) => n.toString().padLeft(2, '0');
  return '${value.year}-${two(value.month)}-${two(value.day)}';
}

class ApiAccessScreen extends ConsumerStatefulWidget {
  const ApiAccessScreen({super.key});

  @override
  ConsumerState<ApiAccessScreen> createState() => _ApiAccessScreenState();
}

class _ApiAccessScreenState extends ConsumerState<ApiAccessScreen> {
  final _name = TextEditingController();
  bool _busy = false;
  String? _error;
  String? _newKey;
  bool _copied = false;

  @override
  void dispose() {
    _name.dispose();
    super.dispose();
  }

  Future<void> _create() async {
    final shop = ref.read(currentShopProvider).valueOrNull;
    final name = _name.text.trim();
    if (shop == null || _busy) return;
    if (name.isEmpty) {
      setState(() => _error = 'Give the key a name, for example "My website".');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
      _newKey = null;
      _copied = false;
    });
    try {
      final key = await ref.read(itemRepositoryProvider).createApiKey(shop.id, name);
      ref.invalidate(apiKeysProvider);
      if (mounted) {
        setState(() {
          _newKey = key;
          _name.clear();
        });
      }
    } catch (_) {
      if (mounted) setState(() => _error = 'Could not create the key. Try again.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _revoke(ApiKeyInfo key) async {
    final confirmed = await confirmDialog(
      context,
      title: 'Revoke "${key.name}"?',
      message: 'Anything using this key will stop working immediately.',
      confirmLabel: 'Revoke',
    );
    if (!confirmed || !mounted) return;
    try {
      await ref.read(itemRepositoryProvider).revokeApiKey(key.id);
      ref.invalidate(apiKeysProvider);
    } catch (_) {
      if (mounted) setState(() => _error = 'Could not revoke the key. Try again.');
    }
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final keys = ref.watch(apiKeysProvider);
    final base = '${AppEnv.supabaseUrl}/functions/v1/public-api/v1';

    return ScreenScaffold(
      title: 'API access',
      subtitle: 'Let your own website or tools update items and stock',
      onBack: () => context.go('/inventory'),
      backLabel: 'Inventory',
      children: <Widget>[
        Text(
          'Send the key in the Authorization header as "Bearer <key>". '
          'Keep it secret: anyone with it can change your items.',
          style: text.bodyMedium,
        ),
        const FormLabel('Endpoints'),
        SelectableText(
          'PUT    $base/items\n'
          'PATCH  $base/items/stock\n'
          'POST   $base/webhooks/stock\n'
          'GET    $base/items',
          style: text.bodyMedium?.copyWith(fontWeight: FontWeight.w600),
        ),
        const SizedBox(height: AppSpacing.xs),
        Text('Details and examples are in docs/API.md in the project.', style: text.bodySmall),
        const FormLabel('Create a key'),
        TextField(
          controller: _name,
          enabled: !_busy,
          maxLength: 80,
          decoration: appInputDecoration(label: 'Key name', hint: 'My website'),
        ),
        const SizedBox(height: AppSpacing.s),
        Align(
          alignment: Alignment.centerLeft,
          child: AppButton(
            label: 'Create key',
            icon: Icons.add,
            loading: _busy,
            onPressed: _busy ? null : _create,
          ),
        ),
        if (_error != null) ...<Widget>[
          const SizedBox(height: AppSpacing.m),
          InlineNotice.error(_error!),
        ],
        if (_newKey != null) ...<Widget>[
          const SizedBox(height: AppSpacing.l),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(AppSpacing.l),
            decoration: BoxDecoration(
              border: Border.all(color: AppColors.black),
              borderRadius: BorderRadius.circular(AppRadius.md),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Text('Copy this key now. It is shown only once.', style: text.titleSmall),
                const SizedBox(height: AppSpacing.s),
                SelectableText(_newKey!, style: text.bodyMedium),
                const SizedBox(height: AppSpacing.m),
                AppButton(
                  label: _copied ? 'Copied' : 'Copy key',
                  icon: Icons.copy_outlined,
                  style: AppButtonStyle.outlined,
                  onPressed: () async {
                    await Clipboard.setData(ClipboardData(text: _newKey!));
                    if (mounted) setState(() => _copied = true);
                  },
                ),
              ],
            ),
          ),
        ],
        const FormLabel('Your keys'),
        keys.when(
          loading: () => const Center(child: CircularProgressIndicator()),
          error: (error, stack) => EmptyState(
            icon: Icons.error_outline,
            title: 'Could not load your keys',
            message: 'Check your connection and try again.',
            actionLabel: 'Try again',
            onAction: () => ref.invalidate(apiKeysProvider),
          ),
          data: (list) {
            if (list.isEmpty) {
              return Text('No keys yet.', style: text.bodyMedium);
            }
            return GlassCard(
  padding: const EdgeInsets.symmetric(horizontal: AppSpacing.l, vertical: AppSpacing.xs),
  child: Column(
    children: <Widget>[
      for (var i = 0; i < list.length; i++) ...<Widget>[
        if (i > 0) const Divider(),
        _KeyRow(info: list[i], onRevoke: () => _revoke(list[i])),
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

class _KeyRow extends StatelessWidget {
  const _KeyRow({required this.info, required this.onRevoke});

  final ApiKeyInfo info;
  final VoidCallback onRevoke;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: AppSpacing.m),
      child: Row(
        children: <Widget>[
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Text(info.name, style: text.titleSmall),
                const SizedBox(height: 2),
                Text(
                  '${info.prefix}...  |  created ${_date(info.createdAt)}  |  last used ${_date(info.lastUsedAt)}',
                  style: text.bodySmall,
                ),
              ],
            ),
          ),
          if (info.isRevoked)
            const StatusBadge(label: 'Revoked')
          else
            AppButton(label: 'Revoke', style: AppButtonStyle.text, onPressed: onRevoke),
        ],
      ),
    );
  }
}
