import 'dart:async';
import 'dart:typed_data';

import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/utils/number_parse.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/app_input.dart';
import 'package:build_ai/core/widgets/choice_group.dart';
import 'package:build_ai/core/widgets/confirm_dialog.dart';
import 'package:build_ai/core/widgets/form_label.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/features/inventory/application/inventory_providers.dart';
import 'package:build_ai/features/inventory/domain/item.dart';
import 'package:build_ai/features/shop/application/shop_providers.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

const int _maxImages = 5;
const int _maxImageBytes = 5 * 1024 * 1024;

String? _contentTypeFor(String extension) {
  switch (extension.toLowerCase()) {
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'webp':
      return 'image/webp';
  }
  return null;
}

class _VariantRow {
  _VariantRow({String name = '', String price = '', String stock = ''})
      : name = TextEditingController(text: name),
        price = TextEditingController(text: price),
        stock = TextEditingController(text: stock);

  final TextEditingController name;
  final TextEditingController price;
  final TextEditingController stock;

  void dispose() {
    name.dispose();
    price.dispose();
    stock.dispose();
  }
}

class _ImageEntry {
  const _ImageEntry.existing(String this.path)
      : bytes = null,
        extension = null,
        contentType = null;

  const _ImageEntry.fresh({
    required Uint8List this.bytes,
    required String this.extension,
    required String this.contentType,
  }) : path = null;

  final String? path;
  final Uint8List? bytes;
  final String? extension;
  final String? contentType;

  bool get isNew => bytes != null;
}

/// Add a new item, or edit one when [itemId] is given.
class ItemFormScreen extends ConsumerStatefulWidget {
  const ItemFormScreen({super.key, this.itemId});

  final String? itemId;

  @override
  ConsumerState<ItemFormScreen> createState() => _ItemFormScreenState();
}

class _ItemFormScreenState extends ConsumerState<ItemFormScreen> {
  final _formKey = GlobalKey<FormState>();
  final _name = TextEditingController();
  final _category = TextEditingController();
  final _description = TextEditingController();
  final _price = TextEditingController();
  final _cost = TextEditingController();
  final _stock = TextEditingController();

  String _type = 'product';
  bool _trackStock = true;
  bool _active = true;
  final List<_VariantRow> _variants = <_VariantRow>[];
  List<_ImageEntry> _images = <_ImageEntry>[];
  List<String> _originalImagePaths = <String>[];

  bool _loading = false;
  bool _busy = false;
  String? _loadError;
  String? _error;

  /// Set after a first save that created the item but could not finish (for example images).
  String? _createdId;

  String? get _currentId => widget.itemId ?? _createdId;

  @override
  void initState() {
    super.initState();
    if (widget.itemId != null) {
      _loading = true;
      _load();
    }
  }

  @override
  void dispose() {
    _name.dispose();
    _category.dispose();
    _description.dispose();
    _price.dispose();
    _cost.dispose();
    _stock.dispose();
    for (final row in _variants) {
      row.dispose();
    }
    super.dispose();
  }

  Future<void> _load() async {
    final repo = ref.read(itemRepositoryProvider);
    try {
      final item = await repo.get(widget.itemId!);
      if (item == null) {
        if (mounted) {
          setState(() {
            _loading = false;
            _loadError = 'This item no longer exists.';
          });
        }
        return;
      }
      final cost = await repo.fetchCostPrice(item.id);
      if (!mounted) return;
      setState(() {
        _name.text = item.name;
        _category.text = item.category ?? '';
        _description.text = item.description ?? '';
        _price.text = formatMoney(item.price);
        _cost.text = cost == null ? '' : formatMoney(cost);
        _type = item.type;
        _trackStock = item.stock != null;
        _stock.text = item.stock?.toString() ?? '';
        _active = item.isActive;
        for (final v in item.variants) {
          _variants.add(_VariantRow(
            name: v.name,
            price: v.price == null ? '' : formatMoney(v.price!),
            stock: v.stock?.toString() ?? '',
          ));
        }
        _originalImagePaths = List<String>.of(item.images);
        _images = item.images.map<_ImageEntry>((p) => _ImageEntry.existing(p)).toList();
        _loading = false;
      });
    } catch (_) {
      if (mounted) {
        setState(() {
          _loading = false;
          _loadError = 'Could not load this item. Check your connection.';
        });
      }
    }
  }

