import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/empty_state.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/core/widgets/status_badge.dart';
import 'package:build_ai/features/channels/application/channel_providers.dart';
import 'package:build_ai/features/channels/domain/channel.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

/// More, Agents: the channels the AI answers on.
class AgentsScreen extends ConsumerWidget {
  const AgentsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final text = Theme.of(context).textTheme;
    final channels = ref.watch(channelsProvider);

    return ScreenScaffold(
      title: 'Agents',
      subtitle: 'Connect your sales channels and control when the AI replies',
      children: <Widget>[
        Text('Messenger', style: text.titleSmall),
        const SizedBox(height: AppSpacing.s),
        channels.when(
          loading: () => const Padding(
            padding: EdgeInsets.all(AppSpacing.xl),
            child: Center(child: CircularProgressIndicator()),
          ),
          error: (error, stack) => EmptyState(
            icon: Icons.error_outline,
            title: 'Could not load your channels',
            message: 'Check your connection and try again.',
            actionLabel: 'Try again',
            onAction: () => ref.invalidate(channelsProvider),
          ),
          data: (list) {
            final messenger = list.where((c) => c.type == 'messenger').toList();
            if (messenger.isEmpty) {
              return EmptyState(
                icon: Icons.chat_bubble_outline,
                title: 'Messenger is not connected',
                message: 'Connect your Facebook Page so the AI can answer customers who message it. '
                    'You choose the Page, and you can disconnect at any time.',
                actionLabel: 'Connect Messenger',
                onAction: () => context.go('/more/agents/connect'),
              );
            }
            return Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                for (final channel in messenger) _ChannelTile(channel: channel),
                const SizedBox(height: AppSpacing.l),
                AppButton(
                  label: 'Connect another Page',
                  style: AppButtonStyle.outlined,
                  onPressed: () => context.go('/more/agents/connect'),
                ),
              ],
            );
          },
        ),
        const SizedBox(height: AppSpacing.xxl),
        Text('WhatsApp', style: text.titleSmall),
        const SizedBox(height: AppSpacing.s),
        channels.when(
          loading: () => const SizedBox.shrink(),
          error: (error, stack) => const SizedBox.shrink(),
          data: (list) {
            final whatsApp = list.where((c) => c.type == 'whatsapp').toList();
            if (whatsApp.isEmpty) {
              return EmptyState(
                icon: Icons.chat_outlined,
                title: 'WhatsApp is not connected',
                message: 'Connect your WhatsApp Business number so the AI can answer your Click-to-WhatsApp ad chats. '
                    'You choose the number, and you can disconnect at any time.',
                actionLabel: 'Connect WhatsApp',
                onAction: () => context.go('/more/agents/connect-whatsapp'),
              );
            }
            return Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                for (final channel in whatsApp) _ChannelTile(channel: channel),
                const SizedBox(height: AppSpacing.l),
                AppButton(
                  label: 'Connect another number',
                  style: AppButtonStyle.outlined,
                  onPressed: () => context.go('/more/agents/connect-whatsapp'),
                ),
              ],
            );
          },
        ),
      ],
    );
  }
}

class _ChannelTile extends StatelessWidget {
  const _ChannelTile({required this.channel});

  final Channel channel;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final now = DateTime.now();
    final live = channel.liveAt(now);

    return Padding(
      padding: const EdgeInsets.only(bottom: AppSpacing.s),
      child: InkWell(
        borderRadius: BorderRadius.circular(AppRadius.md),
        onTap: () => context.go(channel.path),
        child: Container(
          padding: const EdgeInsets.all(AppSpacing.l),
          decoration: BoxDecoration(
            border: Border.all(color: AppColors.gray200),
            borderRadius: BorderRadius.circular(AppRadius.md),
          ),
          child: Row(
            children: <Widget>[
              Icon(channel.isWhatsApp ? Icons.chat_outlined : Icons.chat_bubble_outline, size: 24),
              const SizedBox(width: AppSpacing.l),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: <Widget>[
                    Text(channel.name, style: text.titleMedium),
                    if (channel.isWhatsApp && channel.displayPhone != null) Text(channel.displayPhone!, style: text.bodySmall?.copyWith(color: AppColors.gray500)),
                    const SizedBox(height: AppSpacing.xs),
                    Align(
                      alignment: Alignment.centerLeft,
                      child: StatusBadge(label: channel.statusLabelAt(now), filled: live == ChannelLive.active),
                    ),
                  ],
                ),
              ),
              const Icon(Icons.chevron_right),
            ],
          ),
        ),
      ),
    );
  }
}
