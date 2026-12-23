import 'dart:convert';

import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/utils/number_parse.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/app_input.dart';
import 'package:build_ai/core/widgets/choice_group.dart';
import 'package:build_ai/core/widgets/empty_state.dart';
import 'package:build_ai/core/widgets/form_label.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/features/content/application/content_providers.dart';
import 'package:build_ai/features/content/domain/content.dart';
import 'package:build_ai/features/content/presentation/draft_view.dart';
import 'package:build_ai/features/inventory/domain/item.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

const int _maxPhotoBytes = 3 * 1024 * 1024;

String? _mimeFor(String extension) {
  switch (extension.toLowerCase()) {
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'webp':
      return 'image/webp';
    case 'heic':
      return 'image/heic';
  }
  return null;
}

/// Write a post, a Reels hook and a pinned comment for a product.
class ContentScreen extends ConsumerStatefulWidget {
  const ContentScreen({super.key});

  @override
  ConsumerState<ContentScreen> createState() => _ContentScreenState();
}

class _ContentScreenState extends ConsumerState<ContentScreen> {
  final _name = TextEditingController();
  final _features = TextEditingController();
  final _price = TextEditingController();
  final _notes = TextEditingController();

  String _source = ContentSource.manual;
  String _kind = ContentKind.shortPost;
  String _language = ContentLanguage.bn;
  String? _category;

  Item? _item;
  List<int>? _photo;
  String? _photoMime;
  String? _photoName;

  bool _busy = false;
  String? _error;
  ContentDraft? _draft;

  @override
  void dispose() {
    _name.dispose();
    _features.dispose();
    _price.dispose();
    _notes.dispose();
    super.dispose();
  }

  static String _sourceLabel(String source) => switch (source) {
        ContentSource.item => 'From inventory',
        ContentSource.photo => 'From a photo',
        _ => 'Type it in',
      };

