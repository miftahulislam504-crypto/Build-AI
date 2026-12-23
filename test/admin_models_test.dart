import 'package:build_ai/features/admin/domain/admin.dart';
import 'package:build_ai/features/admin/presentation/admin_widgets.dart';
import 'package:build_ai/features/shop/domain/shop.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('groupDigits and taka format whole numbers', () {
    expect(groupDigits(0), '0');
    expect(groupDigits(999), '999');
    expect(groupDigits(1199), '1,199');
    expect(groupDigits(1234567), '1,234,567');
    expect(groupDigits(-2500), '-2,500');
    expect(taka(2799), '\u09F32,799');
  });

  test('AdminPayment reads the server answer', () {
    final payment = AdminPayment.fromJson(<String, dynamic>{
      'id': 'p1',
      'shopName': 'Rahim Store',
      'kind': 'plan',
      'productName': 'Growth',
      'amountBdt': 1199,
      'trxId': '9G4HAB12CD',
      'senderPhone': '+8801711223344',
      'status': 'pending',
      'verifiedBy': null,
      'note': 'The bKash message matches (Tk 1199, TrxID 9G4HAB12CD). Safe to approve.',
      'createdAt': '2026-11-28T06:00:00.000Z',
    });
    expect(payment.amountBdt, 1199);
    expect(payment.status, 'pending');
    expect(payment.verifiedBy, isNull);
    expect(payment.note, contains('Safe to approve'));
    expect(payment.createdAt, DateTime.utc(2026, 11, 28, 6));
  });

  test('AdminShopDetail reads the billing block, usage, grants and payments', () {
    final detail = AdminShopDetail.fromJson(<String, dynamic>{
      'ownerEmail': 'owner@example.com',
      'billing': <String, dynamic>{
        'shopId': 's1',
        'shopName': 'Rahim Store',
        'planId': 'growth',
        'planName': 'Growth',
        'planExpiresAt': '2026-12-28T06:00:00.000Z',
        'aiState': 'active',
        'extraMessages': 300,
      },
      'usage': <dynamic>[
        <String, dynamic>{'day': '2026-11-27', 'aiReplies': 40, 'creditReplies': 2},
      ],
      'grants': <dynamic>[
        <String, dynamic>{'kind': 'purchase', 'planId': 'growth', 'endsAt': '2026-12-28T06:00:00.000Z', 'createdAt': '2026-11-28T06:00:00.000Z'},
      ],
      'payments': <dynamic>[],
    });
    expect(detail.shopName, 'Rahim Store');
    expect(detail.extraMessages, 300);
    expect(detail.planExpiresAt, DateTime.utc(2026, 12, 28, 6));
    expect(detail.usage.single.creditReplies, 2);
    expect(detail.grants.single.kind, 'purchase');
    expect(detail.payments, isEmpty);
  });

  test('AdminRun carries tools and checks, never message text', () {
    final run = AdminRun.fromJson(<String, dynamic>{
      'id': 'r1',
      'shopId': 's1',
      'channel': 'messenger',
      'status': 'error',
      'llmCalls': 2,
      'inputTokens': 900,
      'outputTokens': 80,
      'tools': <dynamic>['search_items', 'submit_order'],
      'guardFailures': <dynamic>['price'],
      'latencyMs': null,
    });
    expect(run.tools, <String>['search_items', 'submit_order']);
    expect(run.guardFailures, <String>['price']);
    expect(run.latencyMs, isNull);
  });

  test('Shop reads when the plan ends', () {
    final shop = Shop.fromJson(<String, dynamic>{
      'id': 's1',
      'name': 'Rahim Store',
      'plan_id': 'growth',
      'plan_expires_at': '2026-12-28T06:00:00.000Z',
    });
    expect(shop.planExpiresAt, DateTime.utc(2026, 12, 28, 6));
    final bare = Shop.fromJson(<String, dynamic>{'id': 's2', 'name': 'No plan'});
    expect(bare.planExpiresAt, isNull);
  });

  test('AdminHealth keeps "checks could not run" apart from "no problems"', () {
    final unknown = AdminHealth.fromJson(<String, dynamic>{'checkedAt': null, 'problems': null, 'snapshot': <String, dynamic>{}});
    expect(unknown.problems, isNull);
    expect(unknown.lastBackupOk, isNull);

    final health = AdminHealth.fromJson(<String, dynamic>{
      'checkedAt': '2026-12-23T06:00:00.000Z',
      'problems': <dynamic>[
        <String, dynamic>{'code': 'backup_failed', 'severity': 'critical', 'count': 1, 'detail': 'The last backup failed.'},
      ],
      'snapshot': <String, dynamic>{
        'queue': <String, dynamic>{'waiting': 3, 'oldest_minutes': 12},
        'backup': <String, dynamic>{'last_run_ok': false, 'last_success_at': '2026-12-20T06:00:00.000Z'},
        'usage': <dynamic>[
          <String, dynamic>{'shop': 'aaaaaaaa', 'tokens': 500},
        ],
      },
    });
    expect(health.problems!.single.critical, isTrue);
    expect(health.parts['queue'], <String, int>{'waiting': 3, 'oldest_minutes': 12});
    expect(health.parts.containsKey('backup'), isFalse);
    expect(health.lastBackupOk, isFalse);
    expect(health.usage, <String, int>{'aaaaaaaa': 500});
  });
}
