import 'package:build_ai/features/billing/domain/plan_status.dart';
import 'package:build_ai/features/shop/domain/shop.dart';
import 'package:flutter_test/flutter_test.dart';

Shop _shop({String? planId, DateTime? planExpiresAt}) {
  return Shop(
    id: 's1',
    name: 'Test shop',
    businessType: null,
    timezone: 'Asia/Dhaka',
    replyLanguage: 'bn',
    orderFields: const <String>[],
    deliveryCharge: 0,
    paymentMethods: const <String>[],
    officeOpen: null,
    officeClose: null,
    planId: planId,
    aiState: 'off',
    planExpiresAt: planExpiresAt,
  );
}

void main() {
  final now = DateTime.utc(2026, 12, 10, 6);

  group('PlanStatus.of', () {
    test('no shop or no plan means none, and the banner asks for a plan', () {
      expect(PlanStatus.of(null, now).state, PlanState.none);
      final status = PlanStatus.of(_shop(), now);
      expect(status.state, PlanState.none);
      expect(status.planName, isNull);
      expect(status.needsAttention, isTrue);
      expect(status.banner?.action, 'See plans');
    });

    test('a plan with no end date is active and shows no banner', () {
      final status = PlanStatus.of(_shop(planId: 'growth'), now);
      expect(status.state, PlanState.active);
      expect(status.planName, 'Growth');
      expect(status.needsAttention, isFalse);
      expect(status.banner, isNull);
      expect(status.summary, 'Active');
    });

    test('more than 3 days left is active', () {
      final status = PlanStatus.of(_shop(planId: 'pro', planExpiresAt: now.add(const Duration(days: 10))), now);
      expect(status.state, PlanState.active);
      expect(status.banner, isNull);
      expect(status.summary, startsWith('Active until '));
    });

    test('3 days or less left is ending soon and offers to renew', () {
      final status = PlanStatus.of(_shop(planId: 'pro', planExpiresAt: now.add(const Duration(days: 2, hours: 5))), now);
      expect(status.state, PlanState.endingSoon);
      expect(status.needsAttention, isTrue);
      expect(status.banner?.action, 'Renew');
      expect(status.summary, startsWith('Ends on '));
    });

    test('a passed end date is ended and offers to renew', () {
      final status = PlanStatus.of(_shop(planId: 'starter', planExpiresAt: now.subtract(const Duration(hours: 1))), now);
      expect(status.state, PlanState.ended);
      expect(status.banner?.action, 'Renew');
      expect(status.summary, startsWith('Ended on '));
    });
  });

  test('planLabel capitalises the first letter only', () {
    expect(PlanStatus.planLabel('growth'), 'Growth');
    expect(PlanStatus.planLabel('Scale'), 'Scale');
    expect(PlanStatus.planLabel(''), '');
  });
}