  Future<void> _chooseItem() async {
    final picked = await showModalBottomSheet<Item>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => const ItemPickerSheet(),
    );
    if (picked != null && mounted) setState(() => _item = picked);
  }

  Future<void> _choosePhoto() async {
    final result = await FilePicker.platform.pickFiles(type: FileType.image, withData: true);
    if (result == null || result.files.isEmpty || !mounted) return;
    final file = result.files.first;
    final bytes = file.bytes;
    final mime = _mimeFor(file.extension ?? '');
    if (bytes == null || mime == null) {
      setState(() => _error = 'Use a JPG, PNG or WebP photo.');
      return;
    }
    if (bytes.length > _maxPhotoBytes) {
      setState(() => _error = 'The photo is too big. Use one under 3 MB.');
      return;
    }
    setState(() {
      _photo = bytes;
      _photoMime = mime;
      _photoName = file.name;
      _error = null;
    });
  }

  /// The product part of the request, or a message about what is missing.
  (Map<String, dynamic>?, String?) _sourceBody() {
    final price = _price.text.trim().isEmpty ? null : parseMoney(_price.text);
    if (_price.text.trim().isNotEmpty && price == null) return (null, 'The price must be a number.');

    switch (_source) {
      case ContentSource.item:
        final item = _item;
        if (item == null) return (null, 'Choose a product from your inventory.');
        return (<String, dynamic>{'type': 'item', 'item_id': item.id}, null);
      case ContentSource.photo:
        final photo = _photo;
        if (photo == null || _photoMime == null) return (null, 'Choose a photo of the product.');
        return (
          <String, dynamic>{
            'type': 'photo',
            'mime': _photoMime,
            'base64': base64Encode(photo),
            'price': price,
            'notes': _notes.text.trim(),
          },
          null,
        );
      default:
        final name = _name.text.trim();
        if (name.isEmpty) return (null, 'Write the product name, or tap one of the examples.');
        return (
          <String, dynamic>{
            'type': 'manual',
            'name': name,
            'features': _features.text.trim(),
            'price': price,
            'notes': _notes.text.trim(),
          },
          null,
        );
    }
  }

  Future<void> _generate() async {
    if (_busy) return;
    final (source, problem) = _sourceBody();
    if (source == null) {
      setState(() => _error = problem);
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final draft = await ref.read(contentRepositoryProvider).generate(kind: _kind, language: _language, source: source);
      if (!mounted) return;
      setState(() => _draft = draft);
      ref.invalidate(contentStatusProvider);
      ref.invalidate(contentHistoryProvider);
    } on ContentException catch (e) {
      if (!mounted) return;
      setState(() => _error = e.message);
      if (e.limitReached) ref.invalidate(contentStatusProvider);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final status = ref.watch(contentStatusProvider).valueOrNull;
    final draft = _draft;

    return ScreenScaffold(
      title: 'Content',
      subtitle: 'Posts, Reels hooks and pinned comments',
      onBack: () => context.go('/more'),
      children: <Widget>[
        Row(
          children: <Widget>[
            Expanded(
              child: Text(
                status == null ? 'Content credits' : 'Content credits left this month: ${status.credits.left} of ${status.credits.limit}',
                style: text.bodyMedium?.copyWith(color: AppColors.gray500),
              ),
            ),
            TextButton(onPressed: () => context.go('/more/content/history'), child: const Text('History')),
          ],
        ),
        if (status != null && status.seasons.isNotEmpty) ...<Widget>[
          const SizedBox(height: AppSpacing.s),
          InlineNotice.info('Coming up: ${status.seasons.map((s) => s.label).join('; ')}. Your posts will use it.'),
        ],
        const FormLabel('Product'),
        ChoiceGroup<String>(
          options: const <String>[ContentSource.manual, ContentSource.item, ContentSource.photo],
          selected: _source,
          labelOf: _sourceLabel,
          onChanged: (value) => setState(() {
            _source = value;
            _error = null;
          }),
        ),
        const SizedBox(height: AppSpacing.m),
        if (_source == ContentSource.item) _itemSection(text),
        if (_source == ContentSource.photo) _photoSection(text),
        if (_source == ContentSource.manual) _manualSection(),
        if (_source != ContentSource.item) ...<Widget>[
          const SizedBox(height: AppSpacing.m),
          TextField(
            controller: _price,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            decoration: appInputDecoration(label: 'Price in taka (optional)', hint: 'Posts only name this price'),
          ),
          const SizedBox(height: AppSpacing.m),
          TextField(
            controller: _notes,
            minLines: 2,
            maxLines: 4,
            maxLength: 600,
            decoration: appInputDecoration(label: 'Notes (optional)', hint: 'Delivery, offers, anything the post may say'),
          ),
        ],
        const FormLabel('What to write'),
        ChoiceGroup<String>(
          options: ContentKind.all,
          selected: _kind,
          labelOf: ContentKind.label,
          onChanged: (value) => setState(() => _kind = value),
        ),
        const FormLabel('Language'),
        ChoiceGroup<String>(
          options: ContentLanguage.all,
          selected: _language,
          labelOf: ContentLanguage.label,
          onChanged: (value) => setState(() => _language = value),
        ),
        const SizedBox(height: AppSpacing.xl),
        AppButton(label: 'Write', icon: Icons.edit_outlined, loading: _busy, expand: true, onPressed: _generate),
        const SizedBox(height: AppSpacing.s),
        Text(
          'Uses 1 content credit. If a draft cannot be made, nothing is used. Posts only use the facts you give; check them before you publish.',
          style: text.bodySmall?.copyWith(color: AppColors.gray500),
        ),
        if (_error != null) ...<Widget>[
          const SizedBox(height: AppSpacing.l),
          InlineNotice.error(_error!),
        ],
        if (draft != null) ...<Widget>[
          const SizedBox(height: AppSpacing.xl),
          if (!draft.saved) ...<Widget>[
            const InlineNotice.info('This draft could not be saved to your history. Copy it now.'),
            const SizedBox(height: AppSpacing.m),
          ],
          Text(draft.title, style: text.titleMedium),
          const SizedBox(height: AppSpacing.m),
          DraftView(draft: draft),
        ],
      ],
    );
  }

  Widget _itemSection(TextTheme text) {
    final item = _item;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        if (item != null) ...<Widget>[
          Text(item.name, style: text.titleSmall),
          const SizedBox(height: AppSpacing.xs),
          Text('The post uses this product\'s name, description, price and sizes.', style: text.bodySmall?.copyWith(color: AppColors.gray500)),
          const SizedBox(height: AppSpacing.s),
        ],
        AppButton(
          label: item == null ? 'Choose a product' : 'Choose another',
          icon: Icons.inventory_2_outlined,
          style: AppButtonStyle.outlined,
          onPressed: _chooseItem,
        ),
      ],
    );
  }

  Widget _photoSection(TextTheme text) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        Text(
          'A clear photo of the product, JPG, PNG or WebP, under 3 MB. The AI reads the product name and what it can see. The photo is not stored.',
          style: text.bodySmall?.copyWith(color: AppColors.gray500),
        ),
        const SizedBox(height: AppSpacing.s),
        if (_photoName != null) ...<Widget>[
          Text(_photoName!, style: text.titleSmall),
          const SizedBox(height: AppSpacing.s),
        ],
        Row(
          children: <Widget>[
            AppButton(
              label: _photo == null ? 'Choose a photo' : 'Choose another',
              icon: Icons.image_outlined,
              style: AppButtonStyle.outlined,
              onPressed: _choosePhoto,
            ),
            if (_photo != null) ...<Widget>[
              const SizedBox(width: AppSpacing.s),
              AppButton(
                label: 'Remove',
                style: AppButtonStyle.text,
                onPressed: () => setState(() {
                  _photo = null;
                  _photoMime = null;
                  _photoName = null;
                }),
              ),
            ],
          ],
        ),
      ],
    );
  }

  Widget _manualSection() {
    final chips = ref.watch(contentChipsProvider).valueOrNull ?? const <ChipCategory>[];
    ChipCategory? current;
    for (final c in chips) {
      if (c.key == _category) current = c;
    }
    final text = Theme.of(context).textTheme;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        if (chips.isNotEmpty) ...<Widget>[
          Text('Examples by category', style: text.labelMedium?.copyWith(color: AppColors.gray500)),
          const SizedBox(height: AppSpacing.s),
          ChoiceGroup<ChipCategory>(
            options: chips,
            selected: current,
            labelOf: (c) => _language == ContentLanguage.bn ? c.nameBn : c.nameEn,
            onChanged: (c) => setState(() => _category = c.key),
          ),
          if (current != null) ...<Widget>[
            const SizedBox(height: AppSpacing.s),
            Wrap(
              spacing: AppSpacing.s,
              runSpacing: AppSpacing.s,
              children: <Widget>[
                for (final chip in current.chips)
                  ActionChip(
                    label: Text(_language == ContentLanguage.bn ? chip.bn : chip.en),
                    onPressed: () => setState(() => _name.text = _language == ContentLanguage.bn ? chip.bn : chip.en),
                  ),
              ],
            ),
          ],
          const SizedBox(height: AppSpacing.m),
        ],
        TextField(
          controller: _name,
          maxLength: 120,
          decoration: appInputDecoration(label: 'Product name'),
        ),
        const SizedBox(height: AppSpacing.s),
        TextField(
          controller: _features,
          minLines: 2,
          maxLines: 5,
          maxLength: 800,
          decoration: appInputDecoration(label: 'Features (optional)', hint: 'One per line, or separated by commas'),
        ),
      ],
    );
  }
}

