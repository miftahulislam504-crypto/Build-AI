/// Models for the courier screens (Phase 7). The server decides what is shown for each courier; the app
/// only draws it. A courier's login never comes back from the server, only its settings.

class CourierException implements Exception {
  CourierException(this.message, {this.ambiguous = false});

  /// A text the owner can read.
  final String message;

  /// A booking may have reached the courier even though no answer came back. The owner is told to check
  /// the courier's panel first.
  final bool ambiguous;

  @override
  String toString() => message;
}

/// One login field of a courier (for example "API key").
class CourierField {
  const CourierField({required this.key, required this.label, required this.secret});

  final String key;
  final String label;
  final bool secret;

  factory CourierField.fromJson(Map<String, dynamic> json) {
    return CourierField(
      key: (json['key'] as String?) ?? '',
      label: (json['label'] as String?) ?? '',
      secret: json['secret'] != false,
    );
  }
}

/// What the app needs to know about a courier before connecting it.
class CourierProviderInfo {
  const CourierProviderInfo({
    required this.provider,
    required this.name,
    required this.fields,
    required this.hasSandbox,
    required this.needsStore,
    required this.areas,
    required this.canCancel,
    this.note,
  });

  /// steadfast, pathao, redx, paperfly or carrybee.
  final String provider;
  final String name;
  final List<CourierField> fields;
  final bool hasSandbox;
  final bool needsStore;

  /// none, optional or required.
  final String areas;
  final bool canCancel;
  final String? note;

  bool get needsArea => areas == 'required';
  bool get hasAreas => areas != 'none';

  factory CourierProviderInfo.fromJson(Map<String, dynamic> json) {
    final fields = json['fields'];
    return CourierProviderInfo(
      provider: (json['provider'] as String?) ?? '',
      name: (json['name'] as String?) ?? '',
      fields: fields is List
          ? fields.whereType<Map>().map((f) => CourierField.fromJson(Map<String, dynamic>.from(f))).toList()
          : const <CourierField>[],
      hasSandbox: json['hasSandbox'] == true,
      needsStore: json['needsStore'] == true,
      areas: (json['areas'] as String?) ?? 'none',
      canCancel: json['canCancel'] == true,
      note: json['note'] as String?,
    );
  }
}

/// A connected courier of the shop. No login in it.
class CourierAccount {
  const CourierAccount({
    required this.provider,
    required this.needsReconnect,
    required this.sandbox,
    required this.verified,
    required this.storeId,
    required this.storeName,
    required this.defaultWeightGrams,
    required this.lastError,
  });

  final String provider;
  final bool needsReconnect;
  final bool sandbox;

  /// False when the courier cannot test a login (Paperfly): it is checked at the first booking.
  final bool verified;
  final String? storeId;
  final String? storeName;
  final int defaultWeightGrams;
  final String? lastError;

  bool get usable => !needsReconnect;

  factory CourierAccount.fromJson(Map<String, dynamic> json) {
    return CourierAccount(
      provider: (json['provider'] as String?) ?? '',
      needsReconnect: json['status'] == 'needs_reconnect',
      sandbox: json['sandbox'] == true,
      verified: json['verified'] != false,
      storeId: json['store_id'] as String?,
      storeName: json['store_name'] as String?,
      defaultWeightGrams: (json['default_weight_grams'] as num?)?.toInt() ?? 500,
      lastError: json['last_error'] as String?,
    );
  }
}

/// All five couriers and the ones this shop connected.
class CourierDirectory {
  const CourierDirectory({required this.providers, required this.accounts});

  final List<CourierProviderInfo> providers;
  final List<CourierAccount> accounts;

  CourierAccount? accountOf(String provider) {
    for (final a in accounts) {
      if (a.provider == provider) return a;
    }
    return null;
  }

  CourierProviderInfo? infoOf(String provider) {
    for (final p in providers) {
      if (p.provider == provider) return p;
    }
    return null;
  }

  /// Couriers that can take a parcel right now.
  List<CourierProviderInfo> get bookable => <CourierProviderInfo>[
        for (final p in providers)
          if (accountOf(p.provider)?.usable ?? false) p,
      ];

  static String nameOf(String provider) {
    switch (provider) {
      case 'steadfast':
        return 'Steadfast';
      case 'pathao':
        return 'Pathao';
      case 'redx':
        return 'RedX';
      case 'paperfly':
        return 'Paperfly';
      case 'carrybee':
        return 'CarryBee';
      default:
        return provider;
    }
  }
}

class CourierStore {
  const CourierStore({required this.id, required this.name, this.address});

  final String id;
  final String name;
  final String? address;

  factory CourierStore.fromJson(Map<String, dynamic> json) {
    return CourierStore(
      id: (json['id'] ?? '').toString(),
      name: (json['name'] as String?) ?? '',
      address: json['address'] as String?,
    );
  }
}

/// One place from a courier's list (a Pathao city, zone or area, or a RedX area).
class CourierArea {
  const CourierArea({required this.id, required this.name, required this.level, this.detail});

  final int id;
  final String name;

  /// city, zone or area.
  final String level;
  final String? detail;

  factory CourierArea.fromJson(Map<String, dynamic> json) {
    return CourierArea(
      id: (json['id'] as num?)?.toInt() ?? 0,
      name: (json['name'] as String?) ?? '',
      level: (json['level'] as String?) ?? 'area',
      detail: json['detail'] as String?,
    );
  }
}

/// The delivery place chosen for a parcel. Pathao: city, zone and area (all optional). RedX: the area.
class ParcelArea {
  const ParcelArea({this.cityId, this.zoneId, this.areaId, this.areaName});

  final int? cityId;
  final int? zoneId;
  final int? areaId;
  final String? areaName;

  bool get isEmpty => cityId == null && zoneId == null && areaId == null;

  Map<String, dynamic> toJson() => <String, dynamic>{
        if (cityId != null) 'city_id': cityId,
        if (zoneId != null) 'zone_id': zoneId,
        if (areaId != null) 'area_id': areaId,
        if (areaName != null) 'area_name': areaName,
      };
}

class ConnectOutcome {
  const ConnectOutcome({required this.account, required this.stores, required this.needsStore, this.message});

  final CourierAccount account;
  final List<CourierStore> stores;
  final bool needsStore;
  final String? message;
}

class BookOutcome {
  const BookOutcome({required this.trackingCode, required this.status});

  final String trackingCode;
  final String? status;
}

class CancelOutcome {
  const CancelOutcome({required this.cleared, required this.message});

  /// The parcel was taken off the order (it is Confirmed again).
  final bool cleared;
  final String message;
}
