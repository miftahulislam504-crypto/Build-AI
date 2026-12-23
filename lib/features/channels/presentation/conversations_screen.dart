import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/utils/dhaka_time.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/confirm_dialog.dart';
import 'package:build_ai/core/widgets/empty_state.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/core/widgets/status_badge.dart';
import 'package:build_ai/features/ai/application/ai_providers.dart';
import 'package:build_ai/features/ai/domain/ai_models.dart';
import 'package:build_ai/features/channels/application/channel_providers.dart';
import 'package:build_ai/features/channels/data/channel_repository.dart';
import 'package:build_ai/features/channels/domain/channel.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

/// "whatsapp" or "messenger", read from the address of the screen (both kinds share these screens).
String _platformOf(BuildContext context) {
  return GoRouterState.of(context).uri.path.contains('/agents/whatsapp/') ? 'whatsapp' : 'messenger';
}

/// The chats on one Page or WhatsApp number, newest first.
class ConversationsScreen extends ConsumerWidget {
  const ConversationsScreen({super.key, required this.channelId});

  final String channelId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final text = Theme.of(context).textTheme;
    final conversations = ref.watch(channelConversationsProvider(channelId));
    final now = DateTime.now();
    final platform = _platformOf(context);
    final whatsApp = platform == 'whatsapp';

    return ScreenScaffold(
      title: 'Customer chats',
      subtitle: whatsApp ? 'Chats the AI had on this number' : 'Chats the AI had on this Page',
      onBack: () => context.go('/more/agents/$platform/$channelId'),
      backLabel: whatsApp ? 'Number' : 'Page',
      children: <Widget>[
        conversations.when(
          loading: () => const Padding(
            padding: EdgeInsets.all(AppSpacing.xl),
            child: Center(child: CircularProgressIndicator()),
          ),
          error: (error, stack) => EmptyState(
            icon: Icons.error_outline,
            title: 'Could not load the chats',
            message: 'Check your connection and try again.',
            actionLabel: 'Try again',
            onAction: () => ref.invalidate(channelConversationsProvider(channelId)),
          ),
          data: (list) {
            if (list.isEmpty) {
              return EmptyState(
                icon: Icons.forum_outlined,
                title: 'No chats yet',
                message: whatsApp
                    ? 'When a customer messages your WhatsApp number and the AI answers, the chat appears here.'
                    : 'When a customer messages your Page and the AI answers, the chat appears here.',
              );
            }
            return Column(
              children: <Widget>[
                for (final c in list)
                  InkWell(
                    onTap: () => context.go('/more/agents/$platform/$channelId/chats/${c.id}'),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(vertical: AppSpacing.m),
                      child: Row(
                        children: <Widget>[
                          const Icon(Icons.person_outline, size: 24),
                          const SizedBox(width: AppSpacing.l),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: <Widget>[
                                Text(c.displayName, style: text.titleMedium),
                                Text(
                                  c.lastCustomerMsgAt == null ? 'No message yet' : timeAgo(c.lastCustomerMsgAt!, now),
                                  style: text.bodySmall?.copyWith(color: AppColors.gray500),
                                ),
                              ],
                            ),
                          ),
                          if (c.blocked) const StatusBadge(label: 'Blocked'),
                          if (!c.blocked && c.state == 'ordered') const StatusBadge(label: 'Ordered'),
                          const SizedBox(width: AppSpacing.s),
                          const Icon(Icons.chevron_right),
                        ],
                      ),
                    ),
                  ),
              ],
            );
          },
        ),
      ],
    );
  }
}

/// One chat, read only, with block and unblock.
class ConversationScreen extends ConsumerStatefulWidget {
  const ConversationScreen({super.key, required this.channelId, required this.conversationId});

  final String channelId;
  final String conversationId;

  @override
  ConsumerState<ConversationScreen> createState() => _ConversationScreenState();
}

class _ConversationScreenState extends ConsumerState<ConversationScreen> {
  bool _busy = false;
  String? _error;