/// The product picker. Also used by the Ad plan screen.
class ItemPickerSheet extends ConsumerWidget {
  const ItemPickerSheet({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final items = ref.watch(contentItemsProvider);
    final text = Theme.of(context).textTheme;

    return SafeArea(
      child: ConstrainedBox(
        constraints: BoxConstraints(maxHeight: MediaQuery.of(context).size.height * 0.7),
        child: items.when(
          loading: () => const Padding(padding: EdgeInsets.all(AppSpacing.xl), child: Center(child: CircularProgressIndicator())),
          error: (_, __) => SingleChildScrollView(
            padding: const EdgeInsets.all(AppSpacing.xl),
            child: EmptyState(
              icon: Icons.error_outline,
              title: 'Could not load your products',
              message: 'Check your connection and try again.',
              actionLabel: 'Try again',
              onAction: () => ref.invalidate(contentItemsProvider),
            ),
          ),
          data: (list) {
            if (list.isEmpty) {
              return Padding(
                padding: const EdgeInsets.all(AppSpacing.xl),
                child: Text('No products yet. Add some in Inventory, or type the product in.', style: text.bodyMedium),
              );
            }
            return ListView.separated(
              shrinkWrap: true,
              padding: const EdgeInsets.symmetric(horizontal: AppSpacing.l),
              itemCount: list.length,
              separatorBuilder: (_, __) => const Divider(height: 1),
              itemBuilder: (context, i) {
                final item = list[i];
                return ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(item.name),
                  subtitle: item.category == null ? null : Text(item.category!),
                  onTap: () => Navigator.of(context).pop(item),
                );
              },
            );
          },
        ),
      ),
    );
  }
}
