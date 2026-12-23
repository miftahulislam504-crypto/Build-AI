/// One line of an order: a product from the inventory or a custom line typed by hand.
class OrderLine {
  const OrderLine({
    required this.name,
    required this.quantity,
    required this.unitPrice,
    this.itemId,
    this.variant,
  });

  /// Null for a custom line that is not in the inventory.
  final String? itemId;
  final String name;
  final String? variant;
  final int quantity;
  final double unitPrice;

  double get lineTotal => quantity * unitPrice;

  /// "Cotton Panjabi (M)".
  String get label => variant == null || variant!.isEmpty ? name : '$name ($variant)';

  factory OrderLine.fromJson(Map<String, dynamic> json) {
    final variant = json['variant'];
    return OrderLine(
      itemId: json['item_id'] as String?,
      name: (json['name'] as String?) ?? '',
      variant: variant is String && variant.trim().isNotEmpty ? variant : null,
      quantity: (json['quantity'] as num?)?.toInt() ?? 1,
      unitPrice: (json['unit_price'] as num?)?.toDouble() ?? 0,
    );
  }

  /// The shape the create_manual_order function expects.
  Map<String, dynamic> toJson() {
    return <String, dynamic>{
      'item_id': itemId,
      'name': name,
      'variant': variant,
      'quantity': quantity,
      'unit_price': unitPrice,
    };
  }

  OrderLine copyWith({int? quantity, double? unitPrice}) {
    return OrderLine(
      itemId: itemId,
      name: name,
      variant: variant,
      quantity: quantity ?? this.quantity,
      unitPrice: unitPrice ?? this.unitPrice,
    );
  }
}

/// A button on the order screen that moves the order to another status.
class StatusAction {
  const StatusAction({required this.status, required this.label, this.destructive = false});

  final String status;
  final String label;

  /// Cancelling or rejecting asks "are you sure?" first.
  final bool destructive;
}

/// The status flow. It mirrors order_transition_allowed in the database: the server enforces it,
/// this only decides which buttons to show.
class OrderStatus {
  const OrderStatus._();

  static const String needsReview = 'needs_review';
  static const String pending = 'pending';
  static const String confirmed = 'confirmed';
  static const String booked = 'booked';
  static const String inTransit = 'in_transit';
  static const String delivered = 'delivered';
  static const String cancelled = 'cancelled';
  static const String returned = 'returned';

  static const List<String> all = <String>[
    needsReview, pending, confirmed, booked, inTransit, delivered, cancelled, returned,
  ];

  static String label(String status) {
    switch (status) {
      case needsReview:
        return 'Needs review';
      case pending:
        return 'Pending';
      case confirmed:
        return 'Confirmed';
      case booked:
        return 'Booked';
      case inTransit:
        return 'In transit';
      case delivered:
        return 'Delivered';
      case cancelled:
        return 'Cancelled';
      case returned:
        return 'Returned';
      default:
        return status;
    }
  }

  /// Waiting for the owner: shown as a filled badge.
  static bool needsAttention(String status) => status == needsReview || status == pending;

  static bool isFinal(String status) => status == cancelled || status == returned;

  /// Counted as sales: confirmed and later, but not cancelled or returned.
  static bool countsAsSale(String status) {
    return status == confirmed || status == booked || status == inTransit || status == delivered;
  }

