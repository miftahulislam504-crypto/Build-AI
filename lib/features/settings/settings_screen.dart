import 'package:build_ai/core/constants/business_types.dart';
import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/utils/dhaka_time.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/confirm_dialog.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/core/widgets/key_value_row.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/features/ai/application/ai_providers.dart';
import 'package:build_ai/features/ai/data/ai_repository.dart';
import 'package:build_ai/features/ai/domain/ai_models.dart';
import 'package:build_ai/features/auth/application/auth_providers.dart';
import 'package:build_ai/features/shop/application/shop_providers.dart';
import 'package:build_ai/features/shop/domain/shop.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:supabase_flutter/supabase_flutter.dart' show User;

class SettingsScreen extends ConsumerStatefulWidget {
  const SettingsScreen({super.key});

  @override
  ConsumerState<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends ConsumerState<SettingsScreen> {
  bool _signingOut = false;
  bool _testingEmail = false;
  bool _savingEmoji = false;
  bool _savingAlert = false;
  String? _aiNotice;
  bool _aiNoticeIsError = false;

  Future<void> _signOut() async {
    setState(() => _signingOut = true);
    try {
      await ref.read(authRepositoryProvider).signOut();
    } finally {
      if (mounted) setState(() => _signingOut = false);
    }
  }

  Future<void> _deleteAccount() async {
    final sure = await confirmDialog(
      context,
      title: 'Delete account?',
      message: 'Your shop, products, orders, customers and chats will be deleted. This cannot be undone.',
      confirmLabel: 'Delete',
    );
    if (!sure || !mounted) return;
    final messenger = ScaffoldMessenger.of(context);
    final auth = ref.read(authRepositoryProvider);
    try {
      await ref.read(supabaseClientProvider).functions.invoke('delete-account', body: <String, String>{'confirm': 'DELETE'});
      await auth.signOut();
    } catch (_) {
      messenger.showSnackBar(const SnackBar(
        content: Text('Could not delete. Disconnect Messenger and WhatsApp first, then try again.'),
      ));
    }
  }

  Future<void> _setEmoji(String shopId, bool value) async {
    setState(() {
      _savingEmoji = true;
      _aiNotice = null;
    });
    try {
      await ref.read(aiRepositoryProvider).setUseEmoji(shopId, value);
      ref.invalidate(currentShopProvider);
    } catch (_) {
      if (mounted) {
        setState(() {
          _aiNotice = 'Could not save this setting. Try again.';
          _aiNoticeIsError = true;
        });
      }
    } finally {
      if (mounted) setState(() => _savingEmoji = false);
    }
  }

  Future<void> _setAlert(Shop shop, String column, bool value) async {
    setState(() {
      _savingAlert = true;
      _aiNotice = null;
    });
    try {
      await ref.read(shopRepositoryProvider).update(shop.id, <String, dynamic>{column: value});
      ref.invalidate(currentShopProvider);
    } catch (_) {
      if (mounted) {
        setState(() {
          _aiNotice = 'Could not save this setting. Try again.';
          _aiNoticeIsError = true;
        });
      }
    } finally {
      if (mounted) setState(() => _savingAlert = false);
    }
  }

  Future<void> _sendTestEmail() async {
    setState(() {
      _testingEmail = true;
      _aiNotice = null;
    });
    try {
      final message = await ref.read(aiRepositoryProvider).sendTestEmail();
      if (mounted) {
        setState(() {
          _aiNotice = message;
          _aiNoticeIsError = !message.startsWith('Test email sent');
        });
      }
    } on AiException catch (e) {
      if (mounted) {
        setState(() {
          _aiNotice = e.message;
          _aiNoticeIsError = true;
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() {
          _aiNotice = 'Could not send the test email. Try again.';
          _aiNoticeIsError = true;
        });
      }
    } finally {
      if (mounted) setState(() => _testingEmail = false);
    }
  }

  /// When the plan ends, in words. Buying and renewing are on the Plan and billing screen.
  static String _planStatusText(Shop? shop) {
    if (shop == null || shop.planId == null) return 'No plan. The AI agent does not answer customers.';
    final end = shop.planExpiresAt;
    if (end == null) return 'Active';
    final now = DateTime.now();
    if (end.isBefore(now)) return 'Ended on ${dhakaDateLabel(end)}. Renew in Plan and billing.';
    final days = end.difference(now).inDays;
    if (days <= 3) return 'Ends on ${dhakaDateLabel(end)}. Renew in Plan and billing.';
    return 'Active until ${dhakaDateLabel(end)}';
  }

  static String _usageText(AiUsage? usage) {
    if (usage == null) return 'Not available';
    final limit = usage.planLimit;
    final planPart = limit == null
        ? 'No plan yet'
        : '${usage.planReplies} of $limit from your plan';
    final extra = usage.creditReplies > 0 ? ', ${usage.creditReplies} from extra messages' : '';
    return '$planPart$extra';
  }

  static String _signInMethod(User user) {
    final provider = user.appMetadata['provider'];
    if (provider == 'google') return 'Google';
    if (provider == 'email') return 'Email and password';
    return 'Other';
  }

  static String _displayName(User? user) {
    final meta = user?.userMetadata;
    final raw = meta?['full_name'] ?? meta?['name'];
    final name = raw is String ? raw.trim() : '';
    return name.isEmpty ? 'Not set' : name;
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final user = ref.watch(authStateProvider).valueOrNull;
    final shop = ref.watch(currentShopProvider).valueOrNull;

    return ScreenScaffold(
      title: 'Settings',
      subtitle: 'Your account and plan',
      onBack: () => context.go('/more'),
      backLabel: 'More',
      children: <Widget>[
        Text('Account', style: text.titleSmall),
        const SizedBox(height: AppSpacing.xs),
        const Divider(),
        KeyValueRow(label: 'Email', value: user?.email ?? 'Not available'),
        const Divider(),
        KeyValueRow(label: 'Name', value: _displayName(user)),
        const Divider(),
        KeyValueRow(
          label: 'Sign-in method',
          value: user == null ? 'Not available' : _signInMethod(user),
        ),
        const Divider(),
        const SizedBox(height: AppSpacing.xl),
        Text('Shop', style: text.titleSmall),
        const SizedBox(height: AppSpacing.xs),
        const Divider(),
        KeyValueRow(label: 'Shop name', value: shop?.name ?? 'Not available'),
        const Divider(),
        KeyValueRow(
          label: 'Reply language',
          value: shop == null ? 'Not available' : ReplyLanguages.label(shop.replyLanguage),
        ),
        const Divider(),
        const SizedBox(height: AppSpacing.m),
        Align(
          alignment: Alignment.centerLeft,
          child: AppButton(
            label: 'Edit shop profile',
            icon: Icons.edit_outlined,
            style: AppButtonStyle.outlined,
            onPressed: shop == null ? null : () => context.go('/more/settings/shop'),
          ),
        ),
        const SizedBox(height: AppSpacing.xl),
        Text('Plan', style: text.titleSmall),
        const SizedBox(height: AppSpacing.xs),
        const Divider(),
        KeyValueRow(label: 'Current plan', value: shop?.planId ?? 'No plan yet'),
        const Divider(),
        KeyValueRow(label: 'Plan status', value: _planStatusText(shop)),
        const Divider(),
        const KeyValueRow(label: 'Manage plan', value: 'Buy or renew a plan, or add extra messages.'),
        const Divider(),
        const SizedBox(height: AppSpacing.m),
        Align(
          alignment: Alignment.centerLeft,
          child: AppButton(
            label: 'Plan and billing',
            icon: Icons.workspace_premium_outlined,
            style: AppButtonStyle.outlined,
            onPressed: () => context.go('/more/billing'),
          ),
        ),
        const SizedBox(height: AppSpacing.xl),
        Text('AI agent', style: text.titleSmall),
        const SizedBox(height: AppSpacing.xs),
        const Divider(),
        KeyValueRow(
          label: 'AI replies today',
          value: _usageText(ref.watch(aiUsageProvider).valueOrNull),
        ),
        const Divider(),
        KeyValueRow(
          label: 'Test chat today',
          value: '${ref.watch(aiUsageProvider).valueOrNull?.playgroundReplies ?? 0} replies (not counted in your plan)',
        ),
        const Divider(),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: const Text('Emoji in AI replies'),
          subtitle: const Text('Off by default. Turn on to let the AI use one simple emoji now and then.'),
          value: shop?.useEmoji ?? false,
          onChanged: shop == null || _savingEmoji ? null : (value) => _setEmoji(shop.id, value),
        ),
        const Divider(),
        KeyValueRow(
          label: 'Alerts when the app is closed',
          value: 'Alerts are sent to ${user?.email ?? 'your email'}. Choose which ones you want.',
        ),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: const Text('New orders'),
          subtitle: const Text('When your AI agent takes an order, or one needs your review.'),
          value: shop?.notifyNewOrders ?? true,
          onChanged: shop == null || _savingAlert ? null : (v) => _setAlert(shop, 'notify_new_orders', v),
        ),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: const Text('Questions from the AI'),
          subtitle: const Text('When the AI needs an answer from you.'),
          value: shop?.notifyOwnerQuestions ?? true,
          onChanged:
              shop == null || _savingAlert ? null : (v) => _setAlert(shop, 'notify_owner_questions', v),
        ),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: const Text('Daily limit reached'),
          subtitle: const Text('When the AI stops because the day\'s replies are used up.'),
          value: shop?.notifyLimit ?? true,
          onChanged: shop == null || _savingAlert ? null : (v) => _setAlert(shop, 'notify_limit', v),
        ),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: const Text('Parcel problems'),
          subtitle: const Text('When a courier returns or cancels a parcel, or delivers only part of it.'),
          value: shop?.notifyCourier ?? true,
          onChanged: shop == null || _savingAlert ? null : (v) => _setAlert(shop, 'notify_courier', v),
        ),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: const Text('Ad plan ready'),
          subtitle: const Text('When an ad plan is finished, or could not be made.'),
          value: shop?.notifyAdPlan ?? true,
          onChanged: shop == null || _savingAlert ? null : (v) => _setAlert(shop, 'notify_ad_plan', v),
        ),
        const SizedBox(height: AppSpacing.s),
        Align(
          alignment: Alignment.centerLeft,
          child: AppButton(
            label: 'Send test email',
            icon: Icons.mail_outline,
            style: AppButtonStyle.outlined,
            loading: _testingEmail,
            onPressed: _sendTestEmail,
          ),
        ),
        if (_aiNotice != null) ...<Widget>[
          const SizedBox(height: AppSpacing.m),
          _aiNoticeIsError ? InlineNotice.error(_aiNotice!) : InlineNotice.info(_aiNotice!),
        ],
        const SizedBox(height: AppSpacing.xl),
        Align(
          alignment: Alignment.centerLeft,
          child: AppButton(
            label: 'Sign out',
            icon: Icons.logout,
            style: AppButtonStyle.outlined,
            loading: _signingOut,
            onPressed: _signOut,
          ),
        ),
        const SizedBox(height: AppSpacing.xl),
        Align(
          alignment: Alignment.centerLeft,
          child: TextButton(onPressed: _deleteAccount, child: const Text('Delete account')),
        ),
      ],
    );
  }
}
