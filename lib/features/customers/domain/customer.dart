import 'package:build_ai/core/utils/csv.dart';
import 'package:build_ai/features/fraud/domain/fraud.dart';

/// A customer with their order numbers (a row of the customer_overview view).
class Customer {
  const Customer({
    required this.id,
    required this.shopId,
    required this.name,
    required this.phone,
    required this.address,
    required this.note,
    required this.caution,
    required this.cautionNote,
    required this.createdAt,
    required this.ordersCount,
    required this.deliveredCount,
    required this.cancelledCount,
    required this.returnedCount,
    required this.totalSpent,
    required this.lastOrderAt,
    required this.hasBlockedChat,
    this.networkFlagged = false,
    this.networkDelivered = 0,
    this.networkCancelled = 0,
    this.networkReturned = 0,
  });

  final String id;
  final String shopId;
  final String? name;
  final String? phone;
  final String? address;
  final String? note;

  /// A warning the owner set. It never blocks anything by itself.
  final bool caution;
  final String? cautionNote;
  final DateTime createdAt;
  final int ordersCount;
  final int deliveredCount;
  final int cancelledCount;
  final int returnedCount;

  /// Confirmed, booked, in transit and delivered orders (not cancelled or returned).
  final double totalSpent;
  final DateTime? lastOrderAt;

  /// One of this customer's chats is blocked.
  final bool hasBlockedChat;

  /// The fraud network flags this number: several cancelled parcels at other shops. A warning, never a
  /// block. Not part of the customer row: it is added from the network's word (see withNetwork).
  final bool networkFlagged;
  final int networkDelivered;
  final int networkCancelled;
  final int networkReturned;

  /// Marked by the owner, or flagged by the network: shown with the Caution tag.
  bool get needsCaution => caution || networkFlagged;

  /// The same customer with what the fraud network knows about their number.
  Customer withNetwork(NetworkInfo info) {
    return Customer(
      id: id,
      shopId: shopId,
      name: name,
      phone: phone,
      address: address,
      note: note,
      caution: caution,
      cautionNote: cautionNote,
      createdAt: createdAt,
      ordersCount: ordersCount,
      deliveredCount: deliveredCount,
      cancelledCount: cancelledCount,
      returnedCount: returnedCount,
      totalSpent: totalSpent,
      lastOrderAt: lastOrderAt,
      hasBlockedChat: hasBlockedChat,
      networkFlagged: info.flagged,
      networkDelivered: info.delivered,
      networkCancelled: info.cancelled,
      networkReturned: info.returned,
    );
  }

  static const String columns =
      'id, shop_id, name, phone, address, note, caution, caution_note, created_at, orders_count, '
      'delivered_count, cancelled_count, returned_count, total_spent, last_order_at, has_blocked_chat';

  /// Name, or the phone, or "Customer".
  String get displayName {
    final n = name?.trim() ?? '';
    if (n.isNotEmpty) return n;
    final p = phone?.trim() ?? '';
    return p.isNotEmpty ? p : 'Customer';
  }

  factory Customer.fromJson(Map<String, dynamic> json) {
    int whole(Object? v) => (v as num?)?.toInt() ?? 0;
    return Customer(
      id: json['id'] as String,
      shopId: json['shop_id'] as String,
      name: json['name'] as String?,
      phone: json['phone'] as String?,
      address: json['address'] as String?,
      note: json['note'] as String?,
      caution: json['caution'] == true,
      cautionNote: json['caution_note'] as String?,
      createdAt: DateTime.tryParse((json['created_at'] as String?) ?? '') ?? DateTime.now(),
      ordersCount: whole(json['orders_count']),
      deliveredCount: whole(json['delivered_count']),
      cancelledCount: whole(json['cancelled_count']),
      returnedCount: whole(json['returned_count']),
      totalSpent: (json['total_spent'] as num?)?.toDouble() ?? 0,
      lastOrderAt: DateTime.tryParse((json['last_order_at'] as String?) ?? ''),
      hasBlockedChat: json['has_blocked_chat'] == true,
    );
  }

  bool matchesSearch(String query) {
    final q = query.trim().toLowerCase();
    if (q.isEmpty) return true;
    final digits = q.replaceAll(RegExp(r'[^0-9]'), '');
    if ((name ?? '').toLowerCase().contains(q)) return true;
    final phoneText = (phone ?? '').replaceAll(RegExp(r'[^0-9]'), '');
    if (digits.length >= 3 && phoneText.contains(digits)) return true;
    return (phone ?? '').toLowerCase().contains(q);
  }
}

/// The customer list as CSV text (the same "copy to clipboard" export as the inventory).
String customersToCsv(List<Customer> customers) {
  String text(Object? v) => v == null ? '' : v.toString();
  String money(double v) => v == v.roundToDouble() ? v.toInt().toString() : v.toStringAsFixed(2);
  final rows = <List<String>>[
    <String>[
      'name', 'phone', 'address', 'orders', 'delivered', 'cancelled', 'returned',
      'total_spent', 'last_order', 'caution', 'caution_note', 'note',
    ],
    for (final c in customers)
      <String>[
        text(c.name),
        text(c.phone),
        text(c.address),
        c.ordersCount.toString(),
        c.deliveredCount.toString(),
        c.cancelledCount.toString(),
        c.returnedCount.toString(),
        money(c.totalSpent),
        c.lastOrderAt == null ? '' : c.lastOrderAt!.toUtc().toIso8601String(),
        c.caution ? 'yes' : 'no',
        text(c.cautionNote),
        text(c.note),
      ],
  ];
  return encodeCsv(rows);
}