  Future<void> _setBlocked(ChannelConversation conversation, {required bool blocked}) async {
    if (blocked) {
      final ok = await confirmDialog(
        context,
        title: 'Block ${conversation.displayName}?',
        message: 'The AI will not read or answer this customer any more. You can unblock them later.',
        confirmLabel: 'Block',
      );
      if (!ok || !mounted) return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref.read(channelRepositoryProvider).setBlocked(conversation.id, blocked: blocked);
      ref.invalidate(channelConversationProvider(widget.conversationId));
      ref.invalidate(channelConversationsProvider(widget.channelId));
    } on ChannelException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final conversation = ref.watch(channelConversationProvider(widget.conversationId));
    final messages = ref.watch(conversationMessagesProvider(widget.conversationId));
    final platform = _platformOf(context);

    return ScreenScaffold(
      title: conversation.valueOrNull?.displayName ?? 'Chat',
      subtitle: platform == 'whatsapp'
          ? 'Read only. To answer yourself, write in the WhatsApp Business app; the AI then stays quiet in this chat for a while.'
          : 'Read only. To answer yourself, use your Page inbox on Facebook; the AI then stays quiet in this chat for a while.',
      onBack: () => context.go('/more/agents/$platform/${widget.channelId}/chats'),
      backLabel: 'Chats',
      children: <Widget>[
        if (_error != null) ...<Widget>[
          InlineNotice.error(_error!),
          const SizedBox(height: AppSpacing.m),
        ],
        conversation.maybeWhen(
          data: (c) {
            if (c == null) return const SizedBox.shrink();
            return Padding(
              padding: const EdgeInsets.only(bottom: AppSpacing.l),
              child: Align(
                alignment: Alignment.centerLeft,
                child: c.blocked
                    ? AppButton(
                        label: 'Unblock customer',
                        style: AppButtonStyle.outlined,
                        loading: _busy,
                        onPressed: _busy ? null : () => _setBlocked(c, blocked: false),
                      )
                    : AppButton(
                        label: 'Block customer',
                        style: AppButtonStyle.outlined,
                        icon: Icons.block,
                        onPressed: _busy ? null : () => _setBlocked(c, blocked: true),
                      ),
              ),
            );
          },
          orElse: () => const SizedBox.shrink(),
        ),
        messages.when(
          loading: () => const Padding(
            padding: EdgeInsets.all(AppSpacing.xl),
            child: Center(child: CircularProgressIndicator()),
          ),
          error: (error, stack) => EmptyState(
            icon: Icons.error_outline,
            title: 'Could not load the messages',
            message: 'Check your connection and try again.',
            actionLabel: 'Try again',
            onAction: () => ref.invalidate(conversationMessagesProvider(widget.conversationId)),
          ),
          data: (list) {
            if (list.isEmpty) {
              return Text('No messages saved in this chat.', style: text.bodyMedium?.copyWith(color: AppColors.gray500));
            }
            return Column(
              children: <Widget>[for (final m in list) _Bubble(message: m)],
            );
          },
        ),
      ],
    );
  }
}

class _Bubble extends StatelessWidget {
  const _Bubble({required this.message});

  final ChatMessage message;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final isCustomer = message.role == ChatRole.customer;
    final label = switch (message.role) {
      ChatRole.assistant => 'AI agent',
      ChatRole.owner => 'You',
      _ => null,
    };

    return Padding(
      padding: const EdgeInsets.only(bottom: AppSpacing.m),
      child: Align(
        alignment: isCustomer ? Alignment.centerRight : Alignment.centerLeft,
        child: ConstrainedBox(
          constraints: BoxConstraints(maxWidth: MediaQuery.sizeOf(context).width * 0.8),
          child: DecoratedBox(
            decoration: BoxDecoration(
              color: isCustomer ? AppColors.black : AppColors.white,
              border: Border.all(color: isCustomer ? AppColors.black : AppColors.gray300),
              borderRadius: BorderRadius.circular(AppRadius.md),
            ),
            child: Padding(
              padding: const EdgeInsets.all(AppSpacing.m),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  if (label != null) Text(label, style: text.labelSmall?.copyWith(fontWeight: FontWeight.w600)),
                  SelectableText(
                    message.text,
                    style: text.bodyMedium?.copyWith(color: isCustomer ? AppColors.white : AppColors.black),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
