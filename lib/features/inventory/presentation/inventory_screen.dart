import 'dart:async';

import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/utils/number_parse.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/app_input.dart';
import 'package:build_ai/core/widgets/choice_group.dart';
import 'package:build_ai/core/widgets/empty_state.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/core/widgets/status_badge.dart';
import 'package:build_ai/features/inventory/application/inventory_providers.dart';
import 'package:build_ai/features/inventory/domain/item.dart';
import 'package:build_ai/features/knowledge/domain/knowledge_entry.dart';
import 'package:build_ai/features/shop/application/shop_providers.dart';
import 'package:build_ai/core/widgets/glass_card.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

enum _Tab { items, knowledge }

class InventoryScreen extends ConsumerStatefulWidget {
  const InventoryScreen({super.key});

  @override
  ConsumerState<InventoryScreen> createState() => _InventoryScreenState();
}

class _InventoryScreenState extends ConsumerState<InventoryScreen> {
  final _search = TextEditingController();
  Timer? _debounce;
  _Tab _tab = _Tab.items;
  bool _exporting = false;
  String? _notice;
  String? _noticeError;

  @override
  void dispose() {
    _debounce?.cancel();
    _search.dispose();
    super.dispose();
  }

  void _onSearchChanged(String value) {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 350), () {
      ref.read(itemSearchQueryProvider.notifier).state = value;
    });
  }

  Future<void> _export() async {
    final shop = ref.read(currentShopProvider).valueOrNull;
    if (shop == null || _exporting) return;
    setState(() {
      _exporting = true;
      _notice = null;
      _noticeError = null;
    });
    try {
      final csv = await ref.read(itemRepositoryProvider).exportCsv(shop.id);
      await Clipboard.setData(ClipboardData(text: csv));
      if (mounted) {
        setState(() => _notice = 'CSV copied. Paste it into a spreadsheet or a text file named items.csv.');
      }
    } catch (_) {
      if (mounted) setState(() => _noticeError = 'Could not export. Check your connection.');
    } finally {
      if (mounted) setState(() => _exporting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return ScreenScaffold(
      title: 'Inventory',
      subtitle: 'Items and knowledge your AI agent uses',
      children: <Widget>[
        ChoiceGroup<_Tab>(
          options: _Tab.values,
          selected: _tab,
          onChanged: (t) => setState(() => _tab = t),
          labelOf: (t) => t == _Tab.items ? 'Items' : 'Knowledge',
        ),
        const SizedBox(height: AppSpacing.l),
        if (_tab == _Tab.items) ..._itemsSection() else ..._knowledgeSection(),
      ],
    );
  }

  List<Widget> _itemsSection() {
    final items = ref.watch(itemsProvider);

    return <Widget>[
      Wrap(
        spacing: AppSpacing.s,
        runSpacing: AppSpacing.s,
        children: <Widget>[
          AppButton(
            label: 'Add item',
            icon: Icons.add,
            onPressed: () => context.go('/inventory/new'),
          ),
          AppButton(
            label: 'Import CSV',
            style: AppButtonStyle.outlined,
            onPressed: () => context.go('/inventory/import'),
          ),
          AppButton(
            label: 'Export CSV',
            style: AppButtonStyle.outlined,
            loading: _exporting,
            onPressed: _exporting ? null : _export,
          ),
          AppButton(
            label: 'API access',
            style: AppButtonStyle.text,
            onPressed: () => context.go('/inventory/api-access'),
          ),
        ],
      ),
      if (_notice != null) ...<Widget>[
        const SizedBox(height: AppSpacing.m),
        InlineNotice.info(_notice!),
      ],
      if (_noticeError != null) ...<Widget>[
        const SizedBox(height: AppSpacing.m),
        InlineNotice.error(_noticeError!),
      ],
      const SizedBox(height: AppSpacing.l),
      TextField(
        controller: _search,
        onChanged: _onSearchChanged,
        textInputAction: TextInputAction.search,
        decoration: appInputDecoration(
          label: 'Search items',
          suffixIcon: const Icon(Icons.search),
        ),
      ),
      const SizedBox(height: AppSpacing.l),
      items.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (error, stack) => Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            const InlineNotice.error('Could not load your items. Check your connection.'),
            const SizedBox(height: AppSpacing.m),
            AppButton(
              label: 'Try again',
              style: AppButtonStyle.outlined,
              onPressed: () => ref.invalidate(itemsProvider),
            ),
          ],
        ),
        data: (list) {
          if (list.isEmpty) {
            final searching = ref.read(itemSearchQueryProvider).trim().isNotEmpty;
            return EmptyState(
              icon: Icons.inventory_2_outlined,
              title: searching ? 'No matches' : 'No items yet',
              message: searching
                  ? 'Try another word, or add the item.'
                  : 'Add your products and services so your AI agent can answer price and stock questions.',
              actionLabel: 'Add item',
              onAction: () => context.go('/inventory/new'),
            );
          }
          return GlassCard(
  padding: const EdgeInsets.symmetric(horizontal: AppSpacing.l, vertical: AppSpacing.xs),
  child: Column(
    children: <Widget>[
      for (var i = 0; i < list.length; i++) ...<Widget>[
        if (i > 0) const Divider(),
        _ItemTile(item: list[i]),
      ],
    ],
  ),
);
        },
      ),
    ];
  }

  List<Widget> _knowledgeSection() {
    final entries = ref.watch(knowledgeListProvider);

    return <Widget>[
      Align(
        alignment: Alignment.centerLeft,
        child: AppButton(
          label: 'Add entry',
          icon: Icons.add,
          onPressed: () => context.go('/inventory/knowledge/new'),
        ),
      ),
      const SizedBox(height: AppSpacing.s),
      Text(
        'Delivery and return policy, payment steps, address, opening hours, common questions. '
        'Your AI agent answers from these.',
        style: Theme.of(context).textTheme.bodySmall,
      ),
      const SizedBox(height: AppSpacing.l),
      entries.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (error, stack) => Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            const InlineNotice.error('Could not load your knowledge entries.'),
            const SizedBox(height: AppSpacing.m),
            AppButton(
              label: 'Try again',
              style: AppButtonStyle.outlined,
              onPressed: () => ref.invalidate(knowledgeListProvider),
            ),
          ],
        ),
        data: (list) {
          if (list.isEmpty) {
            return EmptyState(
              icon: Icons.article_outlined,
              title: 'No entries yet',
              message: 'Add the answers you give most often.',
              actionLabel: 'Add entry',
              onAction: () => context.go('/inventory/knowledge/new'),
            );
          }
          return GlassCard(
  padding: const EdgeInsets.symmetric(horizontal: AppSpacing.l, vertical: AppSpacing.xs),
  child: Column(
    children: <Widget>[
      for (var i = 0; i < list.length; i++) ...<Widget>[
        if (i > 0) const Divider(),
        _KnowledgeTile(entry: list[i]),
      ],
    ],
  ),
);
        },
      ),
    ];
  }
}

