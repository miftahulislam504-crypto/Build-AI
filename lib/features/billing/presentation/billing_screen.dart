import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/glass_card.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/features/ai/application/ai_providers.dart';
import 'package:build_ai/features/ai/domain/ai_models.dart';
import 'package:build_ai/features/billing/domain/plan_status.dart';
import 'package:build_ai/features/shop/application/shop_providers.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:url_launcher/url_launcher.dart';

/// Where an owner sees the plan and learns how to buy or renew it.
///
/// Buying happens on the billing page (`/billing.html`, next to the web app). The button that opens it
/// exists in the web build only. The Android build has no link and no price (store payment rules, see
/// docs/RELEASE.md), it only says where plans are bought.
class BillingScreen extends ConsumerWidget {
  const BillingScreen({super.key});

  static const List<String> _steps = <String>[
    'Open the billing page and sign in with the same account you use here.',
    'Choose a plan or a pack of extra messages. The price is shown there.',
    'Send the amount by bKash, then type the TrxID from the bKash message and the number you sent from.',
    'Your payment is checked. When it is approved your plan starts and you get an email.',
  ];

  static String _usageLine(AiUsage? usage) {
    if (usage == null) return 'AI replies today: not available';
    final limit = usage.planLimit;
    if (limit == null) return 'AI replies today: no plan yet';
    final extra = usage.creditReplies > 0 ? ', plus ${usage.creditReplies} from extra messages' : '';
    return 'AI replies today: ${usage.planReplies} of $limit$extra';
  }

  Future<void> _openBilling(BuildContext context) async {
    var opened = false;
    try {
      opened = await launchUrl(
        Uri.parse('${Uri.base.origin}/billing.html'),
        webOnlyWindowName: '_self',
      );
    } catch (_) {
      opened = false;
    }
    if (!opened && context.mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Could not open the billing page. Try again.')),
      );
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final text = Theme.of(context).textTheme;
    final shop = ref.watch(currentShopProvider).valueOrNull;
    final usage = ref.watch(aiUsageProvider).valueOrNull;
    final status = PlanStatus.of(shop, DateTime.now());

    return ScreenScaffold(
      title: 'Plan and billing',
      subtitle: 'Your plan, and how to buy or renew it',
      onBack: () => context.go('/more'),
      backLabel: 'More',
      children: <Widget>[
        _PlanCard(status: status, usageLine: _usageLine(usage)),
        const SizedBox(height: AppSpacing.xl),
        Text('How to buy or renew', style: text.titleSmall),
        const SizedBox(height: AppSpacing.s),
        GlassCard(
          strong: true,
          padding: const EdgeInsets.symmetric(horizontal: AppSpacing.l, vertical: AppSpacing.s),
          child: Column(
            children: <Widget>[
              for (var i = 0; i < _steps.length; i++) _Step(number: i + 1, text: _steps[i]),
            ],
          ),
        ),
        const SizedBox(height: AppSpacing.m),
        Text(
          'A plan lasts 30 days. Buying the same plan again adds 30 days.',
          style: text.bodySmall,
        ),
        const SizedBox(height: AppSpacing.xl),
        if (kIsWeb)
          AppButton(
            label: status.state == PlanState.none ? 'Choose a plan' : 'Buy or renew a plan',
            icon: Icons.open_in_new,
            expand: true,
            onPressed: () => _openBilling(context),
          )
        else
          const InlineNotice.info(
            'Plans and extra messages are bought on the Build AI website. '
            'Sign in there with the same account as this app.',
          ),
      ],
    );
  }
}

class _PlanCard extends StatelessWidget {
  const _PlanCard({required this.status, required this.usageLine});

  final PlanStatus status;
  final String usageLine;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final soft = AppColors.white.withValues(alpha: 0.82);

    return GlassCard(
      radius: AppRadius.xl,
      padding: const EdgeInsets.all(AppSpacing.xl),
      gradient: const LinearGradient(
        begin: Alignment.topLeft,
        end: Alignment.bottomRight,
        colors: <Color>[AppColors.navy, AppColors.blue],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Text('Current plan', style: text.labelMedium?.copyWith(color: soft)),
          const SizedBox(height: AppSpacing.xs),
          Text(
            status.planName ?? 'No plan yet',
            style: text.headlineMedium?.copyWith(color: AppColors.white, fontWeight: FontWeight.w700),
          ),
          const SizedBox(height: AppSpacing.xs),
          Text(status.summary, style: text.bodyMedium?.copyWith(color: soft)),
          const SizedBox(height: AppSpacing.l),
          Container(height: 1, color: AppColors.white.withValues(alpha: 0.25)),
          const SizedBox(height: AppSpacing.l),
          Text(usageLine, style: text.bodyMedium?.copyWith(color: AppColors.white)),
        ],
      ),
    );
  }
}

class _Step extends StatelessWidget {
  const _Step({required this.number, required this.text});

  final int number;
  final String text;

  @override
  Widget build(BuildContext context) {
    final body = Theme.of(context).textTheme.bodyMedium;

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: AppSpacing.m),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Container(
            width: 28,
            height: 28,
            alignment: Alignment.center,
            decoration: const BoxDecoration(
              shape: BoxShape.circle,
              gradient: LinearGradient(
                begin: Alignment.topLeft,
                end: Alignment.bottomRight,
                colors: <Color>[AppColors.navy, AppColors.blue],
              ),
            ),
            child: Text(
              '$number',
              style: Theme.of(context).textTheme.labelMedium?.copyWith(color: AppColors.white),
            ),
          ),
          const SizedBox(width: AppSpacing.m),
          Expanded(
            child: Padding(
              padding: const EdgeInsets.only(top: 4),
              child: Text(text, style: body),
            ),
          ),
        ],
      ),
    );
  }
}
