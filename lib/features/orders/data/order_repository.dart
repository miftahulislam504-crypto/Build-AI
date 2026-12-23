import 'package:build_ai/features/orders/domain/order.dart';
import 'package:supabase_flutter/supabase_flutter.dart'
    show FunctionException, PostgrestException, SupabaseClient;

/// A problem the owner can read.
class OrderException implements Exception {
  OrderException(this.message, {this.isShortStock = false});

  final String message;

  /// Not enough stock to confirm. The owner may confirm anyway (stock goes to zero).
  final bool isShortStock;

  @override
  String toString() => message;
}

class OrderRepository {
  OrderRepository(this._client);

  final SupabaseClient _client;

  /// Newest first. Test chat orders never show: the list leaves them out.
  Stream<List<Order>> watchOrders(String shopId) {
    return _client
        .from('orders')
        .stream(primaryKey: <String>['id'])
        .eq('shop_id', shopId)
        .order('created_at', ascending: false)
        .limit(300)
        .map((rows) => rows.where((r) => r['source'] != 'playground').map(Order.fromJson).toList());
  }

  Future<Order?> get(String orderId) async {
    final row = await _client.from('orders').select().eq('id', orderId).maybeSingle();
    return row == null ? null : Order.fromJson(row);
  }

  Future<List<Order>> forCustomer(String customerId) async {
    final rows = await _client
        .from('orders')
        .select()
        .eq('customer_id', customerId)
        .order('created_at', ascending: false)
        .limit(200);
    return rows.map<Order>(Order.fromJson).toList();
  }

  Future<List<OrderEvent>> events(String orderId) async {
    final rows = await _client
        .from('order_events')
        .select('id, kind, from_status, to_status, note, created_at')
        .eq('order_id', orderId)
        .order('created_at');
    return rows.map<OrderEvent>(OrderEvent.fromJson).toList();
  }

  /// Orders per status, test chat orders left out.
  Future<Map<String, int>> statusCounts(String shopId) async {
    final rows = await _client.rpc<List<dynamic>>(
      'order_status_counts',
      params: <String, dynamic>{'p_shop_id': shopId},
    );
    return <String, int>{
      for (final r in rows)
        (r as Map)['status'] as String: ((r['total'] as num?) ?? 0).toInt(),
    };
  }

  Future<Order> setStatus(
    String orderId,
    String status, {
    String? note,
    bool allowShort = false,
  }) {
    return _rpcOrder('set_order_status', <String, dynamic>{
      'p_order_id': orderId,
      'p_status': status,
      'p_note': note,
      'p_allow_short': allowShort,
    });
  }

  Future<Order> createManual({
    required String shopId,
    required String name,
    required String phone,
    required String address,
    required List<OrderLine> lines,
    required double deliveryCharge,
    required double discount,
    required String note,
    required String status,
    // One key per press of "Create order": the server returns the first order when the same key comes again.
    required String idempotencyKey,
    bool allowShort = false,
  }) {
    return _rpcOrder('create_manual_order', <String, dynamic>{
      'p_shop_id': shopId,
      'p_idempotency_key': idempotencyKey,
      'p_customer': <String, dynamic>{'name': name, 'phone': phone, 'address': address},
      'p_lines': <Map<String, dynamic>>[for (final l in lines) l.toJson()],
      'p_delivery_charge': deliveryCharge,
      'p_discount': discount,
      'p_note': note,
      'p_status': status,
      'p_allow_short': allowShort,
    });
  }

  /// [changes] may hold customer_name, customer_phone, customer_address, note, delivery_charge
  /// and discount. Only the keys present are changed.
  Future<Order> update(String orderId, Map<String, dynamic> changes) {
    return _rpcOrder('update_order', <String, dynamic>{
      'p_order_id': orderId,
      'p_changes': changes,
    });
  }

  /// Writes to the customer in the chat the order came from.
  Future<MessageOutcome> messageCustomer(String orderId, String text) async {
    try {
      final response = await _client.functions.invoke(
        'order-actions',
        body: <String, dynamic>{'action': 'message_customer', 'order_id': orderId, 'text': text},
      );
      final data = response.data;
      if (data is! Map) throw OrderException('The server sent an answer the app could not read.');
      return MessageOutcome.fromJson(Map<String, dynamic>.from(data));
    } on FunctionException catch (e) {
      final details = e.details;
      if (details is Map && details['error'] is String) throw OrderException(details['error'] as String);
      if (e.status == 401) throw OrderException('Your session has ended. Sign in again.');
      throw OrderException('Could not reach the server. Try again.');
    }
  }

  Future<Order> _rpcOrder(String function, Map<String, dynamic> params) async {
    try {
      final result = await _client.rpc<dynamic>(function, params: params);
      if (result is! Map) throw OrderException('The server sent an answer the app could not read.');
      return Order.fromJson(Map<String, dynamic>.from(result));
    } on PostgrestException catch (e) {
      throw _describe(e);
    }
  }

  /// The database raises readable sentences for the problems an owner can fix.
  OrderException _describe(PostgrestException e) {
    final hint = e.hint;
    final message = e.message;
    if (hint == 'short_stock') return OrderException(message, isShortStock: true);
    if (hint == 'invalid' || hint == 'bad_transition') return OrderException(message);
    if (message == 'Order not found.' || message == 'Shop not found.') return OrderException(message);
    return OrderException('Could not save. Check your connection and try again.');
  }
}
