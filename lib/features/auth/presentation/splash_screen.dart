import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/features/shop/application/shop_providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

class SplashScreen extends ConsumerWidget {
  const SplashScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final text = Theme.of(context).textTheme;
    final shop = ref.watch(currentShopProvider);
    final failed = shop.hasError && !shop.isLoading;

    return Scaffold(
      body: Center(
        child: Padding(
          padding: const EdgeInsets.all(AppSpacing.l),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 360),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: <Widget>[
                Text('EZ Sales AI', style: text.headlineMedium),
                const SizedBox(height: AppSpacing.l),
                if (failed) ...<Widget>[
                  const InlineNotice.error('Could not load your shop. Check your connection.'),
                  const SizedBox(height: AppSpacing.l),
                  AppButton(
                    label: 'Try again',
                    style: AppButtonStyle.outlined,
                    onPressed: () => ref.invalidate(currentShopProvider),
                  ),
                ] else
                  const SizedBox(
                    width: 22,
                    height: 22,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