  /// The buttons for an order in [status]. The first one is the main action.
  static List<StatusAction> actions(String status) {
    switch (status) {
      case needsReview:
        return const <StatusAction>[
          StatusAction(status: pending, label: 'Approve'),
          StatusAction(status: cancelled, label: 'Reject', destructive: true),
        ];
      case pending:
        return const <StatusAction>[
          StatusAction(status: confirmed, label: 'Confirm order'),
          StatusAction(status: cancelled, label: 'Cancel order', destructive: true),
        ];
      case confirmed:
        return const <StatusAction>[
          StatusAction(status: booked, label: 'Mark as booked'),
          StatusAction(status: inTransit, label: 'Mark as in transit'),
          StatusAction(status: delivered, label: 'Mark as delivered'),
          StatusAction(status: cancelled, label: 'Cancel order', destructive: true),
        ];
      case booked:
        return const <StatusAction>[
          StatusAction(status: inTransit, label: 'Mark as in transit'),
          StatusAction(status: delivered, label: 'Mark as delivered'),
          StatusAction(status: returned, label: 'Mark as returned', destructive: true),
          StatusAction(status: cancelled, label: 'Cancel order', destructive: true),
        ];
      case inTransit:
        return const <StatusAction>[
          StatusAction(status: delivered, label: 'Mark as delivered'),
          StatusAction(status: returned, label: 'Mark as returned', destructive: true),
          // The parcel is out: this only records a request (the server keeps the order in transit).
          StatusAction(status: cancelled, label: 'Request cancel', destructive: true),
        ];
      case delivered:
        return const <StatusAction>[
          StatusAction(status: returned, label: 'Mark as returned', destructive: true),
        ];
      default:
        return const <StatusAction>[];
    }
  }

  /// Cancelling an order whose parcel is with the courier only records a request: the order stays in
  /// transit until the parcel comes back (the server decides, this only words the dialog).
  static bool isCancelRequest(String from, String to) => from == inTransit && to == cancelled;

  /// A sentence about what the move does to stock, for the confirmation dialog.
  static String? stockNote(String from, String to) {
    if (isCancelRequest(from, to)) {
      return 'The stock stays taken until the parcel is back and you mark the order as returned. Then it goes back to your inventory.';
    }
    if (to == confirmed) return 'Stock is taken from your inventory when you confirm.';
    if ((to == cancelled || to == returned) && from != needsReview && from != pending) {
      return 'The stock taken for this order goes back to your inventory.';
    }
    return null;
  }
}

/// The groups on the order list. A group may cover more than one status.
class OrderFilter {
  const OrderFilter(this.id, this.label, this.statuses);

  final String id;
  final String label;

  /// Empty means every status.
  final List<String> statuses;

  bool matches(String status) => statuses.isEmpty || statuses.contains(status);

  static const OrderFilter all = OrderFilter('all', 'All', <String>[]);
  static const OrderFilter review = OrderFilter('review', 'Needs review', <String>[OrderStatus.needsReview]);
  static const OrderFilter pending = OrderFilter('pending', 'Pending', <String>[OrderStatus.pending]);
  static const OrderFilter confirmed = OrderFilter('confirmed', 'Confirmed', <String>[OrderStatus.confirmed]);
  static const OrderFilter shipping = OrderFilter(
    'shipping',
    'In delivery',
    <String>[OrderStatus.booked, OrderStatus.inTransit],
  );
  static const OrderFilter delivered = OrderFilter('delivered', 'Delivered', <String>[OrderStatus.delivered]);
  static const OrderFilter closed = OrderFilter(
    'closed',
    'Cancelled or returned',
    <String>[OrderStatus.cancelled, OrderStatus.returned],
  );

  static const List<OrderFilter> options = <OrderFilter>[
    all, review, pending, confirmed, shipping, delivered, closed,
  ];

  static OrderFilter byId(String id) {
    return options.firstWhere((f) => f.id == id, orElse: () => all);
  }
}

class Order {
  const Order({
    required this.id,
    required this.shopId,
    required this.orderNo,
    required this.conversationId,
    required this.customerId,
    required this.customerName,
    required this.customerPhone,
    required this.customerAddress,
    required this.extra,
    required this.lines,
    required this.subtotal,
    required this.deliveryCharge,
    required this.discount,
    required this.total,
    required this.source,
    required this.status,
    required this.reviewReason,
    required this.note,
    required this.createdAt,
    this.courierProvider,
    this.courierConsignmentId,
    this.courierTrackingCode,
    this.courierStatus,
    this.courierStatusLabel,
    this.courierCod,
    this.courierWeightGrams,
    this.courierBookedAt,
    this.courierSyncedAt,
    this.cancelRequestedAt,
  });

