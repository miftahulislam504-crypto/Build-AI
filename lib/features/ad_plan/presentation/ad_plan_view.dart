import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/core/widgets/key_value_row.dart';
import 'package:build_ai/core/widgets/status_badge.dart';
import 'package:build_ai/features/ad_plan/domain/ad_plan.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

Future<void> _copy(BuildContext context, String text, String what) async {
  await Clipboard.setData(ClipboardData(text: text));
  if (!context.mounted) return;
  ScaffoldMessenger.of(context)
    ..clearSnackBars()
    ..showSnackBar(SnackBar(content: Text('$what copied'), duration: const Duration(seconds: 2)));
}

/// A finished plan: what it does, the budget in exact taka, what to expect, the agent check, the checklist,
/// two ad copies, targeting, and what to know about Advantage+, the Pixel and Reels.
class AdPlanView extends StatelessWidget {
  const AdPlanView({super.key, required this.plan});

  final AdPlan plan;

  @override
  Widget build(BuildContext context) {
    final result = plan.result;
    if (result == null) return const SizedBox.shrink();
    final text = Theme.of(context).textTheme;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: <Widget>[
        Text(result.summary, style: text.bodyLarge),
        if (result.seasons.isNotEmpty) ...<Widget>[
          const SizedBox(height: AppSpacing.m),
          InlineNotice.info('Coming up: ${result.seasons.map((s) => s.label).join('; ')}.'),
        ],
        const _Heading('Budget'),
        KeyValueRow(label: 'Per day', value: taka(result.daily)),
        KeyValueRow(label: 'Total', value: taka(result.total)),
        KeyValueRow(label: 'Runs for', value: '${result.days} days'),
        const SizedBox(height: AppSpacing.s),
        Text('How to split it', style: text.titleSmall),
        const SizedBox(height: AppSpacing.xs),
        for (final part in result.split) _SplitRow(part: part),
        _Expect(result: result),
        if (result.agent != null) _AgentCard(agent: result.agent!),
        _Steps(heading: 'Day 1: set up', steps: result.day1),
        _Steps(heading: 'Days 2 to 7: learn', steps: result.days2To7),
        _Steps(heading: 'Day 7 onward: read and scale', steps: result.day7Plus),
        const _Heading('Ad copies'),
        Text('Ready to paste into Ads Manager. Check them before you publish.', style: text.bodySmall?.copyWith(color: AppColors.gray500)),
        const SizedBox(height: AppSpacing.s),
        for (var i = 0; i < result.copies.length; i++) ...<Widget>[
          _CopyCard(index: i + 1, copy: result.copies[i]),
          const SizedBox(height: AppSpacing.m),
        ],
        const _Heading('Targeting'),
        KeyValueRow(label: 'Where', value: result.targeting.location),
        KeyValueRow(label: 'Who', value: result.targeting.audience),
        if (result.targeting.interests.isNotEmpty) KeyValueRow(label: 'Interests', value: result.targeting.interests.join(', ')),
        if (result.targeting.notes.isNotEmpty) ...<Widget>[
          const SizedBox(height: AppSpacing.xs),
          Text(result.targeting.notes, style: text.bodyMedium),
        ],
        const _Heading('Advantage+, Pixel and Reels'),
        _Guidance(title: 'Advantage+', body: result.advantagePlus),
        _Guidance(title: 'Meta Pixel', body: result.pixel),
        _Guidance(title: 'Reels', body: result.reels),
        if (result.watchOut.isNotEmpty) ...<Widget>[
          const _Heading('Watch out'),
          for (final warning in result.watchOut)
            Padding(
              padding: const EdgeInsets.only(bottom: AppSpacing.xs),
              child: Text('\u2022 $warning', style: text.bodyMedium),
            ),
        ],
        const SizedBox(height: AppSpacing.l),
        AppButton(
          label: 'Copy the whole plan',
          icon: Icons.copy_outlined,
          style: AppButtonStyle.outlined,
          expand: true,
          onPressed: () => _copy(context, result.asText(plan.title), 'Plan'),
        ),
        const SizedBox(height: AppSpacing.s),
        Text(
          'Written with Ads Manager notes version ${result.packVersion}, dated ${result.packAsOf}. Ads Manager changes often: if a screen looks different, follow Ads Manager.',
          style: text.bodySmall?.copyWith(color: AppColors.gray500),
        ),
      ],
    );
  }
}

class _Heading extends StatelessWidget {
  const _Heading(this.title);

  final String title;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(top: AppSpacing.xl, bottom: AppSpacing.s),
      child: Text(title, style: Theme.of(context).textTheme.titleMedium),
    );
  }
}

class _SplitRow extends StatelessWidget {
  const _SplitRow({required this.part});

  final AdSplit part;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: AppSpacing.xs),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Row(
            children: <Widget>[
              Expanded(child: Text(part.label, style: text.bodyMedium)),
              const SizedBox(width: AppSpacing.m),
              Text('${taka(part.amountTotal)}  (${part.percent}%)', style: text.titleSmall),
            ],
          ),
          Text(
            'About ${taka(part.amountPerDay)} a day${part.note.isEmpty ? '' : '. ${part.note}'}',
            style: text.bodySmall?.copyWith(color: AppColors.gray500),
          ),
        ],
      ),
    );
  }
}

