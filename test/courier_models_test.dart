import 'package:build_ai/features/couriers/domain/courier.dart';
import 'package:build_ai/features/orders/domain/order.dart';
import 'package:flutter_test/flutter_test.dart';

Map<String, dynamic> providerJson(String provider, {String areas = 'none', bool needsStore = false, bool sandbox = false}) {
  return <String, dynamic>{
    'provider': provider,
    'name': CourierDirectory.nameOf(provider),
    'fields': <Map<String, dynamic>>[
      <String, dynamic>{'key': 'api_key', 'label': 'API key', 'secret': true},
      <String, dynamic>{'key': 'store_name', 'label': 'Store name', 'secret': false},
    ],
    'hasSandbox': sandbox,
    'needsStore': needsStore,
    'areas': areas,
    'canCancel': provider != 'steadfast',
    'note': provider == 'steadfast' ? 'No test server.' : null,
  };
}

Map<String, dynamic> accountJson(String provider, {String status = 'connected', String? storeId, bool sandbox = false}) {
  return <String, dynamic>{
    'provider': provider,
    'status': status,
    'sandbox': sandbox,
    'verified': provider != 'paperfly',
    'label': null,
    'store_id': storeId,
    'store_name': storeId == null ? null : 'Main store',
    'default_weight_grams': 700,
    'last_error': status == 'needs_reconnect' ? 'Login not accepted.' : null,
  };
}

Map<String, dynamic> orderRow({Map<String, dynamic> extra = const <String, dynamic>{}}) {
  return <String, dynamic>{
    'id': 'o1',
    'shop_id': 's1',
    'order_no': 12,
    'customer_name': 'Karim Rahman',
    'customer_phone': '+8801811223344',
    'customer_address': 'House 5, Road 3, Banani, Dhaka',
    'lines': <Map<String, dynamic>>[
      <String, dynamic>{'name': 'Cotton Panjabi', 'variant': 'M', 'quantity': 2, 'unit_price': 1200},
    ],
    'subtotal': 2400,
    'delivery_charge': 100,
    'discount': 0,
    'total': 2500,
    'source': 'messenger',
    'status': 'booked',
    'created_at': '2026-11-23T04:30:00Z',
    ...extra,
  };
}

