import 'dart:async';

import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/app_input.dart';
import 'package:build_ai/core/widgets/choice_group.dart';
import 'package:build_ai/core/widgets/confirm_dialog.dart';
import 'package:build_ai/core/widgets/form_label.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/features/inventory/application/inventory_providers.dart';
import 'package:build_ai/features/shop/application/shop_providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

/// Add a knowledge entry, or edit one when [entryId] is given.
class KnowledgeFormScreen extends ConsumerStatefulWidget {
  const KnowledgeFormScreen({super.key, this.entryId});

  final String? entryId;

  @override
  ConsumerState<KnowledgeFormScreen> createState() => _KnowledgeFormScreenState();
}

class _KnowledgeFormScreenState extends ConsumerState<KnowledgeFormScreen> {
  final _formKey = GlobalKey<FormState>();
  final _question = TextEditingController();
  final _answer = TextEditingController();
  bool _approved = true;
  bool _loading = false;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    if (widget.entryId != null) {
      _loading = true;
      _load();
    }
  }

  @override
  void dispose() {
    _question.dispose();
    _answer.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final entry = await ref.read(knowledgeRepositoryProvider).get(widget.entryId!);
      if (!mounted) return;
      if (entry == null) {
        setState(() {
          _loading = false;
          _error = 'This entry no longer exists.';
        });
        return;
      }
      setState(() {
        _question.text = entry.question;
        _answer.text = entry.answer;
        _approved = entry.approved;
        _loading = false;
      });
    } catch (_) {
      if (mounted) {
        setState(() {
          _loading = false;
          _error = 'Could not load this entry.';
        });
      }
    }
  }

  Future<void> _save() async {
    if (_busy) return;
    if (!(_formKey.currentState?.validate() ?? false)) return;
    final shop = ref.read(currentShopProvider).valueOrNull;
    if (shop == null) return;

    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final repo = ref.read(knowledgeRepositoryProvider);
      if (widget.entryId == null) {
        await repo.create(
          shop.id,
          question: _question.text,
          answer: _answer.text,
          approved: _approved,
        );
      } else {
        await repo.update(
          widget.entryId!,
          question: _question.text,
          answer: _answer.text,
          approved: _approved,
        );
      }
      unawaited(ref.read(itemRepositoryProvider).requestEmbeddings());
      ref.invalidate(knowledgeListProvider);
      if (mounted) context.go('/inventory');
    } catch (_) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = 'Could not save. Check your connection and try again.';
        });
      }
    }
  }

  Future<void> _delete() async {
    if (widget.entryId == null || _busy) return;
    final confirmed = await confirmDialog(
      context,
      title: 'Delete this entry?',
      message: 'Your AI agent will no longer use it.',
      confirmLabel: 'Delete',
    );
    if (!confirmed || !mounted) return;
    setState(() => _busy = true);
    try {
      await ref.read(knowledgeRepositoryProvider).delete(widget.entryId!);
      ref.invalidate(knowledgeListProvider);
      if (mounted) context.go('/inventory');
    } catch (_) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = 'Could not delete. Try again.';
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final isEdit = widget.entryId != null;

    if (_loading) {
      return ScreenScaffold(
        title: 'Edit entry',
        onBack: () => context.go('/inventory'),
        backLabel: 'Inventory',
        children: const <Widget>[Center(child: CircularProgressIndicator())],
      );
    }

    return ScreenScaffold(
      title: isEdit ? 'Edit entry' : 'Add entry',
      card: true,
      onBack: () => context.go('/inventory'),
      backLabel: 'Inventory',
      children: <Widget>[
        Form(
          key: _formKey,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: <Widget>[
              TextFormField(
                controller: _question,
                enabled: !_busy,
                minLines: 2,
                maxLines: 5,
                maxLength: 500,
                keyboardType: TextInputType.multiline,
                validator: (v) => (v == null || v.trim().isEmpty) ? 'Enter the question.' : null,
                decoration: appInputDecoration(
                  label: 'Question',
                  hint: 'For example: How long does delivery take?',
                ),
              ),
              const SizedBox(height: AppSpacing.m),
              TextFormField(
                controller: _answer,
                enabled: !_busy,
                minLines: 4,
                maxLines: 10,
                maxLength: 4000,
                keyboardType: TextInputType.multiline,
                validator: (v) => (v == null || v.trim().isEmpty) ? 'Enter the answer.' : null,
                decoration: appInputDecoration(label: 'Answer'),
              ),
              const FormLabel('Use this entry', help: 'Choose "Do not use" to keep it without the AI using it.'),
              ChoiceGroup<bool>(
                options: const <bool>[true, false],
                selected: _approved,
                onChanged: (v) => setState(() => _approved = v),
                labelOf: (v) => v ? 'Use' : 'Do not use',
              ),
              if (_error != null) ...<Widget>[
                const SizedBox(height: AppSpacing.l),
                InlineNotice.error(_error!),
              ],
              const SizedBox(height: AppSpacing.xl),
              AppButton(
                label: isEdit ? 'Save changes' : 'Add entry',
                loading: _busy,
                onPressed: _busy ? null : _save,
                expand: true,
              ),
              if (isEdit) ...<Widget>[
                const SizedBox(height: AppSpacing.s),
                AppButton(
                  label: 'Delete entry',
                  icon: Icons.delete_outline,
                  style: AppButtonStyle.text,
                  onPressed: _busy ? null : _delete,
                ),
              ],
            ],
          ),
        ),
      ],
    );
  }
}
