import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/features/channels/application/channel_providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

/// Connect a WhatsApp Business number with Meta's Embedded Signup. The signup runs in the browser (a page
/// of the EZ Sales AI website); this screen waits until the server has saved the number.
class WhatsAppConnectScreen extends ConsumerWidget {
  const WhatsAppConnectScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final text = Theme.of(context).textTheme;
    final state = ref.watch(whatsAppConnectControllerProvider);
    final controller = ref.read(whatsAppConnectControllerProvider.notifier);

    ref.listen<WhatsAppConnectState>(whatsAppConnectControllerProvider, (previous, next) {
      final id = next.channelId;
      if (next.step == WhatsAppConnectStep.done && id != null) {
        context.go('/more/agents/whatsapp/$id');
      }
    });

    final idle = state.step == WhatsAppConnectStep.idle ||
        state.step == WhatsAppConnectStep.starting ||
        state.step == WhatsAppConnectStep.failed;

    return ScreenScaffold(
      title: 'Connect WhatsApp',
      subtitle: 'The AI will answer customers who message your WhatsApp Business number',
      onBack: () => context.go('/more/agents'),
      backLabel: 'Agents',
      children: <Widget>[
        if (idle) ...<Widget>[
          Text('What EZ Sales AI can see', style: text.titleSmall),
          const SizedBox(height: AppSpacing.s),
          Text(
            'Only the messages of the one number you choose. You sign in with Facebook, pick your WhatsApp Business '
            'account and number, and allow EZ Sales AI to answer. You can pause or disconnect at any time.',
            style: text.bodyMedium,
          ),
          const SizedBox(height: AppSpacing.l),
          Text('Which chats the AI answers', style: text.titleSmall),
          const SizedBox(height: AppSpacing.s),
          Text(
            'By default only chats that start from your Click-to-WhatsApp ads or a Page button. Meta does not '
            'charge for replies in those chats. You can also let the AI answer direct messages; the AI then stops '
            'by itself before Meta\'s free monthly allowance runs out.',
            style: text.bodyMedium,
          ),
          const SizedBox(height: AppSpacing.l),
          if (state.step == WhatsAppConnectStep.failed && state.error != null) ...<Widget>[
            InlineNotice.error(state.error!),
            const SizedBox(height: AppSpacing.l),
          ],
          AppButton(
            label: state.step == WhatsAppConnectStep.failed ? 'Try again' : 'Continue with WhatsApp',
            icon: Icons.open_in_new,
            loading: state.step == WhatsAppConnectStep.starting,
            onPressed: controller.start,
          ),
          const SizedBox(height: AppSpacing.m),
          Text(
            'The sign in opens in your browser. When you have finished there, come back to this screen.',
            style: text.bodySmall?.copyWith(color: AppColors.gray500),
          ),
          const SizedBox(height: AppSpacing.l),
          Text(
            'Meta bills its own message charges directly to you. EZ Sales AI only provides the AI reply service '
            'of your plan.',
            style: text.bodySmall?.copyWith(color: AppColors.gray500),
          ),
        ],
        if (state.step == WhatsAppConnectStep.waiting) ...<Widget>[
          Text('Finish the connection in your browser', style: text.titleSmall),
          const SizedBox(height: AppSpacing.s),
          Text(
            'This screen updates by itself when WhatsApp is done. In the browser, sign in, choose your WhatsApp '
            'Business account and number, and allow access.',
            style: text.bodyMedium,
          ),
          const SizedBox(height: AppSpacing.l),
          if (state.error != null) ...<Widget>[
            InlineNotice.error(state.error!),
            const SizedBox(height: AppSpacing.l),
          ],
          const Row(
            children: <Widget>[
              SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)),
              SizedBox(width: AppSpacing.m),
              Text('Waiting for WhatsApp'),
            ],
          ),
          const SizedBox(height: AppSpacing.l),
          AppButton(label: 'Open the browser again', style: AppButtonStyle.outlined, onPressed: controller.reopen),
          const SizedBox(height: AppSpacing.s),
          AppButton(label: 'I have finished', style: AppButtonStyle.text, onPressed: controller.check),
        ],
      ],
    );
  }
}
