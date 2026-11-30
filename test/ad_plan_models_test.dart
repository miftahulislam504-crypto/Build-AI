import 'package:build_ai/features/ad_plan/domain/ad_plan.dart';
import 'package:flutter_test/flutter_test.dart';

Map<String, dynamic> resultJson({Map<String, dynamic>? agent, Object? expectation}) => <String, dynamic>{
      'version': 1,
      'goal': 'messages_whatsapp',
      'language': 'en',
      'budget': <String, dynamic>{'mode': 'daily', 'daily': 500, 'total': 7000, 'days': 14},
      'summary': 'Test two copies for two weeks, then scale the better one.',
      'checklist': <String, dynamic>{
        'day1': <dynamic>[
          <String, dynamic>{'title': 'Connect your Page', 'detail': 'Check the agent is connected.'},
          <String, dynamic>{'title': 'Create the campaign', 'detail': 'Choose the messages goal.'},
        ],
        'days2_7': <dynamic>[
          <String, dynamic>{'title': 'Leave it alone', 'detail': 'Let Meta learn.'},
        ],
        'day7_plus': <dynamic>[
          <String, dynamic>{'title': 'Pick the better copy', 'detail': 'Keep the one with more chats.'},
        ],
      },
      'ad_copies': <dynamic>[
        <String, dynamic>{'angle': 'Benefit', 'headline': 'ঈদের পাঞ্জাবি', 'primary_text': 'সুতির নরম কাপড়।', 'cta': 'মেসেজ করুন।'},
        <String, dynamic>{'angle': 'Occasion', 'headline': 'ঈদে নতুন পাঞ্জাবি?', 'primary_text': 'দাম ১৪৫০ টাকা।', 'cta': 'সাইজ জানতে মেসেজ করুন।'},
      ],
      'targeting': <String, dynamic>{
        'location': 'Dhaka',
        'audience': 'People aged 18 to 45',
        'interests': <dynamic>['Fashion', ''],
        'notes': 'Keep it broad.',
      },
      'budget_split': <dynamic>[
        <String, dynamic>{'label': 'Test copy A', 'percent': 40, 'amount_total': 2800, 'amount_per_day': 200, 'note': 'First week'},
        <String, dynamic>{'label': 'Test copy B', 'percent': 40, 'amount_total': 2800, 'amount_per_day': 200, 'note': ''},
        <String, dynamic>{'label': 'Scale the winner', 'percent': 20, 'amount_total': 1400, 'amount_per_day': 100, 'note': 'Second week'},
      ],
      'guidance': <String, dynamic>{'advantage_plus': 'A', 'pixel': 'P', 'reels': 'R'},
      'watch_out': <dynamic>['Do not edit every day.'],
      'benchmarks': <dynamic>[
        <String, dynamic>{'metric': 'cost_per_message', 'low': 10, 'high': 50, 'unit': 'bdt', 'basis': 'placeholder', 'note': ''},
        <String, dynamic>{'metric': 'ctr', 'low': 0.8, 'high': 2.5, 'unit': 'percent', 'basis': 'measured', 'note': ''},
      ],
      'expectation': expectation ?? <String, dynamic>{'unit': 'conversations', 'low': 140, 'high': 700},
      'agent': agent ??
          <String, dynamic>{
            'channel': 'whatsapp',
            'connected': true,
            'verdict': 'tight',
            'notes': <dynamic>['This can be tight.'],
          },
      'pack': <String, dynamic>{'version': 1, 'as_of': '2026-11-26'},
      'seasons': <dynamic>[
        <String, dynamic>{'key': 'eid_ul_adha', 'name_en': 'Eid-ul-Adha', 'name_bn': 'ঈদুল আযহা', 'phase': 'upcoming', 'days_until': 5},
      ],
    };