  Future<void> _pickImages() async {
    final room = _maxImages - _images.length;
    if (room <= 0) {
      setState(() => _error = 'An item can have at most $_maxImages images.');
      return;
    }
    final result = await FilePicker.platform.pickFiles(
      type: FileType.image,
      allowMultiple: true,
      withData: true,
    );
    if (result == null || !mounted) return;

    final added = <_ImageEntry>[];
    String? problem;
    for (final file in result.files.take(room)) {
      final bytes = file.bytes;
      final type = _contentTypeFor(file.extension ?? '');
      if (bytes == null || type == null) {
        problem = 'Use JPG, PNG or WebP images.';
        continue;
      }
      if (bytes.lengthInBytes > _maxImageBytes) {
        problem = 'Each image must be under 5 MB.';
        continue;
      }
      added.add(_ImageEntry.fresh(
        bytes: bytes,
        extension: (file.extension ?? 'jpg').toLowerCase(),
        contentType: type,
      ));
    }
    setState(() {
      _images = <_ImageEntry>[..._images, ...added];
      _error = problem;
    });
  }

  Future<void> _save() async {
    if (_busy) return;
    if (!(_formKey.currentState?.validate() ?? false)) return;
    final shop = ref.read(currentShopProvider).valueOrNull;
    if (shop == null) return;

    final price = parseMoney(_price.text) ?? 0;
    final cost = _cost.text.trim().isEmpty ? null : parseMoney(_cost.text);
    final stock = _trackStock ? parseWholeNumber(_stock.text) : null;
    final variants = <ItemVariant>[
      for (final row in _variants)
        if (row.name.text.trim().isNotEmpty)
          ItemVariant(
            name: row.name.text.trim(),
            price: parseMoney(row.price.text),
            stock: parseWholeNumber(row.stock.text),
          ),
    ];

    ItemInput input(List<String> images) => ItemInput(
          name: _name.text,
          type: _type,
          description: _description.text,
          category: _category.text,
          price: price,
          stock: stock,
          images: images,
          variants: variants,
          isActive: _active,
        );

    setState(() {
      _busy = true;
      _error = null;
    });

    try {
      final repo = ref.read(itemRepositoryProvider);
      final keptExisting = <String>[
        for (final e in _images)
          if (!e.isNew) e.path!,
      ];

      String id;
      if (_currentId == null) {
        id = await repo.create(shop.id, input(const <String>[]), costPrice: cost);
      } else {
        id = _currentId!;
        await repo.update(shop.id, id, input(keptExisting), costPrice: cost);
      }

      var failedUploads = 0;
      final finalPaths = <String>[];
      for (final entry in _images) {
        if (!entry.isNew) {
          finalPaths.add(entry.path!);
          continue;
        }
        try {
          finalPaths.add(await repo.uploadImage(
            shopId: shop.id,
            itemId: id,
            bytes: entry.bytes!,
            extension: entry.extension!,
            contentType: entry.contentType!,
          ));
        } catch (_) {
          failedUploads++;
        }
      }

      final imagesChanged = finalPaths.length != keptExisting.length ||
          _images.any((e) => e.isNew) ||
          _currentId == null;
      if (imagesChanged) await repo.setImages(id, finalPaths);

      final removed = _originalImagePaths.where((p) => !finalPaths.contains(p)).toList();
      try {
        await repo.removeImages(removed);
      } catch (_) {
        // Leftover files are harmless.
      }

      unawaited(repo.requestEmbeddings());
      ref.invalidate(itemsProvider);
      if (!mounted) return;

      if (failedUploads > 0) {
        setState(() {
          _createdId = id;
          _images = finalPaths.map<_ImageEntry>((p) => _ImageEntry.existing(p)).toList();
          _originalImagePaths = List<String>.of(finalPaths);
          _error = 'The item was saved, but $failedUploads image(s) could not be uploaded. '
              'Add them again and save.';
          _busy = false;
        });
        return;
      }
      context.go('/inventory');
    } catch (_) {
      if (mounted) {
        setState(() => _error = 'Could not save. Check your connection and try again.');
      }
    } finally {
      if (mounted && _busy) setState(() => _busy = false);
    }
  }

