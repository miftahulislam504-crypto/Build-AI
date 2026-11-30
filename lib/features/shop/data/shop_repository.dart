import 'package:build_ai/features/shop/domain/shop.dart';
import 'package:supabase_flutter/supabase_flutter.dart' show SupabaseClient;

class ShopRepository {
  ShopRepository(this._client);

  final SupabaseClient _client;

  /// The signed-in owner's shop, or null if onboarding is not done yet.
  Future<Shop?> fetchMine() async {
    final userId = _client.auth.currentUser?.id;
    if (userId == null) return null;
    final row = await _client
        .from('shops')
        .select(Shop.columns)
        .eq('owner_id', userId)
        .maybeSingle();
    return row == null ? null : Shop.fromJson(row);
  }

  Future<Shop> create(Map<String, dynamic> fields) async {
    final userId = _client.auth.currentUser?.id;
    if (userId == null) throw StateError('Not signed in.');
    final row = await _client
        .from('shops')
        .insert(<String, dynamic>{...fields, 'owner_id': userId})
        .select(Shop.columns)
        .single();
    return Shop.fromJson(row);
  }

  Future<Shop> update(String shopId, Map<String, dynamic> fields) async {
    final row = await _client
        .from('shops')
        .update(fields)
        .eq('id', shopId)
        .select(Shop.columns)
        .single();
    return Shop.fromJson(row);
  }
}