void main() {
  group('courier catalog', () {
    test('reads the fields the server sends for each courier', () {
      final info = CourierProviderInfo.fromJson(providerJson('redx', areas: 'required', needsStore: true, sandbox: true));
      expect(info.name, 'RedX');
      expect(info.needsStore, isTrue);
      expect(info.hasSandbox, isTrue);
      expect(info.needsArea, isTrue);
      expect(info.hasAreas, isTrue);
      expect(info.fields.map((f) => f.key), <String>['api_key', 'store_name']);
      expect(info.fields.first.secret, isTrue);
      expect(info.fields.last.secret, isFalse);
    });

    test('a courier without areas or a store asks for neither', () {
      final info = CourierProviderInfo.fromJson(providerJson('steadfast'));
      expect(info.hasAreas, isFalse);
      expect(info.needsArea, isFalse);
      expect(info.needsStore, isFalse);
      expect(info.canCancel, isFalse);
      expect(info.note, 'No test server.');
    });

    test('names the five couriers as people write them', () {
      expect(CourierDirectory.nameOf('steadfast'), 'Steadfast');
      expect(CourierDirectory.nameOf('pathao'), 'Pathao');
      expect(CourierDirectory.nameOf('redx'), 'RedX');
      expect(CourierDirectory.nameOf('paperfly'), 'Paperfly');
      expect(CourierDirectory.nameOf('carrybee'), 'CarryBee');
    });
  });

  group('courier accounts', () {
    test('reads the settings and never expects a login', () {
      final account = CourierAccount.fromJson(accountJson('pathao', storeId: '149049', sandbox: true));
      expect(account.usable, isTrue);
      expect(account.sandbox, isTrue);
      expect(account.storeName, 'Main store');
      expect(account.defaultWeightGrams, 700);
      expect(account.lastError, isNull);
    });

    test('a login that stopped working is not usable, and Paperfly is not verified', () {
      final broken = CourierAccount.fromJson(accountJson('steadfast', status: 'needs_reconnect'));
      expect(broken.needsReconnect, isTrue);
      expect(broken.usable, isFalse);
      expect(broken.lastError, 'Login not accepted.');
      expect(CourierAccount.fromJson(accountJson('paperfly')).verified, isFalse);
    });

    test('only connected, working couriers can take a parcel', () {
      final directory = CourierDirectory(
        providers: <CourierProviderInfo>[
          for (final p in <String>['steadfast', 'pathao', 'redx']) CourierProviderInfo.fromJson(providerJson(p)),
        ],
        accounts: <CourierAccount>[
          CourierAccount.fromJson(accountJson('steadfast')),
          CourierAccount.fromJson(accountJson('pathao', status: 'needs_reconnect')),
        ],
      );
      expect(directory.bookable.map((p) => p.provider), <String>['steadfast']);
      expect(directory.accountOf('redx'), isNull);
      expect(directory.infoOf('pathao')?.name, 'Pathao');
      expect(directory.infoOf('unknown'), isNull);
    });
  });

  group('delivery area', () {
    test('is sent with only what was chosen', () {
      expect(const ParcelArea().isEmpty, isTrue);
      expect(const ParcelArea().toJson(), isEmpty);
      const area = ParcelArea(cityId: 1, zoneId: 298, areaId: 10, areaName: 'Road 02');
      expect(area.isEmpty, isFalse);
      expect(area.toJson(), <String, dynamic>{'city_id': 1, 'zone_id': 298, 'area_id': 10, 'area_name': 'Road 02'});
      expect(const ParcelArea(cityId: 1).toJson(), <String, dynamic>{'city_id': 1});
    });

    test('a place from a courier list is read with its level', () {
      final place = CourierArea.fromJson(<String, dynamic>{'id': 7, 'name': 'Banani', 'level': 'area', 'detail': '1213, Dhaka'});
      expect(place.id, 7);
      expect(place.level, 'area');
      expect(place.detail, '1213, Dhaka');
    });
  });

  group('order with a parcel', () {
    test('an order without a parcel has none of the courier fields', () {
      final order = Order.fromJson(orderRow(extra: <String, dynamic>{'status': 'confirmed'}));
      expect(order.hasParcel, isFalse);
      expect(order.isBooking, isFalse);
      expect(order.parcelCode, isNull);
      expect(order.courierProvider, isNull);
    });

    test('reads the parcel columns', () {
      final order = Order.fromJson(orderRow(extra: <String, dynamic>{
        'courier_provider': 'steadfast',
        'courier_consignment_id': '1424107',
        'courier_tracking_code': '15BAEB8A',
        'courier_status': 'in_review',
        'courier_status_label': 'In review at Steadfast',
        'courier_cod': 2500,
        'courier_weight_grams': 500,
        'courier_booked_at': '2026-11-23T05:00:00Z',
        'courier_synced_at': '2026-11-23T05:30:00Z',
      }));
      expect(order.hasParcel, isTrue);
      expect(order.parcelCode, '15BAEB8A');
      expect(order.courierProvider, 'steadfast');
      expect(order.courierStatusLabel, 'In review at Steadfast');
      expect(order.courierCod, 2500);
      expect(order.courierWeightGrams, 500);
      expect(order.courierBookedAt, DateTime.utc(2026, 11, 23, 5));
      expect(order.courierSyncedAt, DateTime.utc(2026, 11, 23, 5, 30));
    });

    test('the code falls back to the courier parcel id', () {
      final order = Order.fromJson(orderRow(extra: <String, dynamic>{'courier_consignment_id': 'DL121224VS8TTJ'}));
      expect(order.parcelCode, 'DL121224VS8TTJ');
    });

    test('a booking that is running or was cut off shows as booking, not as a parcel', () {
      final order = Order.fromJson(orderRow(extra: <String, dynamic>{
        'status': 'confirmed',
        'courier_provider': 'redx',
        'courier_status': 'booking',
        'courier_status_label': 'Booking',
      }));
      expect(order.isBooking, isTrue);
      expect(order.hasParcel, isFalse);
    });

    test('courier history lines have a title', () {
      final event = OrderEvent.fromJson(<String, dynamic>{
        'id': 'e1',
        'kind': 'courier',
        'from_status': null,
        'to_status': null,
        'note': 'Booked with Steadfast. Tracking: 15BAEB8A.',
        'created_at': '2026-11-23T05:00:00Z',
      });
      expect(event.title, 'Courier');
    });
  });
}
