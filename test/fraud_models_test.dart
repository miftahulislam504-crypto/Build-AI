import 'package:build_ai/features/customers/domain/customer.dart';
import 'package:build_ai/features/fraud/domain/fraud.dart';
import 'package:flutter_test/flutter_test.dart';

import 'customer_models_test.dart' show customerJson;

void main() {
  group('FraudCheck.fromJson', () {
    test('reads the numbers, the flag and the lookups left', () {
      final c = FraudCheck.fromJson(<String, dynamic>{
        'phone': '+8801712345678',
        'delivered': 4,
        'cancelled': 2,
        'returned': 1,
        'flagged': true,
        'level': 'flagged',
        'lookups_left': 27,
        'lookups_limit': 30,
      });
      expect(c.phone, '+8801712345678');
      expect(c.delivered, 4);
      expect(c.cancelled, 2);
      expect(c.returned, 1);
      expect(c.total, 7);
      expect(c.flagged, isTrue);
      expect(c.level, FraudLevel.flagged);
      expect(c.lookupsLeft, 27);
      expect(c.lookupsLimit, 30);
    });

    test('a flagged answer is always shown as flagged, whatever the level text says', () {
      final c = FraudCheck.fromJson(<String, dynamic>{'phone': '+8801712345678', 'flagged': true, 'level': 'history'});
      expect(c.level, FraudLevel.flagged);
    });

    test('missing or odd values become zeros, never an error', () {
      final c = FraudCheck.fromJson(<String, dynamic>{'phone': '+8801712345678', 'delivered': null, 'cancelled': 'x'});
      expect(c.delivered, 0);
      expect(c.cancelled, 0);
      expect(c.level, FraudLevel.unknown);
      expect(c.flagged, isFalse);
    });
  });

  test('FraudLevel.parse knows three levels and falls back to unknown', () {
    expect(FraudLevel.parse('flagged'), FraudLevel.flagged);
    expect(FraudLevel.parse('history'), FraudLevel.history);
    expect(FraudLevel.parse('unknown'), FraudLevel.unknown);
    expect(FraudLevel.parse(null), FraudLevel.unknown);
    expect(FraudLevel.parse('clean'), FraudLevel.unknown);
  });

  test('FraudStatus reads the lookups left', () {
    final s = FraudStatus.fromJson(<String, dynamic>{'lookups_left': 12, 'lookups_limit': 30});
    expect(s.lookupsLeft, 12);
    expect(s.lookupsLimit, 30);
  });

  test('NetworkInfo reads a customer_network_flags row', () {
    final info = NetworkInfo.fromJson(<String, dynamic>{
      'customer_id': 'cu1',
      'delivered': 1,
      'cancelled': 3,
      'returned': 0,
      'flagged': true,
    });
    expect(info.customerId, 'cu1');
    expect(info.cancelled, 3);
    expect(info.flagged, isTrue);
  });

  group('Customer and the network', () {
    test('a customer starts without a network flag', () {
      final c = Customer.fromJson(customerJson());
      expect(c.networkFlagged, isFalse);
      expect(c.needsCaution, isFalse);
    });

    test('withNetwork adds the flag and keeps everything else', () {
      final base = Customer.fromJson(customerJson(caution: false));
      final flagged = base.withNetwork(
        const NetworkInfo(customerId: 'cu1', delivered: 1, cancelled: 2, returned: 0, flagged: true),
      );
      expect(flagged.networkFlagged, isTrue);
      expect(flagged.networkCancelled, 2);
      expect(flagged.networkDelivered, 1);
      expect(flagged.needsCaution, isTrue);
      // The owner's own caution mark is separate and untouched.
      expect(flagged.caution, isFalse);
      expect(flagged.id, base.id);
      expect(flagged.name, base.name);
      expect(flagged.phone, base.phone);
      expect(flagged.ordersCount, base.ordersCount);
      expect(flagged.totalSpent, base.totalSpent);
      expect(flagged.lastOrderAt, base.lastOrderAt);
    });

    test('some network history without a flag is not a caution', () {
      final c = Customer.fromJson(customerJson()).withNetwork(
        const NetworkInfo(customerId: 'cu1', delivered: 5, cancelled: 1, returned: 0, flagged: false),
      );
      expect(c.networkFlagged, isFalse);
      expect(c.needsCaution, isFalse);
    });

    test('the owner caution still counts when the network says nothing', () {
      expect(Customer.fromJson(customerJson(caution: true)).needsCaution, isTrue);
    });
  });

  test('FraudException prints its message', () {
    expect(FraudException('Try again.').toString(), 'Try again.');
  });
}