class _ItemTile extends StatelessWidget {
  const _ItemTile({required this.item});

  final Item item;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final details = <String>[
      if (item.category != null && item.category!.isNotEmpty) item.category!,
      '\u09F3${formatMoney(item.price)}',
      item.stock == null ? 'Stock not tracked' : 'Stock ${item.stock}',
    ];

    return InkWell(
      onTap: () => context.go('/inventory/${item.id}'),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: AppSpacing.m),
        child: Row(
          children: <Widget>[
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Text(item.name, style: text.titleSmall),
                  const SizedBox(height: 2),
                  Text(
                    details.join('  |  '),
                    style: text.bodyMedium?.copyWith(color: AppColors.gray500),
                  ),
                ],
              ),
            ),
            if (item.stock == 0) ...<Widget>[
              const SizedBox(width: AppSpacing.s),
              const StatusBadge(label: 'Out of stock', filled: true),
            ],
            if (!item.isActive) ...<Widget>[
              const SizedBox(width: AppSpacing.s),
              const StatusBadge(label: 'Hidden'),
            ],
          ],
        ),
      ),
    );
  }
}

class _KnowledgeTile extends StatelessWidget {
  const _KnowledgeTile({required this.entry});

  final KnowledgeEntry entry;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    return InkWell(
      onTap: () => context.go('/inventory/knowledge/${entry.id}'),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: AppSpacing.m),
        child: Row(
          children: <Widget>[
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Text(entry.question, style: text.titleSmall, maxLines: 2, overflow: TextOverflow.ellipsis),
                  const SizedBox(height: 2),
                  Text(
                    entry.answer,
                    style: text.bodyMedium?.copyWith(color: AppColors.gray500),
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                  ),
                ],
              ),
            ),
            if (!entry.approved) ...<Widget>[
              const SizedBox(width: AppSpacing.s),
              const StatusBadge(label: 'Not used'),
            ],
          ],
        ),
      ),
    );
  }
}
