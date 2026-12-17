import 'package:build_ai/core/router/app_router.dart';
import 'package:build_ai/core/theme/app_theme.dart';
import 'package:build_ai/core/widgets/app_backdrop.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

class BuildAiApp extends ConsumerWidget {
  const BuildAiApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final router = ref.watch(routerProvider);

    return MaterialApp.router(
      title: 'EZ Sales AI',
      debugShowCheckedModeBanner: false,
      theme: AppTheme.light(),
      routerConfig: router,
      builder: (context, child) => AppBackdrop(child: child ?? const SizedBox.shrink()),
    );
  }
}
