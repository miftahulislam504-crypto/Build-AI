import 'package:build_ai/features/customers/domain/customer.dart';
import 'package:flutter_test/flutter_test.dart';

Map<String, dynamic> customerJson({
  String? name = 'Rahim Uddin',
  String? phone = '+8801712345678',
  bool caution = false,
  int orders = 3,
  num spent = 4200.5,
  String? lastOrder = '2026-11-18T06:00:00Z',
}) {
  return <String, dynamic>{
    'id': 'cu1',
    'shop_id': 's1',
    'name': name,
    'phone': phone,
    'address': 'Mirpur 10, Dhaka',
    'note': null,
    'caution': caution,
    'caution_note': caution ? 'Refused the last parcel' : null,
    'created_at': '2026-10-01T00:00:00Z',
    'orders_count': orders,
    'delivered_count': 2,
    'cancelled_count': 1,
    'returned_count': 0,
    'total_spent': spent,
    'last_order_at': lastOrder,
    'has_blocked_chat': false,
  };
}

void main() {
  group('Customer.fromJson', () {
    test('reads the overview row', () {
      final c = Customer.fromJson(customerJson(caution: true));
      expect(c.displayName, 'Rahim Uddin');
      expect(c.ordersCount, 3);
      expect(c.deliveredCount, 2);
      expect(c.cancelledCount, 1);
      expect(c.totalSpent, 4200.5);
      expect(c.caution, isTrue);
      expect(c.cautionNote, 'Refused the last parcel');
      expect(c.lastOrderAt, DateTime.utc(2026, 11, 18, 6));
      expect(c.hasBlockedChat, isFalse);
    });

    test('a customer who never ordered has no last order date', () {
      final c = Customer.fromJson(customerJson(orders: 0, spent: 0, lastOrder: null));
      expect(c.lastOrderAt, isNull);
      expect(c.totalSpent, 0);
    });

    test('displayName falls back to the phone, then to Customer', () {
      expect(Customer.fromJson(customerJson(name: null)).displayName, '+8801712345678');
      expect(Customer.fromJson(customerJson(name: ' ', phone: null)).displayName, 'Customer');
    });

    test('the column list names every field the model reads', () {
      for (final column in <String>[
        'caution_note', 'orders_count', 'delivered_count', 'cancelled_count', 'returned_count',
        'total_spent', 'last_order_at', 'has_blocked_chat',
      ]) {
        expect(Customer.columns, contains(column));
      }
    });
  });

  group('search', () {
    final c = Customer.fromJson(customerJson());

    test('by name, ignoring case', () {
      expect(c.matchesSearch('rahim'), isTrue);
      expect(c.matchesSearch('UDDIN'), isTrue);
      expect(c.matchesSearch('karim'), isFalse);
    });

    test('by phone, typed the local way or with spaces', () {
      expect(c.matchesSearch('01712345678'), isTrue);
      expect(c.matchesSearch('01712 345'), isTrue);
      expect(c.matchesSearch('+880 1712'), isTrue);
      expect(c.matchesSearch('01999'), isFalse);
    });

    test('empty search matches everyone', () {
      expect(c.matchesSearch(''), isTrue);
    });
  });

  group('customersToCsv', () {
    test('has a header and one row per customer', () {
      final csv = customersToCsv(<Customer>[
        Customer.fromJson(customerJson(caution: true)),
        Customer.fromJson(customerJson(name: 'Sumi, Dhaka', phone: null, orders: 0, spent: 0, lastOrder: null)),
      ]);
      final lines = csv.trim().split(RegExp(r'\r?\n'));
      expect(lines, hasLength(3));
      expect(lines.first, startsWith('name,phone,address,orders'));
      expect(lines[1], contains('Rahim Uddin'));
      expect(lines[1], contains('4200.50'));
      expect(lines[1], contains('yes'));
      expect(lines[2], contains('"Sumi, Dhaka"'), reason: 'a comma inside a value is quoted');
    });

    test('whole amounts have no decimals', () {
      final csv = customersToCsv(<Customer>[Customer.fromJson(customerJson(spent: 4200))]);
      expect(csv, contains(',4200,'));
      expect(csv, isNot(contains('4200.00')));
    });
  });
}