  final String id;
  final String shopId;
  final int orderNo;

  /// The chat the order came from. Null for manual orders.
  final String? conversationId;
  final String? customerId;
  final String? customerName;
  final String? customerPhone;
  final String? customerAddress;

  /// Other fields the shop asked for (size, date, ...).
  final Map<String, String> extra;
  final List<OrderLine> lines;
  final double subtotal;
  final double deliveryCharge;
  final double discount;
  final double total;

  /// messenger, whatsapp or manual.
  final String source;
  final String status;
  final String? reviewReason;
  final String? note;
  final DateTime createdAt;

  /// The parcel (Phase 7). All null until a courier is booked.
  final String? courierProvider;
  final String? courierConsignmentId;
  final String? courierTrackingCode;

  /// The courier's own word for the last status, and the same in plain English. "booking" while a
  /// booking is running.
  final String? courierStatus;
  final String? courierStatusLabel;
  final double? courierCod;
  final int? courierWeightGrams;
  final DateTime? courierBookedAt;
  final DateTime? courierSyncedAt;

  /// The owner (or the courier) asked to cancel while the parcel was out. The order stays in transit and its
  /// stock stays taken until the parcel is back and the order is marked returned.
  final DateTime? cancelRequestedAt;

  /// A parcel exists at the courier.
  bool get hasParcel => courierConsignmentId != null;

  /// A cancel is waiting for the parcel to come back.
  bool get cancelRequested => status == OrderStatus.inTransit && cancelRequestedAt != null;

  /// A booking is running (or was cut off and is locked for a few minutes).
  bool get isBooking => courierStatus == 'booking' && !hasParcel;

  /// What the customer can quote: the tracking code, or else the courier's parcel id.
  String? get parcelCode => courierTrackingCode ?? courierConsignmentId;

  int get itemCount => lines.fold<int>(0, (sum, l) => sum + l.quantity);

  bool get isManual => source == 'manual';

  /// Came from the AI Playground. Never counted, never confirmed.
  bool get isTest => source == 'playground';

  /// Can the owner write to the customer in the chat the order came from?
  bool get hasChat => conversationId != null;

  String get sourceLabel => sourceName(source);

  /// Name for lists: the customer's name, or the phone, or "Customer".
  String get displayName {
    final name = customerName?.trim() ?? '';
    if (name.isNotEmpty) return name;
    final phone = customerPhone?.trim() ?? '';
    return phone.isNotEmpty ? phone : 'Customer';
  }

  static String sourceName(String source) {
    switch (source) {
      case 'messenger':
        return 'Messenger';
      case 'whatsapp':
        return 'WhatsApp';
      case 'manual':
        return 'Manual';
      case 'playground':
        return 'Test chat';
      default:
        return source;
    }
  }

  factory Order.fromJson(Map<String, dynamic> json) {
    final rawLines = json['lines'];
    final rawExtra = json['extra'];
    return Order(
      id: json['id'] as String,
      shopId: json['shop_id'] as String,
      orderNo: (json['order_no'] as num?)?.toInt() ?? 0,
      conversationId: json['conversation_id'] as String?,
      customerId: json['customer_id'] as String?,
      customerName: json['customer_name'] as String?,
      customerPhone: json['customer_phone'] as String?,
      customerAddress: json['customer_address'] as String?,
      extra: rawExtra is Map
          ? <String, String>{
              for (final e in rawExtra.entries) e.key.toString(): e.value?.toString() ?? '',
            }
          : const <String, String>{},
      lines: rawLines is List
          ? rawLines
              .whereType<Map>()
              .map((l) => OrderLine.fromJson(Map<String, dynamic>.from(l)))
              .toList()
          : const <OrderLine>[],
      subtotal: (json['subtotal'] as num?)?.toDouble() ?? 0,
      deliveryCharge: (json['delivery_charge'] as num?)?.toDouble() ?? 0,
      discount: (json['discount'] as num?)?.toDouble() ?? 0,
      total: (json['total'] as num?)?.toDouble() ?? 0,
      source: (json['source'] as String?) ?? 'manual',
      status: (json['status'] as String?) ?? OrderStatus.pending,
      reviewReason: json['review_reason'] as String?,
      note: json['note'] as String?,
      createdAt: DateTime.tryParse((json['created_at'] as String?) ?? '') ?? DateTime.now(),
      courierProvider: json['courier_provider'] as String?,
      courierConsignmentId: json['courier_consignment_id'] as String?,
      courierTrackingCode: json['courier_tracking_code'] as String?,
      courierStatus: json['courier_status'] as String?,
      courierStatusLabel: json['courier_status_label'] as String?,
      courierCod: (json['courier_cod'] as num?)?.toDouble(),
      courierWeightGrams: (json['courier_weight_grams'] as num?)?.toInt(),
      courierBookedAt: DateTime.tryParse((json['courier_booked_at'] as String?) ?? ''),
      courierSyncedAt: DateTime.tryParse((json['courier_synced_at'] as String?) ?? ''),
      cancelRequestedAt: DateTime.tryParse((json['cancel_requested_at'] as String?) ?? ''),
    );
  }

