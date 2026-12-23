import 'dart:typed_data';

import 'package:build_ai/core/utils/csv.dart';
import 'package:build_ai/core/utils/paged_fetch.dart';
import 'package:build_ai/features/inventory/domain/api_key.dart';
import 'package:build_ai/features/inventory/domain/item.dart';
import 'package:supabase_flutter/supabase_flutter.dart' show FileOptions, SupabaseClient;

class ImportBatchResult {
  const ImportBatchResult({
    required this.created,
    required this.updated,
    required this.errors,
  });

  final int created;
  final int updated;

  /// Each entry has "row" (position inside the batch, 1-based) and "message".
  final List<Map<String, dynamic>> errors;
}

class ItemRepository {
  ItemRepository(this._client);

  final SupabaseClient _client;

  static const String imageBucket = 'item-images';

  Future<List<Item>> list(String shopId, {String query = ''}) async {
    final q = query.trim();
    if (q.isEmpty) {
      final rows = await _client
          .from('items')
          .select(Item.listColumns)
          .eq('shop_id', shopId)
          .order('updated_at', ascending: false)
          .limit(500);
      return rows.map<Item>((r) => Item.fromJson(r)).toList();
    }
    final rows = await _client.rpc<List<dynamic>>(
      'search_items',
      params: <String, dynamic>{'p_shop_id': shopId, 'p_query': q, 'p_limit': 50},
    );
    return rows.map<Item>((r) => Item.fromJson(Map<String, dynamic>.from(r as Map))).toList();
  }

  Future<Item?> get(String id) async {
    final row = await _client.from('items').select(Item.fullColumns).eq('id', id).maybeSingle();
    return row == null ? null : Item.fromJson(row);
  }

  Future<double?> fetchCostPrice(String itemId) async {
    final row = await _client
        .from('items_private')
        .select('cost_price')
        .eq('item_id', itemId)
        .maybeSingle();
    return (row?['cost_price'] as num?)?.toDouble();
  }

  /// Creates the item and returns its id.
  Future<String> create(String shopId, ItemInput input, {double? costPrice}) async {
    final row = await _client
        .from('items')
        .insert(<String, dynamic>{...input.toJson(), 'shop_id': shopId, 'source': 'app'})
        .select('id')
        .single();
    final id = row['id'] as String;
    if (costPrice != null) await _saveCost(shopId, id, costPrice);
    return id;
  }

  Future<void> update(String shopId, String id, ItemInput input, {double? costPrice}) async {
    await _client.from('items').update(input.toJson()).eq('id', id);
    await _saveCost(shopId, id, costPrice);
  }

  Future<void> _saveCost(String shopId, String itemId, double? costPrice) async {
    await _client.from('items_private').upsert(
      <String, dynamic>{'item_id': itemId, 'shop_id': shopId, 'cost_price': costPrice},
      onConflict: 'item_id',
    );
  }

  Future<void> setImages(String id, List<String> paths) async {
    await _client.from('items').update(<String, dynamic>{'images': paths}).eq('id', id);
  }

  Future<void> delete(String id) async {
    await _client.from('items').delete().eq('id', id);
  }

  // ---- images (private bucket, shown with short-lived signed links) ----

  Future<String> uploadImage({
    required String shopId,
    required String itemId,
    required Uint8List bytes,
    required String extension,
    required String contentType,
  }) async {
    final name = '${DateTime.now().microsecondsSinceEpoch}.$extension';
    final path = '$shopId/$itemId/$name';
    await _client.storage.from(imageBucket).uploadBinary(
          path,
          bytes,
          fileOptions: FileOptions(contentType: contentType),
        );
    return path;
  }

  Future<String> signedImageUrl(String path) {
    return _client.storage.from(imageBucket).createSignedUrl(path, 3600);
  }

  Future<void> removeImages(List<String> paths) async {
    if (paths.isEmpty) return;
    await _client.storage.from(imageBucket).remove(paths);
  }

  // ---- bulk import and export ----

  Future<ImportBatchResult> importRows(String shopId, List<Map<String, dynamic>> rows) async {
    final result = await _client.rpc<dynamic>(
      'import_items',
      params: <String, dynamic>{'p_shop_id': shopId, 'p_rows': rows, 'p_source': 'csv'},
    );
    final map = Map<String, dynamic>.from(result as Map);
    final errors = (map['errors'] as List? ?? const <dynamic>[])
        .map((e) => Map<String, dynamic>.from(e as Map))
        .toList();
    return ImportBatchResult(
      created: (map['created'] as num?)?.toInt() ?? 0,
      updated: (map['updated'] as num?)?.toInt() ?? 0,
      errors: errors,
    );
  }

  Future<String> exportCsv(String shopId) async {
    // Read in pages of 1000: one request asking for 5000 got 1000 rows without a word, so a bigger catalogue was cut
    // short, and the unordered cost list did not even hold the costs of the items that were exported. Both lists
    // have a total order (the id breaks ties between equal names), or a page could repeat or skip a row.
    final items = await fetchPaged<Map<String, dynamic>>(
      max: 5000,
      fetchPage: (from, to) => _client
          .from('items')
          .select('id, external_id, name, type, category, description, price, stock, is_active')
          .eq('shop_id', shopId)
          .order('name')
          .order('id')
          .range(from, to),
    );
    final costs = await fetchPaged<Map<String, dynamic>>(
      max: 5000,
      fetchPage: (from, to) => _client
          .from('items_private')
          .select('item_id, cost_price')
          .eq('shop_id', shopId)
          .order('item_id')
          .range(from, to),
    );
    final costById = <String, num?>{
      for (final c in costs) c['item_id'] as String: c['cost_price'] as num?,
    };

    String text(Object? v) => v == null ? '' : v.toString();
    final rows = <List<String>>[
      <String>[
        'external_id', 'name', 'type', 'category', 'description',
        'price', 'cost_price', 'stock', 'active',
      ],
      for (final i in items)
        <String>[
          text(i['external_id']),
          text(i['name']),
          text(i['type']),
          text(i['category']),
          text(i['description']),
          text(i['price']),
          text(costById[i['id']]),
          text(i['stock']),
          (i['is_active'] as bool? ?? true) ? 'yes' : 'no',
        ],
    ];
    return encodeCsv(rows);
  }

  /// Asks the server to embed pending items. Best effort: the app works without it.
  Future<void> requestEmbeddings() async {
    try {
      await _client.functions.invoke('embed-items');
    } catch (_) {
      // Not deployed or no embedding key: items stay searchable by name.
    }
  }

  // ---- API keys ----

  Future<List<ApiKeyInfo>> listApiKeys(String shopId) async {
    final rows = await _client
        .from('shop_api_keys')
        .select(ApiKeyInfo.columns)
        .eq('shop_id', shopId)
        .order('created_at', ascending: false);
    return rows.map<ApiKeyInfo>((r) => ApiKeyInfo.fromJson(r)).toList();
  }

  /// Creates a key and returns it. This is the only time the full key exists on the device.
  Future<String> createApiKey(String shopId, String name) async {
    final key = generateApiKey();
    await _client.from('shop_api_keys').insert(<String, dynamic>{
      'shop_id': shopId,
      'name': name.trim(),
      'key_prefix': apiKeyPrefixOf(key),
      'key_hash': hashApiKey(key),
    });
    return key;
  }

  Future<void> revokeApiKey(String id) async {
    await _client
        .from('shop_api_keys')
        .update(<String, dynamic>{'revoked_at': DateTime.now().toUtc().toIso8601String()})
        .eq('id', id);
  }
}
