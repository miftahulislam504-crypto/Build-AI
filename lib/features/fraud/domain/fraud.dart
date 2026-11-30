/// How the fraud network sees a phone number. Numbers and a flag only: the network never says who
/// reported, what the name or address was, or which order.
enum FraudLevel {
  /// Nobody has reported this number yet. That is not the same as a clean record.
  unknown,

  /// Some parcels were reported, but not enough to flag.
  history,

  /// Several cancelled parcels. A warning for the owner, never a block.
  flagged;

  static FraudLevel parse(Object? value) {
    return switch (value) {
      'flagged' => FraudLevel.flagged,
      'history' => FraudLevel.history,
      _ => FraudLevel.unknown,
    };
  }
}

/// The answer to a manual check (the `fraud` Edge Function, action `check`).
class FraudCheck {
  const FraudCheck({
    required this.phone,
    required this.delivered,
    required this.cancelled,
    required this.returned,
    required this.flagged,
    required this.level,
    required this.lookupsLeft,
    required this.lookupsLimit,
  });

  /// The normalized number, like +8801712345678.
  final String phone;
  final int delivered;
  final int cancelled;
  final int returned;
  final bool flagged;
  final FraudLevel level;

  /// Manual checks left today (the AI agent's own checks do not use them).
  final int lookupsLeft;
  final int lookupsLimit;

  int get total => delivered + cancelled + returned;

  factory FraudCheck.fromJson(Map<String, dynamic> json) {
    int whole(Object? v) => (v as num?)?.toInt() ?? 0;
    final flagged = json['flagged'] == true;
    return FraudCheck(
      phone: (json['phone'] as String?) ?? '',
      delivered: whole(json['delivered']),
      cancelled: whole(json['cancelled']),
      returned: whole(json['returned']),
      flagged: flagged,
      level: flagged ? FraudLevel.flagged : FraudLevel.parse(json['level']),
      lookupsLeft: whole(json['lookups_left']),
      lookupsLimit: whole(json['lookups_limit']),
    );
  }
}

/// How many manual checks are left today.
class FraudStatus {
  const FraudStatus({required this.lookupsLeft, required this.lookupsLimit});

  final int lookupsLeft;
  final int lookupsLimit;

  factory FraudStatus.fromJson(Map<String, dynamic> json) {
    int whole(Object? v) => (v as num?)?.toInt() ?? 0;
    return FraudStatus(lookupsLeft: whole(json['lookups_left']), lookupsLimit: whole(json['lookups_limit']));
  }
}

/// What the network knows about one of the shop's own customers (a row of customer_network_flags).
class NetworkInfo {
  const NetworkInfo({
    required this.customerId,
    required this.delivered,
    required this.cancelled,
    required this.returned,
    required this.flagged,
  });

  final String customerId;
  final int delivered;
  final int cancelled;
  final int returned;
  final bool flagged;

  factory NetworkInfo.fromJson(Map<String, dynamic> json) {
    int whole(Object? v) => (v as num?)?.toInt() ?? 0;
    return NetworkInfo(
      customerId: json['customer_id'] as String,
      delivered: whole(json['delivered']),
      cancelled: whole(json['cancelled']),
      returned: whole(json['returned']),
      flagged: json['flagged'] == true,
    );
  }
}

class FraudException implements Exception {
  FraudException(this.message);

  /// A text the owner can read.
  final String message;

  @override
  String toString() => message;
}