  Future<void> _delete() async {
    final id = _currentId;
    if (id == null || _busy) return;
    final confirmed = await confirmDialog(
      context,
      title: 'Delete this item?',
      message: 'It will be removed from your inventory. This cannot be undone.',
      confirmLabel: 'Delete',
    );
    if (!confirmed || !mounted) return;
    setState(() => _busy = true);
    try {
      final repo = ref.read(itemRepositoryProvider);
      await repo.delete(id);
      try {
        await repo.removeImages(_originalImagePaths);
      } catch (_) {
        // Leftover files are harmless.
      }
      ref.invalidate(itemsProvider);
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
    final isEdit = _currentId != null;

    if (_loading) {
      return ScreenScaffold(
        title: 'Edit item',
        onBack: () => context.go('/inventory'),
        backLabel: 'Inventory',
        children: const <Widget>[Center(child: CircularProgressIndicator())],
      );
    }
    if (_loadError != null) {
      return ScreenScaffold(
        title: 'Edit item',
        onBack: () => context.go('/inventory'),
        backLabel: 'Inventory',
        children: <Widget>[InlineNotice.error(_loadError!)],
      );
    }

    return ScreenScaffold(
      title: isEdit ? 'Edit item' : 'Add item',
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
                controller: _name,
                enabled: !_busy,
                maxLength: 200,
                textInputAction: TextInputAction.next,
                validator: (v) => (v == null || v.trim().isEmpty) ? 'Enter a name.' : null,
                decoration: appInputDecoration(label: 'Name'),
              ),
              const FormLabel('Type'),
              ChoiceGroup<String>(
                options: const <String>['product', 'service'],
                selected: _type,
                onChanged: (v) => setState(() {
                  _type = v;
                  if (v == 'service') _trackStock = false;
                }),
                labelOf: (v) => v == 'product' ? 'Product' : 'Service',
              ),
              const SizedBox(height: AppSpacing.l),
              TextFormField(
                controller: _category,
                enabled: !_busy,
                textInputAction: TextInputAction.next,
                decoration: appInputDecoration(label: 'Category (optional)'),
              ),
              const SizedBox(height: AppSpacing.m),
              TextFormField(
                controller: _description,
                enabled: !_busy,
                minLines: 3,
                maxLines: 8,
                keyboardType: TextInputType.multiline,
                decoration: appInputDecoration(label: 'Description (optional)'),
              ),
              const SizedBox(height: AppSpacing.m),
              TextFormField(
                controller: _price,
                enabled: !_busy,
                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                validator: (v) {
                  if (v == null || v.trim().isEmpty) return 'Enter a price.';
                  return parseMoney(v) == null ? 'Enter a valid amount.' : null;
                },
                decoration: appInputDecoration(label: 'Selling price (taka)'),
              ),
              const SizedBox(height: AppSpacing.m),
              TextFormField(
                controller: _cost,
                enabled: !_busy,
                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                validator: (v) {
                  if (v == null || v.trim().isEmpty) return null;
                  return parseMoney(v) == null ? 'Enter a valid amount.' : null;
                },
                decoration: appInputDecoration(
                  label: 'Cost price (optional)',
                  hint: 'Only you can see this',
                ),
              ),
              const FormLabel(
                'Stock',
                help: 'Choose "Do not track" for services or made-to-order items.',
              ),
              ChoiceGroup<bool>(
                options: const <bool>[true, false],
                selected: _trackStock,
                onChanged: (v) => setState(() => _trackStock = v),
                labelOf: (v) => v ? 'Track stock' : 'Do not track',
              ),
              if (_trackStock) ...<Widget>[
                const SizedBox(height: AppSpacing.m),
                TextFormField(
                  controller: _stock,
                  enabled: !_busy,
                  keyboardType: TextInputType.number,
                  validator: (v) {
                    if (v == null || v.trim().isEmpty) {
                      return 'Enter the stock, or choose Do not track.';
                    }
                    return parseWholeNumber(v) == null
                        ? 'Enter a whole number, 0 or more.'
                        : null;
                  },
                  decoration: appInputDecoration(label: 'Quantity in stock'),
                ),
              ],
              const FormLabel('Images', help: 'Up to $_maxImages, JPG, PNG or WebP, 5 MB each.'),
              Wrap(
                spacing: AppSpacing.s,
                runSpacing: AppSpacing.s,
                children: <Widget>[
                  for (var i = 0; i < _images.length; i++)
                    _ImageTile(
                      entry: _images[i],
                      onRemove: _busy
                          ? null
                          : () => setState(() => _images = <_ImageEntry>[
                                ..._images.sublist(0, i),
                                ..._images.sublist(i + 1),
                              ]),
                    ),
                  if (_images.length < _maxImages)
                    AppButton(
                      label: 'Add images',
                      icon: Icons.add,
                      style: AppButtonStyle.outlined,
                      onPressed: _busy ? null : _pickImages,
                    ),
                ],
              ),
              const FormLabel(
                'Variants',
                help: 'Optional. For example sizes or colours, each with its own price or stock.',
              ),
              for (var i = 0; i < _variants.length; i++) ...<Widget>[
                _VariantEditor(
                  key: ObjectKey(_variants[i]),
                  row: _variants[i],
                  enabled: !_busy,
                  onRemove: () {
                    final removed = _variants[i];
                    setState(() => _variants.removeAt(i));
                    // Dispose after the widget using these controllers has left the tree.
                    WidgetsBinding.instance.addPostFrameCallback((_) => removed.dispose());
                  },
                ),
                const SizedBox(height: AppSpacing.m),
              ],
              Align(
                alignment: Alignment.centerLeft,
                child: AppButton(
                  label: 'Add variant',
                  icon: Icons.add,
                  style: AppButtonStyle.outlined,
                  onPressed: _busy ? null : () => setState(() => _variants.add(_VariantRow())),
                ),
              ),
              const FormLabel(
                'Visibility',
                help: 'Hidden items are not offered to customers by the AI agent.',
              ),
              ChoiceGroup<bool>(
                options: const <bool>[true, false],
                selected: _active,
                onChanged: (v) => setState(() => _active = v),
                labelOf: (v) => v ? 'Visible' : 'Hidden',
              ),
              if (_error != null) ...<Widget>[
                const SizedBox(height: AppSpacing.l),
                InlineNotice.error(_error!),
              ],
              const SizedBox(height: AppSpacing.xl),
              AppButton(
                label: isEdit ? 'Save changes' : 'Add item',
                loading: _busy,
                onPressed: _busy ? null : _save,
                expand: true,
              ),
              if (isEdit) ...<Widget>[
                const SizedBox(height: AppSpacing.s),
                AppButton(
                  label: 'Delete item',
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

class _VariantEditor extends StatelessWidget {
  const _VariantEditor({super.key, required this.row, required this.enabled, required this.onRemove});

  final _VariantRow row;
  final bool enabled;
  final VoidCallback onRemove;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(AppSpacing.m),
      decoration: BoxDecoration(
        border: Border.all(color: AppColors.gray200),
        borderRadius: BorderRadius.circular(AppRadius.md),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          TextFormField(
            controller: row.name,
            enabled: enabled,
            decoration: appInputDecoration(label: 'Variant name', hint: 'For example Size M'),
          ),
          const SizedBox(height: AppSpacing.s),
          Row(
            children: <Widget>[
              Expanded(
                child: TextFormField(
                  controller: row.price,
                  enabled: enabled,
                  keyboardType: const TextInputType.numberWithOptions(decimal: true),
                  decoration: appInputDecoration(label: 'Price (optional)'),
                ),
              ),
              const SizedBox(width: AppSpacing.s),
              Expanded(
                child: TextFormField(
                  controller: row.stock,
                  enabled: enabled,
                  keyboardType: TextInputType.number,
                  decoration: appInputDecoration(label: 'Stock (optional)'),
                ),
              ),
            ],
          ),
          Align(
            alignment: Alignment.centerLeft,
            child: AppButton(
              label: 'Remove variant',
              style: AppButtonStyle.text,
              onPressed: enabled ? onRemove : null,
            ),
          ),
        ],
      ),
    );
  }
}

class _ImageTile extends StatelessWidget {
  const _ImageTile({required this.entry, required this.onRemove});

  final _ImageEntry entry;
  final VoidCallback? onRemove;

  @override
  Widget build(BuildContext context) {
    const size = 88.0;
    final Widget picture = entry.isNew
        ? Image.memory(entry.bytes!, width: size, height: size, fit: BoxFit.cover, semanticLabel: 'Item picture')
        : _StoredImage(path: entry.path!, size: size);

    return SizedBox(
      width: size,
      height: size,
      child: Stack(
        children: <Widget>[
          Positioned.fill(
            child: ClipRRect(
              borderRadius: BorderRadius.circular(AppRadius.sm),
              child: picture,
            ),
          ),
          Positioned(
            top: 2,
            right: 2,
            child: Semantics(
              button: true,
              label: 'Remove image',
              child: InkWell(
                onTap: onRemove,
                child: Container(
                  padding: const EdgeInsets.all(5),
                  decoration: BoxDecoration(
                    color: AppColors.white,
                    border: Border.all(color: AppColors.black),
                    borderRadius: BorderRadius.circular(AppRadius.sm),
                  ),
                  child: const Icon(Icons.close, size: 14),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _StoredImage extends ConsumerWidget {
  const _StoredImage({required this.path, required this.size});

  final String path;
  final double size;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final url = ref.watch(imageUrlProvider(path));
    final placeholder = Container(
      width: size,
      height: size,
      color: AppColors.gray100,
      child: const Icon(Icons.image_outlined),
    );
    return url.when(
      data: (link) => Image.network(
        link,
        width: size,
        height: size,
        fit: BoxFit.cover,
        semanticLabel: 'Item picture',
        errorBuilder: (context, error, stack) => placeholder,
      ),
      loading: () => placeholder,
      error: (error, stack) => placeholder,
    );
  }
}
