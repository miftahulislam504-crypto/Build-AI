import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/utils/csv.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/app_input.dart';
import 'package:build_ai/core/widgets/choice_group.dart';
import 'package:build_ai/core/widgets/form_label.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/features/inventory/application/inventory_providers.dart';
import 'package:build_ai/features/inventory/domain/csv_import.dart';
import 'package:build_ai/features/shop/application/shop_providers.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

enum _Step { pick, map, preview, done }

const int _batchSize = 100;

class CsvImportScreen extends ConsumerStatefulWidget {
  const CsvImportScreen({super.key});

  @override
  ConsumerState<CsvImportScreen> createState() => _CsvImportScreenState();
}

class _CsvImportScreenState extends ConsumerState<CsvImportScreen> {
  final _paste = TextEditingController();

  _Step _step = _Step.pick;
  CsvTable? _table;
  Map<ImportField, int> _mapping = <ImportField, int>{};
  ImportPreview? _preview;
  bool _busy = false;
  String? _error;

  int _created = 0;
  int _updated = 0;
  int _done = 0;
  final List<String> _problems = <String>[];

  @override
  void dispose() {
    _paste.dispose();
    super.dispose();
  }

  void _useText(String text) {
    final table = parseCsv(text);
    if (table.headers.isEmpty || table.rows.isEmpty) {
      setState(() => _error = 'No rows found. The first row must hold the column names.');
      return;
    }
    setState(() {
      _table = table;
      _mapping = autoMapColumns(table.headers);
      _error = null;
      _step = _Step.map;
    });
  }

  Future<void> _pickFile() async {
    final result = await FilePicker.platform.pickFiles(
      type: FileType.custom,
      allowedExtensions: const <String>['csv', 'txt'],
      withData: true,
    );
    if (result == null || result.files.isEmpty || !mounted) return;
    final bytes = result.files.first.bytes;
    if (bytes == null) {
      setState(() => _error = 'Could not read that file.');
      return;
    }
    _useText(utf8.decode(bytes, allowMalformed: true));
  }

  void _showPreview() {
    final table = _table;
    if (table == null) return;
    setState(() {
      _preview = buildImportPreview(table, _mapping);
      _error = null;
      _step = _Step.preview;
    });
  }

