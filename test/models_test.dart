import 'package:build_ai/core/constants/business_types.dart';
import 'package:build_ai/features/inventory/domain/item.dart';
import 'package:build_ai/features/knowledge/domain/knowledge_entry.dart';
import 'package:build_ai/features/shop/domain/shop.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('Item', () {
    test('reads a full database row', () {
      final item = Item.fromJson(<String, dynamic>{
        'id': 'i1',
        'shop_id': 's1',
        'name': 'Cotton Panjabi',
        'type': 'product',
        'category': 'Fashion',
        'price': 1250,
        'stock': 4,
        'images': <String>['s1/i1/a.jpg'],
        'attributes': <String, dynamic>{'color': 'White'},
        'variants': <Map<String, dynamic>>[
          <String, dynamic>{'name': 'M', 'price': 1250.5, 'stock': 2},
          <String, dynamic>{'name': 'L'},
        ],
        'is_active': false,
        'source': 'csv',
        'external_id': 'P-1',
      });
      expect(item.price, 1250.0);
      expect(item.stock, 4);
      expect(item.images, <String>['s1/i1/a.jpg']);
      expect(item.variants.length, 2);
      expect(item.variants.first.price, 1250.5);
      expect(item.variants.last.stock, isNull);
      expect(item.isActive, isFalse);
      expect(item.externalId, 'P-1');
    });

    test('is tolerant of the short rows the search function returns', () {
      final item = Item.fromJson(<String, dynamic>{'id': 'i1', 'name': 'Hat', 'price': 5});
      expect(item.shopId, '');
      expect(item.stock, isNull);
      expect(item.images, isEmpty);
      expect(item.isActive, isTrue);
    });

    test('ItemInput never sends cost price, ids or embedding fields', () {
      const input = ItemInput(
        name: '  Hat ',
        type: 'product',
        description: '  ',
        category: 'Caps',
        price: 200,
        stock: null,
        images: <String>[],
        variants: <ItemVariant>[ItemVariant(name: 'M', price: 210)],
        isActive: true,
      );
      final json = input.toJson();
      expect(json['name'], 'Hat');
      expect(json['description'], isNull);
      expect(json['stock'], isNull);
      expect(json.keys, isNot(contains('cost_price')));
      expect(json.keys, isNot(contains('embedding')));
      expect(json.keys, isNot(contains('id')));
      expect(json['variants'], <Map<String, dynamic>>[
        <String, dynamic>{'name': 'M', 'price': 210.0},
      ]);
    });
  });

  group('Shop', () {
    test('reads office hours and defaults', () {
      final shop = Shop.fromJson(<String, dynamic>{
        'id': 's1',
        'name': 'My Shop',
        'office_hours': <String, dynamic>{'open': '09:00', 'close': '21:30'},
        'order_fields': <String>['name', 'phone'],
        'payment_methods': <String>['cod', 'bkash'],
      });
      expect(shop.officeOpen, '09:00');
      expect(shop.officeClose, '21:30');
      expect(shop.replyLanguage, 'bn');
      expect(shop.timezone, 'Asia/Dhaka');
      expect(shop.deliveryCharge, 0);
      expect(shop.planId, isNull);
    });

    test('writeJson only contains fields the owner may write', () {
      final json = Shop.writeJson(
        name: ' My Shop ',
        businessType: 'fashion',
        replyLanguage: 'both',
        orderFields: const <String>['name', 'phone', 'address'],
        deliveryCharge: 60,
        paymentMethods: const <String>['cod'],
        officeOpen: null,
        officeClose: null,
      );
      expect(json['name'], 'My Shop');
      expect(json['office_hours'], isNull);
      expect(json.keys, isNot(contains('plan_id')));
      expect(json.keys, isNot(contains('ai_state')));
      expect(json.keys, isNot(contains('owner_id')));
    });

    test('invoice contact details are written trimmed, and blank means null', () {
      Map<String, dynamic> write({String? phone, String? address}) => Shop.writeJson(
            name: 'My Shop',
            businessType: 'fashion',
            replyLanguage: 'bn',
            orderFields: const <String>['name'],
            deliveryCharge: 0,
            paymentMethods: const <String>[],
            officeOpen: null,
            officeClose: null,
            contactPhone: phone,
            address: address,
          );
      expect(write(phone: ' 01711111111 ', address: ' Dhanmondi ')['contact_phone'], '01711111111');
      expect(write(phone: ' 01711111111 ', address: ' Dhanmondi ')['address'], 'Dhanmondi');
      expect(write(phone: '  ', address: null)['contact_phone'], isNull);
      expect(write(phone: null, address: '')['address'], isNull);
    });

    test('email alerts are on unless the row says off, and cannot be set through writeJson', () {
      final base = <String, dynamic>{'id': 's1', 'name': 'My Shop'};
      final defaults = Shop.fromJson(base);
      expect(defaults.notifyNewOrders, isTrue);
      expect(defaults.notifyOwnerQuestions, isTrue);
      expect(defaults.notifyLimit, isTrue);
      expect(defaults.notifyCourier, isTrue);
      expect(defaults.notifyAdPlan, isTrue);
      final off = Shop.fromJson(<String, dynamic>{...base, 'notify_new_orders': false});
      expect(off.notifyNewOrders, isFalse);
      expect(off.notifyLimit, isTrue);
      expect(Shop.fromJson(<String, dynamic>{...base, 'notify_courier': false}).notifyCourier, isFalse);
      expect(Shop.fromJson(<String, dynamic>{...base, 'notify_ad_plan': false}).notifyAdPlan, isFalse);
    });
  });

  test('KnowledgeEntry reads the database row', () {
    final entry = KnowledgeEntry.fromJson(<String, dynamic>{
      'id': 'k1',
      'shop_id': 's1',
      'question': 'Return policy?',
      'answer': '7 days',
    });
    expect(entry.approved, isTrue);
    expect(entry.source, 'owner');
  });

  group('business types', () {
    test('ids are unique and every order field has a label', () {
      final ids = BusinessTypes.all.map((t) => t.id).toList();
      expect(ids.toSet().length, ids.length);
      for (final type in BusinessTypes.all) {
        for (final field in type.orderFields) {
          expect(OrderFieldLabels.labels.containsKey(field), isTrue, reason: '$field in ${type.id}');
        }
      }
    });

    test('fashion asks for size and colour, services ask for date and time', () {
      expect(BusinessTypes.byId('fashion').orderFields, containsAll(<String>['size', 'color']));
      expect(BusinessTypes.byId('services').orderFields, containsAll(<String>['date', 'time']));
      expect(BusinessTypes.byId('electronics').orderFields, <String>['name', 'phone', 'address']);
    });

    test('unknown ids fall back to other', () {
      expect(BusinessTypes.byId(null).id, 'other');
      expect(BusinessTypes.byId('nope').id, 'other');
    });

    test('payment and language labels are readable', () {
      expect(PaymentMethods.label('cod'), 'Cash on delivery');
      expect(ReplyLanguages.label('both'), contains('Bengali'));
    });
  });
}
