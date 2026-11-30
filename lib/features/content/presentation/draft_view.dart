import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/app_input.dart';
import 'package:build_ai/features/content/domain/content.dart';
import 'package:build_ai/features/content/domain/hook_validator.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

/// A finished draft: one card per language, each with its parts and copy buttons.
class DraftView extends StatelessWidget {
  const DraftView({super.key, required this.draft});

  final ContentDraft draft;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: <Widget>[
        for (final version in draft.versions) ...<Widget>[
          VersionCard(
            // A new key when the draft changes, so edits to one draft never leak into another.
            key: ValueKey<String>('${draft.id}-${version.lang}'),
            version: version,
            showLanguage: draft.versions.length > 1,
          ),
          const SizedBox(height: AppSpacing.l),
        ],
      ],
    );
  }
}

/// The hook can be edited here: the counter and the shorter suggestion follow what is typed.
class VersionCard extends StatefulWidget {
  const VersionCard({super.key, required this.version, required this.showLanguage});

  final ContentVersion version;
  final bool showLanguage;

  @override
  State<VersionCard> createState() => _VersionCardState();
}

class _VersionCardState extends State<VersionCard> {
  late final TextEditingController _hook = TextEditingController(text: widget.version.hook ?? '');

  @override
  void dispose() {
    _hook.dispose();
    super.dispose();
  }

  Future<void> _copy(String text, String what) async {
    await Clipboard.setData(ClipboardData(text: text));
    if (!mounted) return;
    ScaffoldMessenger.of(context)
      ..clearSnackBars()
      ..showSnackBar(SnackBar(content: Text('$what copied'), duration: const Duration(seconds: 2)));
  }

  String _postText(String lead) {
    final v = widget.version;
    return <String>[lead, v.body, v.cta].where((p) => p.trim().isNotEmpty).join('\n\n');
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final v = widget.version;
    final isShort = v.hook != null;

    return Container(
      padding: const EdgeInsets.all(AppSpacing.l),
      decoration: BoxDecoration(
        border: Border.all(color: AppColors.gray300),
        borderRadius: BorderRadius.circular(AppRadius.md),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          if (widget.showLanguage) ...<Widget>[
            Text(v.languageLabel, style: text.titleMedium),
            const SizedBox(height: AppSpacing.m),
          ],
          if (isShort) ...<Widget>[
            Text('Hook', style: text.titleSmall),
            const SizedBox(height: AppSpacing.xs),
            ValueListenableBuilder<TextEditingValue>(
              valueListenable: _hook,
              builder: (context, value, _) => _HookEditor(controller: _hook, check: checkHook(value.text), onUseSuggestion: (s) => setState(() => _hook.text = s)),
            ),
            const SizedBox(height: AppSpacing.l),
          ] else ...<Widget>[
            Text('Headline', style: text.titleSmall),
            const SizedBox(height: AppSpacing.xs),
            SelectableText(v.headline ?? '', style: text.titleMedium),
            const SizedBox(height: AppSpacing.l),
          ],
          Text('Post', style: text.titleSmall),
          const SizedBox(height: AppSpacing.xs),
          SelectableText(v.body, style: text.bodyLarge),
          const SizedBox(height: AppSpacing.m),
          SelectableText(v.cta, style: text.bodyLarge?.copyWith(fontWeight: FontWeight.w600)),
          const SizedBox(height: AppSpacing.m),
          AppButton(
            label: 'Copy post',
            icon: Icons.copy_outlined,
            style: AppButtonStyle.outlined,
            onPressed: () => _copy(_postText(isShort ? _hook.text.trim() : (v.headline ?? '')), 'Post'),
          ),
          const SizedBox(height: AppSpacing.l),
          const Divider(),
          const SizedBox(height: AppSpacing.m),
          Text('Pinned comment', style: text.titleSmall),
          const SizedBox(height: AppSpacing.xs),
          Text('Pin this under the post. It has three parts.', style: text.bodySmall?.copyWith(color: AppColors.gray500)),
          const SizedBox(height: AppSpacing.s),
          _PinnedPart(label: 'Answer', value: v.pinned.opener),
          _PinnedPart(label: 'How to order', value: v.pinned.howToOrder),
          _PinnedPart(label: 'Question', value: v.pinned.question),
          const SizedBox(height: AppSpacing.s),
          AppButton(
            label: 'Copy pinned comment',
            icon: Icons.copy_outlined,
            style: AppButtonStyle.outlined,
            onPressed: () => _copy(v.pinned.text, 'Pinned comment'),
          ),
        ],
      ),
    );
  }
}

class _PinnedPart extends StatelessWidget {
  const _PinnedPart({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    return Padding(
      padding: const EdgeInsets.only(bottom: AppSpacing.s),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Text(label, style: text.labelSmall?.copyWith(color: AppColors.gray500)),
          SelectableText(value, style: text.bodyMedium),
        ],
      ),
    );
  }
}

/// The hook field with its counter. Over the limit is a note, not an error: no red, no block.
class _HookEditor extends StatelessWidget {
  const _HookEditor({required this.controller, required this.check, required this.onUseSuggestion});

  final TextEditingController controller;
  final HookCheck check;
  final ValueChanged<String> onUseSuggestion;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final suggestion = check.suggestion;
    final counter = check.over
        ? '${check.length} of ${check.limit} characters. ${-check.remaining} over the Reels hook length.'
        : '${check.length} of ${check.limit} characters';

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        TextField(
          controller: controller,
          minLines: 2,
          maxLines: 5,
          decoration: appInputDecoration(label: 'Hook'),
        ),
        const SizedBox(height: AppSpacing.xs),
        Text(counter, style: text.bodySmall?.copyWith(color: check.over ? AppColors.black : AppColors.gray500, fontWeight: check.over ? FontWeight.w600 : FontWeight.w400)),
        if (suggestion != null && suggestion.isNotEmpty) ...<Widget>[
          const SizedBox(height: AppSpacing.s),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(AppSpacing.m),
            decoration: BoxDecoration(
              border: Border.all(color: AppColors.gray300),
              borderRadius: BorderRadius.circular(AppRadius.md),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Text('A shorter hook (${hookLength(suggestion)} characters)', style: text.labelMedium),
                const SizedBox(height: AppSpacing.xs),
                SelectableText(suggestion, style: text.bodyMedium),
                const SizedBox(height: AppSpacing.s),
                AppButton(label: 'Use this', style: AppButtonStyle.text, onPressed: () => onUseSuggestion(suggestion)),
              ],
            ),
          ),
        ],
      ],
    );
  }
}