  Future<void> _runImport() async {
    final shop = ref.read(currentShopProvider).valueOrNull;
    final preview = _preview;
    if (shop == null || preview == null || _busy || preview.rows.isEmpty) return;

    setState(() {
      _busy = true;
      _error = null;
      _created = 0;
      _updated = 0;
      _done = 0;
      _problems.clear();
    });

    final repo = ref.read(itemRepositoryProvider);
    final rows = preview.rows;
    try {
      for (var start = 0; start < rows.length; start += _batchSize) {
        final batch = rows.sublist(start, min(start + _batchSize, rows.length));
        final result = await repo.importRows(
          shop.id,
          batch.map((r) => r.values).toList(),
        );
        _created += result.created;
        _updated += result.updated;
        for (final e in result.errors) {
          final index = ((e['row'] as num?)?.toInt() ?? 0) - 1;
          final line = (index >= 0 && index < batch.length) ? batch[index].line.toString() : '?';
          final message = (e['message'] as String? ?? 'Unknown problem').split('\n').first;
          _problems.add('Line $line: ${message.length > 140 ? message.substring(0, 140) : message}');
        }
        if (mounted) setState(() => _done = min(start + _batchSize, rows.length));
      }
      ref.invalidate(itemsProvider);
      unawaited(repo.requestEmbeddings());
      if (mounted) {
        setState(() {
          _step = _Step.done;
          _busy = false;
        });
      }
    } catch (_) {
      ref.invalidate(itemsProvider);
      if (mounted) {
        setState(() {
          _busy = false;
          _error = 'The import stopped after $_done of ${rows.length} rows. '
              'Check your connection. Importing again is safe: rows with an item code are updated, not duplicated.';
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return ScreenScaffold(
      title: 'Import CSV',
      subtitle: 'Add or update many items from a spreadsheet',
      onBack: () => context.go('/inventory'),
      backLabel: 'Inventory',
      children: <Widget>[
        if (_error != null) ...<Widget>[
          InlineNotice.error(_error!),
          const SizedBox(height: AppSpacing.l),
        ],
        ..._body(),
      ],
    );
  }

  List<Widget> _body() {
    switch (_step) {
      case _Step.pick:
        return _pickStep();
      case _Step.map:
        return _mapStep();
      case _Step.preview:
        return _previewStep();
      case _Step.done:
        return _doneStep();
    }
  }

  List<Widget> _pickStep() {
    final text = Theme.of(context).textTheme;
    return <Widget>[
      Text(
        'The first row must hold column names, for example: name, price, stock, category. '
        'You can import up to $maxImportRows rows at a time. '
        'Rows with an item code that already exists are updated instead of added twice.',
        style: text.bodyMedium,
      ),
      const SizedBox(height: AppSpacing.l),
      Align(
        alignment: Alignment.centerLeft,
        child: AppButton(
          label: 'Choose a CSV file',
          icon: Icons.upload_file_outlined,
          onPressed: _pickFile,
        ),
      ),
      const FormLabel('Or paste CSV text'),
      TextField(
        controller: _paste,
        minLines: 5,
        maxLines: 12,
        keyboardType: TextInputType.multiline,
        decoration: appInputDecoration(label: 'CSV text'),
      ),
      const SizedBox(height: AppSpacing.m),
      Align(
        alignment: Alignment.centerLeft,
        child: AppButton(
          label: 'Use pasted text',
          style: AppButtonStyle.outlined,
          onPressed: () => _useText(_paste.text),
        ),
      ),
    ];
  }

  List<Widget> _mapStep() {
    final table = _table!;
    final text = Theme.of(context).textTheme;
    final columnOptions = <int>[-1, for (var i = 0; i < table.headers.length; i++) i];

    String columnLabel(int index) {
      if (index == -1) return 'Skip';
      final header = table.headers[index];
      return header.isEmpty ? 'Column ${index + 1}' : (header.length > 24 ? '${header.substring(0, 24)}...' : header);
    }

    return <Widget>[
      Text(
        '${table.rows.length} rows found. Choose which column holds each field.',
        style: text.bodyMedium,
      ),
      for (final field in ImportField.values) ...<Widget>[
        FormLabel(field.isRequired ? '${field.label} (required)' : field.label),
        ChoiceGroup<int>(
          options: columnOptions,
          selected: _mapping[field] ?? -1,
          onChanged: (index) => setState(() {
            if (index == -1) {
              _mapping.remove(field);
            } else {
              _mapping[field] = index;
            }
          }),
          labelOf: columnLabel,
        ),
      ],
      const SizedBox(height: AppSpacing.xl),
      Row(
        children: <Widget>[
          AppButton(
            label: 'Back',
            style: AppButtonStyle.text,
            onPressed: () => setState(() => _step = _Step.pick),
          ),
          const SizedBox(width: AppSpacing.s),
          Expanded(
            child: AppButton(label: 'Preview', onPressed: _showPreview, expand: true),
          ),
        ],
      ),
    ];
  }

  List<Widget> _previewStep() {
    final preview = _preview!;
    final text = Theme.of(context).textTheme;

    if (preview.tooManyRows) {
      return <Widget>[
        InlineNotice.error('This file has more than $maxImportRows rows. Split it into smaller files.'),
        const SizedBox(height: AppSpacing.l),
        AppButton(
          label: 'Back',
          style: AppButtonStyle.outlined,
          onPressed: () => setState(() => _step = _Step.map),
        ),
      ];
    }

    final sample = preview.rows.take(5).toList();
    final errors = preview.errors.take(10).toList();

    return <Widget>[
      Text('${preview.rows.length} rows are ready to import.', style: text.titleMedium),
      if (preview.errors.isNotEmpty) ...<Widget>[
        const SizedBox(height: AppSpacing.xs),
        Text(
          '${preview.errors.length} rows have a problem and will be skipped.',
          style: text.bodyMedium,
        ),
      ],
      if (sample.isNotEmpty) ...<Widget>[
        const FormLabel('First rows'),
        for (final row in sample)
          Padding(
            padding: const EdgeInsets.only(bottom: AppSpacing.xs),
            child: Text(
              'Line ${row.line}: ${row.values['name']}'
              '${row.values.containsKey('price') ? '  |  price ${row.values['price']}' : ''}'
              '${row.values.containsKey('stock') ? '  |  stock ${row.values['stock'] ?? 'not tracked'}' : ''}',
              style: text.bodyMedium,
            ),
          ),
      ],
      if (errors.isNotEmpty) ...<Widget>[
        const FormLabel('Problems'),
        for (final e in errors)
          Padding(
            padding: const EdgeInsets.only(bottom: AppSpacing.xs),
            child: Text('Line ${e.line}: ${e.message}', style: text.bodyMedium),
          ),
        if (preview.errors.length > errors.length)
          Text('...and ${preview.errors.length - errors.length} more.', style: text.bodySmall),
      ],
      if (_busy) ...<Widget>[
        const SizedBox(height: AppSpacing.l),
        Text('Importing... $_done of ${preview.rows.length}', style: text.bodyMedium),
      ],
      const SizedBox(height: AppSpacing.xl),
      Row(
        children: <Widget>[
          AppButton(
            label: 'Back',
            style: AppButtonStyle.text,
            onPressed: _busy ? null : () => setState(() => _step = _Step.map),
          ),
          const SizedBox(width: AppSpacing.s),
          Expanded(
            child: AppButton(
              label: 'Import ${preview.rows.length} items',
              loading: _busy,
              onPressed: (_busy || preview.rows.isEmpty) ? null : _runImport,
              expand: true,
            ),
          ),
        ],
      ),
    ];
  }

  List<Widget> _doneStep() {
    final text = Theme.of(context).textTheme;
    final skippedInFile = _preview?.errors.length ?? 0;

    return <Widget>[
      Text('Import finished', style: text.titleMedium),
      const SizedBox(height: AppSpacing.xs),
      Text('$_created added, $_updated updated.', style: text.bodyMedium),
      if (skippedInFile > 0)
        Text('$skippedInFile rows were skipped because of problems in the file.', style: text.bodyMedium),
      if (_problems.isNotEmpty) ...<Widget>[
        const FormLabel('The database rejected these rows'),
        for (final p in _problems.take(15))
          Padding(
            padding: const EdgeInsets.only(bottom: AppSpacing.xs),
            child: Text(p, style: text.bodyMedium),
          ),
        if (_problems.length > 15) Text('...and ${_problems.length - 15} more.', style: text.bodySmall),
      ],
      const SizedBox(height: AppSpacing.xl),
      AppButton(
        label: 'Back to inventory',
        onPressed: () => context.go('/inventory'),
        expand: true,
      ),
    ];
  }
}
