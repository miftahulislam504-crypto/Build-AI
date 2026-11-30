import 'package:build_ai/features/couriers/label/label_data.dart';
import 'package:build_ai/features/orders/domain/order.dart';
import 'package:flutter_test/flutter_test.dart';

Order parcelOrder({double? cod = 2500, int? weight = 500, Map<String, dynamic> extra = const <String, dynamic>{}}) {
  return Order.fromJson(<String, dynamic>{
    'id': 'o1',
    'shop_id': 's1',
    'order_no': 12,
    'customer_name': ' Karim Rahman ',
    'customer_phone': '01811223344',
    'customer_address': 'House 5, Road 3, Banani, Dhaka',
    'lines': <Map<String, dynamic>>[
      <String, dynamic>{'name': 'Cotton Panjabi', 'variant': 'M', 'quantity': 2, 'unit_price': 1200},
      <String, dynamic>{'name': 'Gift wrap', 'variant': null, 'quantity': 1, 'unit_price': 50},
    ],
    'subtotal': 2450,
    'delivery_charge': 50,
    'discount': 0,
    'total': 2500,
    'source': 'messenger',
    'status': 'booked',
    'created_at': '2026-11-23T04:30:00Z',
    'courier_provider': 'carrybee',
    'courier_consignment_id': 'FX1212124433',
    'courier_tracking_code': null,
    'courier_cod': cod,
    'courier_weight_grams': weight,
    ...extra,
  });
}

void main() {
  group('ParcelLabelData', () {
    test('is made from the order, so a label can be printed again without asking the courier', () {
      final data = ParcelLabelData.fromOrder(parcelOrder(), shopName: 'Rahim Fashion');
      expect(data.shopName, 'Rahim Fashion');
      expect(data.courierName, 'CarryBee');
      expect(data.orderNo, 12);
      expect(data.customerName, 'Karim Rahman');
      expect(data.customerPhone, '01811223344');
      expect(data.itemsText, '2 x Cotton Panjabi (M), 1 x Gift wrap');
      expect(data.fileName, 'label-order-12.pdf');
    });

    test('the QR code holds the tracking code, or the courier parcel id when there is none', () {
      expect(ParcelLabelData.fromOrder(parcelOrder(), shopName: 'S').qrText, 'FX1212124433');
      final withCode = parcelOrder(extra: <String, dynamic>{'courier_tracking_code': '15BAEB8A'});
      expect(ParcelLabelData.fromOrder(withCode, shopName: 'S').qrText, '15BAEB8A');
    });

    test('says what the rider collects, or that nothing is collected', () {
      expect(ParcelLabelData.fromOrder(parcelOrder(), shopName: 'S').codLine, 'Collect \u09F32500');
      expect(ParcelLabelData.fromOrder(parcelOrder(cod: 0), shopName: 'S').codLine, 'Paid. Collect nothing');
      expect(ParcelLabelData.fromOrder(parcelOrder(cod: null), shopName: 'S').codLine, isEmpty);
    });

    test('shows the weight in kilograms', () {
      expect(ParcelLabelData.fromOrder(parcelOrder(weight: 500), shopName: 'S').weightLine, 'Weight 0.5 kg');
      expect(ParcelLabelData.fromOrder(parcelOrder(weight: 1200), shopName: 'S').weightLine, 'Weight 1.2 kg');
      expect(ParcelLabelData.fromOrder(parcelOrder(weight: 2000), shopName: 'S').weightLine, 'Weight 2 kg');
      expect(ParcelLabelData.fromOrder(parcelOrder(weight: null), shopName: 'S').weightLine, isEmpty);
    });

    test('an order without a parcel has no label', () {
      final plain = Order.fromJson(<String, dynamic>{
        'id': 'o2',
        'shop_id': 's1',
        'order_no': 3,
        'source': 'manual',
        'status': 'confirmed',
        'created_at': '2026-11-23T04:30:00Z',
      });
      expect(() => ParcelLabelData.fromOrder(plain, shopName: 'S'), throwsStateError);
    });
  });
}
