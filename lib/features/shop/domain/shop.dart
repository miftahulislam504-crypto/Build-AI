/// The signed-in owner's shop (one shop per owner).
class Shop {
  const Shop({
    required this.id,
    required this.name,
    required this.businessType,
    required this.timezone,
    required this.replyLanguage,
    required this.orderFields,
    required this.deliveryCharge,
    required this.paymentMethods,
    required this.officeOpen,
    required this.officeClose,
    required this.planId,
    required this.aiState,
    this.useEmoji = false,
    this.contactPhone,
    this.address,
    this.notifyNewOrders = true,
    this.notifyOwnerQuestions = true,
    this.notifyLimit = true,
    this.notifyCourier = true,
    this.notifyAdPlan = true,
    this.planExpiresAt,
  });

  final String id;
  final String name;
  final String? businessType;
  final String timezone;
  final String replyLanguage;
  final List<String> orderFields;
  final double deliveryCharge;
  final List<String> paymentMethods;

  /// "HH:mm" or null when not set.
  final String? officeOpen;
  final String? officeClose;

  /// Set by the server. Null until a plan is assigned.
  final String? planId;
  final String aiState;

  /// When the current plan ends. Null with a plan means it has no end date. Set by the server (Phase 11).
  final DateTime? planExpiresAt;

  /// Whether the AI may use emoji in its replies (off by default).
  final bool useEmoji;

  /// Shown on invoices.
  final String? contactPhone;
  final String? address;

  /// Which email alerts the owner wants.
  final bool notifyNewOrders;
  final bool notifyOwnerQuestions;
  final bool notifyLimit;

  /// Email when a parcel came back, was cancelled or was only partly delivered (Phase 7).
  final bool notifyCourier;

  /// Email when an ad plan is ready or could not be made (Phase 10).
  final bool notifyAdPlan;

  static const String columns =
      'id, name, business_type, timezone, reply_language, order_fields, delivery_charge, '
      'payment_methods, office_hours, plan_id, ai_state, ai_use_emoji, contact_phone, address, '
      'notify_new_orders, notify_owner_questions, notify_limit, notify_courier, notify_ad_plan, plan_expires_at';

  factory Shop.fromJson(Map<String, dynamic> json) {
    final hours = json['office_hours'];
    String? open;
    String? close;
    if (hours is Map) {
      open = hours['open'] as String?;
      close = hours['close'] as String?;
    }
    return Shop(
      id: json['id'] as String,
      name: json['name'] as String,
      businessType: json['business_type'] as String?,
      timezone: (json['timezone'] as String?) ?? 'Asia/Dhaka',
      replyLanguage: (json['reply_language'] as String?) ?? 'bn',
      orderFields: _stringList(json['order_fields']),
      deliveryCharge: ((json['delivery_charge'] as num?) ?? 0).toDouble(),
      paymentMethods: _stringList(json['payment_methods']),
      officeOpen: open,
      officeClose: close,
      planId: json['plan_id'] as String?,
      aiState: (json['ai_state'] as String?) ?? 'off',
      useEmoji: json['ai_use_emoji'] == true,
      contactPhone: json['contact_phone'] as String?,
      address: json['address'] as String?,
      notifyNewOrders: json['notify_new_orders'] != false,
      notifyOwnerQuestions: json['notify_owner_questions'] != false,
      notifyLimit: json['notify_limit'] != false,
      notifyCourier: json['notify_courier'] != false,
      notifyAdPlan: json['notify_ad_plan'] != false,
      planExpiresAt: json['plan_expires_at'] is String ? DateTime.tryParse(json['plan_expires_at'] as String) : null,
    );
  }

  /// Fields the owner may write (the database only accepts these).
  static Map<String, dynamic> writeJson({
    required String name,
    required String businessType,
    required String replyLanguage,
    required List<String> orderFields,
    required double deliveryCharge,
    required List<String> paymentMethods,
    required String? officeOpen,
    required String? officeClose,
    String? contactPhone,
    String? address,
  }) {
    final phone = contactPhone?.trim() ?? '';
    final place = address?.trim() ?? '';
    return <String, dynamic>{
      'contact_phone': phone.isEmpty ? null : phone,
      'address': place.isEmpty ? null : place,
      'name': name.trim(),
      'business_type': businessType,
      'reply_language': replyLanguage,
      'order_fields': orderFields,
      'delivery_charge': deliveryCharge,
      'payment_methods': paymentMethods,
      'office_hours': (officeOpen == null || officeClose == null)
          ? null
          : <String, String>{'open': officeOpen, 'close': officeClose},
    };
  }
}

List<String> _stringList(Object? value) {
  if (value is List) return value.map((e) => e.toString()).toList();
  return const <String>[];
}