void main() {
  test('the goals have labels, and only the chat goals are about the agent', () {
    expect(AdPlanGoal.all.length, 5);
    expect(AdPlanGoal.label(AdPlanGoal.whatsapp), 'Chats on WhatsApp');
    expect(AdPlanGoal.isMessages(AdPlanGoal.whatsapp), isTrue);
    expect(AdPlanGoal.isMessages(AdPlanGoal.messenger), isTrue);
    expect(AdPlanGoal.isMessages(AdPlanGoal.sales), isFalse);
    expect(AdPlanGoal.isMessages(AdPlanGoal.traffic), isFalse);
    expect(AdPlanGoal.isMessages(AdPlanGoal.awareness), isFalse);
  });

  test('the divisions and categories match what the server accepts', () {
    expect(AdPlanDivision.all.map((d) => d.key).toList(), <String>[
      'dhaka', 'chattogram', 'rajshahi', 'khulna', 'barishal', 'sylhet', 'rangpur', 'mymensingh', //
    ]);
    expect(AdPlanCategory.all.length, 10);
    expect(AdPlanCategory.all.last.key, 'other');
  });

  test('money is shown with a taka sign and thousands separators', () {
    expect(groupDigits(7), '7');
    expect(groupDigits(7000), '7,000');
    expect(groupDigits(1234567), '1,234,567');
    expect(taka(2800), '\u09F32,800');
  });

  test('the status answer is read, with defaults when a limit is missing', () {
    final status = AdPlanStatus.fromJson(<String, dynamic>{
      'ok': true,
      'configured': true,
      'credits': <String, dynamic>{'used': 1, 'limit': 3, 'left': 2},
      'limits': <String, dynamic>{'min_daily_budget': 150, 'max_total_budget': 500000, 'min_days': 7, 'max_days': 30},
      'pack': <String, dynamic>{'version': 2, 'as_of': '2026-12-26'},
    });
    expect(status.credits.left, 2);
    expect(status.minDailyBudget, 150);
    expect(status.maxTotalBudget, 500000);
    expect(status.packVersion, 2);
    expect(status.packAsOf, '2026-12-26');

    final bare = AdPlanStatus.fromJson(<String, dynamic>{'ok': true});
    expect(bare.configured, isTrue);
    expect(bare.minDailyBudget, 100);
    expect(bare.minDays, 7);
    expect(bare.maxDays, 30);
    expect(bare.packVersion, isNull);
    expect(AdPlanStatus.fromJson(<String, dynamic>{'configured': false}).configured, isFalse);
  });

  test('a finished row becomes a plan with every part of the result', () {
    final plan = AdPlan.fromRow(<String, dynamic>{
      'id': 'p1',
      'title': 'Cotton Panjabi',
      'goal': 'messages_whatsapp',
      'language': 'en',
      'status': 'done',
      'error': null,
      'created_at': '2026-11-27T06:00:00Z',
      'result': resultJson(),
    });
    expect(plan.isDone, isTrue);
    expect(plan.isRunning, isFalse);
    expect(plan.isFailed, isFalse);
    expect(plan.createdAt, isNotNull);

    final r = plan.result!;
    expect(r.daily, 500);
    expect(r.total, 7000);
    expect(r.days, 14);
    expect(r.day1.length, 2);
    expect(r.days2To7.single.title, 'Leave it alone');
    expect(r.day7Plus.single.detail, 'Keep the one with more chats.');
    expect(r.copies.length, 2);
    expect(r.copies[1].angle, 'Occasion');
    expect(r.targeting.interests, <String>['Fashion']);
    expect(r.split.map((s) => s.amountTotal).toList(), <int>[2800, 2800, 1400]);
    expect(r.split.fold<int>(0, (a, s) => a + s.amountTotal), r.total);
    expect(r.split.fold<int>(0, (a, s) => a + s.percent), 100);
    expect(r.packVersion, 1);
    expect(r.seasons.single.label, 'Eid-ul-Adha, in about 5 days');
  });

  test('an ad copy copies as headline, text and call to action', () {
    final copy = AdCopyText.fromJson(<String, dynamic>{'angle': 'A', 'headline': 'H', 'primary_text': 'T', 'cta': 'C'});
    expect(copy.text, 'H\n\nT\n\nC');
    expect(const AdCopyText(angle: 'A', headline: '', primaryText: 'T', cta: '').text, 'T');
  });

  test('benchmarks are always labelled as estimates', () {
    final plan = AdPlanResult.fromJson(resultJson());
    final cost = plan.benchmarks[0];
    expect(cost.label, 'Cost of one chat started');
    expect(cost.range, '10 to 50 taka');
    expect(cost.basisLabel, 'Estimate, a rough range');
    final ctr = plan.benchmarks[1];
    expect(ctr.label, 'Click rate');
    expect(ctr.range, '0.8% to 2.5%');
    expect(ctr.basisLabel, 'Estimate, from measured data');
  });

  test('what to expect reads as a range of chats, clicks or views', () {
    expect(AdPlanResult.fromJson(resultJson()).expectation?.label, 'About 140 to 700 chats');
    expect(AdPlanResult.fromJson(resultJson(expectation: <String, dynamic>{'unit': 'clicks', 'low': 583, 'high': 2333})).expectation?.label, 'About 583 to 2,333 link clicks');
    expect(AdPlanResult.fromJson(resultJson(expectation: <String, dynamic>{'unit': 'impressions', 'low': 28000, 'high': 116666})).expectation?.label, 'About 28,000 to 116,666 views');
    expect(AdPlanResult.fromJson(resultJson(expectation: <String, dynamic>{})).expectation, isNotNull);
  });

  test('no expectation and no agent check when the server sent none', () {
    final json = resultJson()
      ..['expectation'] = null
      ..['agent'] = null;
    final r = AdPlanResult.fromJson(json);
    expect(r.expectation, isNull);
    expect(r.agent, isNull);
  });

  test('the agent check asks for action when the owner has something to do first', () {
    AdAgentCheck check(String verdict) => AdAgentCheck.fromJson(<String, dynamic>{'channel': 'whatsapp', 'verdict': verdict, 'notes': <dynamic>['n']})!;
    expect(check('not_connected').needsAction, isTrue);
    expect(check('paused').needsAction, isTrue);
    expect(check('no_plan').needsAction, isTrue);
    expect(check('over').needsAction, isTrue);
    expect(check('tight').needsAction, isFalse);
    expect(check('ok').needsAction, isFalse);
    expect(check('unknown').needsAction, isFalse);
    expect(AdAgentCheck.fromJson('nope'), isNull);
  });

  test('a running plan has no result yet; a failed plan says no credit was used', () {
    final running = AdPlan.fromRow(<String, dynamic>{'id': 'p2', 'title': 'Bag', 'goal': 'traffic', 'language': 'bn', 'status': 'running', 'result': null});
    expect(running.isRunning, isTrue);
    expect(running.isDone, isFalse);
    expect(running.result, isNull);

    for (final code in <String?>['timeout', 'unsafe', 'ai_failed', null, 'something_else']) {
      final failed = AdPlan.fromRow(<String, dynamic>{'id': 'p3', 'title': 'Bag', 'goal': 'traffic', 'language': 'bn', 'status': 'failed', 'error': code});
      expect(failed.isFailed, isTrue, reason: '$code');
      expect(failed.isDone, isFalse);
      expect(failed.failureMessage, contains('No credit was used'), reason: '$code');
    }
  });

  test('a plan reads as text to copy, with every part in order', () {
    final r = AdPlanResult.fromJson(resultJson());
    final text = r.asText('Cotton Panjabi');
    expect(text, startsWith('Ad plan: Cotton Panjabi'));
    expect(text, contains('Budget: \u09F3500 a day, \u09F37,000 in total, 14 days'));
    expect(text, contains('- Test copy A: \u09F32,800 (40%), First week'));
    expect(text, contains('- Test copy B: \u09F32,800 (40%)\n'));
    expect(text.indexOf('Day 1: set up'), lessThan(text.indexOf('Days 2 to 7: learn')));
    expect(text.indexOf('Days 2 to 7: learn'), lessThan(text.indexOf('Day 7 onward: read and scale')));
    expect(text, contains('1. Connect your Page: Check the agent is connected.'));
    expect(text, contains('Ad copy 2 (Occasion)'));
    expect(text, contains('Where: Dhaka'));
    expect(text, contains('Interests: Fashion'));
    expect(text, contains('Watch out\n- Do not edit every day.'));
    expect(text.endsWith('\n'), isFalse);
  });

  test('rows with missing or wrong values do not crash the app', () {
    final plan = AdPlan.fromRow(<String, dynamic>{'id': 7, 'status': 'done', 'result': <String, dynamic>{'budget': 'x', 'ad_copies': 'y'}});
    expect(plan.id, '');
    expect(plan.result?.copies, isEmpty);
    expect(plan.result?.daily, 0);
    expect(plan.isDone, isTrue);
  });

  test('the exception tells the form why it was refused', () {
    expect(AdPlanException('used all').message, 'used all');
    expect(AdPlanException('x', limitReached: true).limitReached, isTrue);
    expect(AdPlanException('x', busy: true).busy, isTrue);
    expect(AdPlanException('x').toString(), 'x');
  });
}
