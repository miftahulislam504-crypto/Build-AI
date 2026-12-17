import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/core/widgets/status_badge.dart';
import 'package:build_ai/features/channels/application/channel_providers.dart';
import 'package:build_ai/features/channels/domain/channel.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

/// Connect a Facebook Page: log in with Facebook (opened outside the app), then choose the Page.
class ConnectScreen extends ConsumerWidget {
  const ConnectScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final text = Theme.of(context).textTheme;
    final state = ref.watch(connectControllerProvider);
    final controller = ref.read(connectControllerProvider.notifier);

    ref.listen<ConnectState>(connectControllerProvider, (previous, next) {
      final id = next.channelId;
      if (next.step == ConnectStep.done && id != null) {
        context.go('/more/agents/messenger/$id');
      }
    });

    return ScreenScaffold(
      title: 'Connect Messenger',
      subtitle: 'The AI will answer customers who message your Facebook Page',
      onBack: () => context.go('/more/agents'),
      backLabel: 'Agents',
      children: <Widget>[
        if (state.step == ConnectStep.idle || state.step == ConnectStep.starting || state.step == ConnectStep.failed) ...<Widget>[
          Text('What EZ Sales AI can see', style: text.titleSmall),
          const SizedBox(height: AppSpacing.s),
          Text(
            'Only messages sent to the one Page you choose. EZ Sales AI never sees your personal messages, '
            'your friends list or your other Pages. You can pause or disconnect at any time.',
            style: text.bodyMedium,
          ),
          const SizedBox(height: AppSpacing.l),
          if (state.step == ConnectStep.failed && state.error != null) ...<Widget>[
            InlineNotice.error(state.error!),
            const SizedBox(height: AppSpacing.l),
          ],
          AppButton(
            label: state.step == ConnectStep.failed ? 'Try again' : 'Continue with Facebook',
            icon: Icons.open_in_new,
            loading: state.step == ConnectStep.starting,
            onPressed: controller.start,
          ),
          const SizedBox(height: AppSpacing.m),
          Text(
            'Facebook opens in your browser. When you have chosen the Page there, come back to this screen.',
            style: text.bodySmall?.copyWith(color: AppColors.gray500),
          ),
        ],
        if (state.step == ConnectStep.waiting) ...<Widget>[
          Text('Finish the login in Facebook', style: text.titleSmall),
          const SizedBox(height: AppSpacing.s),
          Text(
            'This screen updates by itself when Facebook is done. In Facebook, select the Page you want to connect '
            'and allow access.',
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
              Text('Waiting for Facebook'),
            ],
          ),
          const SizedBox(height: AppSpacing.l),
          AppButton(label: 'Open Facebook again', style: AppButtonStyle.outlined, onPressed: controller.reopen),
          const SizedBox(height: AppSpacing.s),
          AppButton(label: 'I have finished', style: AppButtonStyle.text, onPressed: controller.check),
        ],
        if (state.step == ConnectStep.choosing || state.step == ConnectStep.connecting) ...<Widget>[
          Text('Choose the Page to connect', style: text.titleSmall),
          const SizedBox(height: AppSpacing.s),
          if (state.error != null) ...<Widget>[
            InlineNotice.error(state.error!),
            const SizedBox(height: AppSpacing.m),
          ],
          for (final page in state.pages)
            _PageRow(
              page: page,
              busy: state.step == ConnectStep.connecting,
              onConnect: () => controller.choose(page),
            ),
          if (state.step == ConnectStep.connecting) ...<Widget>[
            const SizedBox(height: AppSpacing.l),
            const Row(
              children: <Widget>[
                SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)),
                SizedBox(width: AppSpacing.m),
                Text('Connecting'),
              ],
            ),
          ],
        ],
      ],
    );
  }
}

class _PageRow extends StatelessWidget {
  const _PageRow({required this.page, required this.busy, required this.onConnect});

  final LoginPage page;
  final bool busy;
  final VoidCallback onConnect;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final usedElsewhere = page.connected == 'other_shop';
    final label = page.connected == 'this_shop' ? 'Reconnect' : 'Connect';

    return Container(
      margin: const EdgeInsets.only(bottom: AppSpacing.s),
      padding: const EdgeInsets.all(AppSpacing.l),
      decoration: BoxDecoration(
        border: Border.all(color: AppColors.gray200),
        borderRadius: BorderRadius.circular(AppRadius.md),
      ),
      child: Row(
        children: <Widget>[
          const Icon(Icons.flag_outlined, size: 22),
          const SizedBox(width: AppSpacing.m),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Text(page.name, style: text.titleMedium),
                if (page.connected == 'this_shop')
                  Text('Already connected to this shop', style: text.bodySmall?.copyWith(color: AppColors.gray500)),
              ],
            ),
          ),
          const SizedBox(width: AppSpacing.m),
          if (usedElsewhere)
            const StatusBadge(label: 'In use by another shop')
          else
            AppButton(label: label, onPressed: busy ? null : onConnect),
        ],
      ),
    );
  }
}