/// What the money can be expected to bring, with the benchmark ranges it comes from (estimates, never promises).
class _Expect extends StatelessWidget {
  const _Expect({required this.result});

  final AdPlanResult result;

  @override
  Widget build(BuildContext context) {
    if (result.benchmarks.isEmpty && result.expectation == null) return const SizedBox.shrink();
    final text = Theme.of(context).textTheme;
    final expectation = result.expectation;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: <Widget>[
        const _Heading('What to expect'),
        if (expectation != null) ...<Widget>[
          Text('${expectation.label} over the whole run.', style: text.bodyLarge),
          const SizedBox(height: AppSpacing.xs),
          Text(
            'An estimate worked out from the ranges below. It is not a promise: real results depend on your product, price and ads.',
            style: text.bodySmall?.copyWith(color: AppColors.gray500),
          ),
          const SizedBox(height: AppSpacing.m),
        ],
        for (final b in result.benchmarks) ...<Widget>[
          KeyValueRow(label: b.label, value: b.range),
          Padding(
            padding: const EdgeInsets.only(bottom: AppSpacing.s),
            child: Text(b.basisLabel, style: text.bodySmall?.copyWith(color: AppColors.gray500)),
          ),
        ],
        if (result.benchmarks.isNotEmpty)
          Text(
            'Compare these with the numbers in your own Ads Manager after the first week.',
            style: text.bodySmall?.copyWith(color: AppColors.gray500),
          ),
      ],
    );
  }
}

/// For chat goals: does the shop's AI agent fit the ads? Worked out by the server from the real state of the channel.
class _AgentCard extends StatelessWidget {
  const _AgentCard({required this.agent});

  final AdAgentCheck agent;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final place = agent.channel == 'whatsapp' ? 'WhatsApp' : 'Messenger';
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: <Widget>[
        const _Heading('Your AI agent'),
        Row(
          children: <Widget>[
            Expanded(child: Text('$place agent and these ads', style: text.titleSmall)),
            StatusBadge(label: agent.needsAction ? 'Needs your action' : 'Ready', filled: agent.needsAction),
          ],
        ),
        const SizedBox(height: AppSpacing.s),
        for (final note in agent.notes) ...<Widget>[
          Text(note, style: text.bodyMedium),
          const SizedBox(height: AppSpacing.s),
        ],
      ],
    );
  }
}

class _Steps extends StatelessWidget {
  const _Steps({required this.heading, required this.steps});

  final String heading;
  final List<AdStep> steps;

  @override
  Widget build(BuildContext context) {
    if (steps.isEmpty) return const SizedBox.shrink();
    final text = Theme.of(context).textTheme;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: <Widget>[
        _Heading(heading),
        for (var i = 0; i < steps.length; i++)
          Padding(
            padding: const EdgeInsets.only(bottom: AppSpacing.m),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                SizedBox(width: 24, child: Text('${i + 1}.', style: text.titleSmall)),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: <Widget>[
                      Text(steps[i].title, style: text.titleSmall),
                      const SizedBox(height: 2),
                      Text(steps[i].detail, style: text.bodyMedium),
                    ],
                  ),
                ),
              ],
            ),
          ),
      ],
    );
  }
}

class _CopyCard extends StatelessWidget {
  const _CopyCard({required this.index, required this.copy});

  final int index;
  final AdCopyText copy;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    return Container(
      padding: const EdgeInsets.all(AppSpacing.l),
      decoration: BoxDecoration(
        border: Border.all(color: AppColors.gray300),
        borderRadius: BorderRadius.circular(AppRadius.md),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Text('Ad copy $index, ${copy.angle}', style: text.labelMedium?.copyWith(color: AppColors.gray500)),
          const SizedBox(height: AppSpacing.s),
          SelectableText(copy.headline, style: text.titleSmall),
          const SizedBox(height: AppSpacing.s),
          SelectableText(copy.primaryText, style: text.bodyMedium),
          const SizedBox(height: AppSpacing.s),
          SelectableText(copy.cta, style: text.bodyMedium),
          const SizedBox(height: AppSpacing.m),
          AppButton(
            label: 'Copy',
            icon: Icons.copy_outlined,
            style: AppButtonStyle.text,
            onPressed: () => _copy(context, copy.text, 'Ad copy $index'),
          ),
        ],
      ),
    );
  }
}

class _Guidance extends StatelessWidget {
  const _Guidance({required this.title, required this.body});

  final String title;
  final String body;

  @override
  Widget build(BuildContext context) {
    if (body.trim().isEmpty) return const SizedBox.shrink();
    final text = Theme.of(context).textTheme;
    return Padding(
      padding: const EdgeInsets.only(bottom: AppSpacing.m),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Text(title, style: text.titleSmall),
          const SizedBox(height: 2),
          Text(body, style: text.bodyMedium),
        ],
      ),
    );
  }
}
