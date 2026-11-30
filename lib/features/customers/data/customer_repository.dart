import 'package:build_ai/features/customers/domain/customer.dart';
import 'package:supabase_flutter/supabase_flutter.dart' show SupabaseClient;

class CustomerRepository {
  CustomerRepository(this._client);

  final SupabaseClient _client;

  /// Most recent buyers first. The list screen filters and searches it on the phone.
  Future<List<Customer>> list(String shopId) async {
    final rows = await _client
        .from('customer_overview')
        .select(Customer.columns)
        .eq('shop_id', shopId)
        .order('last_order_at', ascending: false, nullsFirst: false)
        .limit(2000);
    return rows.map<Customer>(Customer.fromJson).toList();
  }

  Future<Customer?> get(String customerId) async {
    final row = await _client
        .from('customer_overview')
        .select(Customer.columns)
        .eq('id', customerId)
        .maybeSingle();
    return row == null ? null : Customer.fromJson(row);
  }

  Future<void> update(
    String customerId, {
    required String name,
    required String address,
    required String note,
  }) async {
    await _client.from('customers').update(<String, dynamic>{
      'name': name.trim().isEmpty ? null : name.trim(),
      'address': address.trim().isEmpty ? null : address.trim(),
      'note': note.trim().isEmpty ? null : note.trim(),
    }).eq('id', customerId);
  }

  /// Turns the caution mark on or off. The note says why (only kept while the mark is on).
  Future<void> setCaution(String customerId, {required bool caution, String? note}) async {
    final trimmed = note?.trim() ?? '';
    await _client.from('customers').update(<String, dynamic>{
      'caution': caution,
      'caution_note': caution && trimmed.isNotEmpty ? trimmed : null,
    }).eq('id', customerId);
  }
}
