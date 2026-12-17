import 'package:build_ai/core/theme/app_theme.dart';
import 'package:build_ai/core/theme/tokens.dart';
import 'package:flutter/material.dart';

/// Shown instead of the app when the build has no Supabase configuration.
class SetupRequiredApp extends StatelessWidget {
  const SetupRequiredApp({super.key, required this.missingKeys});

  final List<String> missingKeys;

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'EZ Sales AI',
      debugShowCheckedModeBanner: false,
      theme: AppTheme.light(),
      home: Builder(
        builder: (context) {
          final text = Theme.of(context).textTheme;
          return Scaffold(
            body: SafeArea(
              child: Center(
                child: SingleChildScrollView(
                  padding: const EdgeInsets.all(AppSpacing.l),
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 520),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: <Widget>[
                        Text('Setup required', style: text.headlineMedium),
                        const SizedBox(height: AppSpacing.s),
                        Text(
                          'This build has no Supabase configuration. '
                          'Add the values below as GitHub secrets (or --dart-define flags) and build again.',
                          style: text.bodyMedium,
                        ),
                        const SizedBox(height: AppSpacing.l),
                        Container(
                          width: double.infinity,
                          padding: const EdgeInsets.all(AppSpacing.l),
                          decoration: BoxDecoration(
                            border: Border.all(color: AppColors.gray300),
                            borderRadius: BorderRadius.circular(AppRadius.md),
                          ),
                          child: SelectableText(
                            missingKeys.join('\n'),
                            style: text.bodyMedium?.copyWith(fontWeight: FontWeight.w600),
                          ),
                        ),
                        const SizedBox(height: AppSpacing.l),
                        Text('See README, section 2.', style: text.bodySmall),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          );
        },
      ),
    );
  }
}