  /// Search on the order list: order number, name, phone or address.
  bool matchesSearch(String query) {
    final q = query.trim().toLowerCase();
    if (q.isEmpty) return true;
    final number = q.startsWith('#') ? q.substring(1) : q;
    if (orderNo.toString() == number) return true;
    final haystack = <String?>[customerName, customerPhone, customerAddress].whereType<String>();
    return haystack.any((s) => s.toLowerCase().contains(q));
  }
}

/// One line of the order history.
class OrderEvent {
  const OrderEvent({
    required this.id,
    required this.kind,
    required this.fromStatus,
    required this.toStatus,
    required this.note,
    required this.createdAt,
  });

  final String id;

  /// created, status, edited or message.
  final String kind;
  final String? fromStatus;
  final String? toStatus;
  final String? note;
  final DateTime createdAt;

  String get title {
    switch (kind) {
      case 'created':
        return 'Order created';
      case 'status':
        return toStatus == null ? 'Status changed' : OrderStatus.label(toStatus!);
      case 'edited':
        return 'Order edited';
      case 'message':
        return 'You wrote to the customer';
      case 'courier':
        return 'Courier';
      default:
        return kind;
    }
  }

  factory OrderEvent.fromJson(Map<String, dynamic> json) {
    return OrderEvent(
      id: json['id'] as String,
      kind: (json['kind'] as String?) ?? 'status',
      fromStatus: json['from_status'] as String?,
      toStatus: json['to_status'] as String?,
      note: json['note'] as String?,
      createdAt: DateTime.tryParse((json['created_at'] as String?) ?? '') ?? DateTime.now(),
    );
  }
}

/// Result of writing to the customer through the order-actions function.
class MessageOutcome {
  const MessageOutcome({required this.status, this.reason, this.phone});

  /// sent, not_found, invalid, no_chat, expired or error.
  final String status;
  final String? reason;
  final String? phone;

  bool get isSent => status == 'sent';

  factory MessageOutcome.fromJson(Map<String, dynamic> json) {
    return MessageOutcome(
      status: (json['status'] as String?) ?? 'error',
      reason: json['reason'] as String?,
      phone: json['phone'] as String?,
    );
  }

  /// A sentence for the owner when the message was not sent.
  String get problemText {
    switch (status) {
      case 'no_chat':
        return phone == null
            ? 'This order has no chat. Contact the customer directly.'
            : 'This order has no chat. Call the customer on $phone.';
      case 'expired':
        return phone == null
            ? 'The 24 hour reply window is closed. Write to the customer directly.'
            : 'The 24 hour reply window is closed. Write to the customer directly or call $phone.';
      case 'invalid':
        return reason ?? 'Check the message and try again.';
      case 'not_found':
        return 'This order was not found.';
      default:
        return reason ?? 'The message could not be sent. Try again.';
    }
  }
}
