import 'package:build_ai/core/utils/dhaka_time.dart';
import 'package:build_ai/features/ai/domain/ai_models.dart';
import 'package:build_ai/features/shop/domain/shop.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('ChatMessage', () {
    test('reads the AI details stored with a reply', () {
      final message = ChatMessage.fromJson(<String, dynamic>{
        'id': 'm1',
        'role': 'assistant',
        'text': 'জি, আছে।',
        'created_at': '2026-11-18T08:00:00Z',
        'meta': <String, dynamic>{
          'tools': <String>['search_items'],
          'input_tokens': 1200,
          'output_tokens': 80,
        },
      });
      expect(message.role, ChatRole.assistant);
      expect(message.tools, <String>['search_items']);
      expect(message.inputTokens, 1200);
      expect(message.outputTokens, 80);
    });

    test('copes with missing meta and unknown roles', () {
      final message = ChatMessage.fromJson(<String, dynamic>{
        'id': 'm2',
        'role': 'something',
        'text': 'hi',
        'created_at': '2026-11-18T08:00:00Z',
      });
      expect(message.role, ChatRole.system);
      expect(message.tools, isEmpty);
      expect(message.inputTokens, isNull);
    });
  });

  group('PlaygroundReply', () {
    test('reads a normal reply', () {
      final reply = PlaygroundReply.fromJson(<String, dynamic>{
        'conversation_id': 'c1',
        'status': 'replied',
        'reply': 'জি, আছে।',
        'order_placed': true,
        'owner_questions': 1,
        'tools': <String>['search_items', 'submit_order'],
        'usage': <String, dynamic>{'input_tokens': 900, 'output_tokens': 70, 'llm_calls': 3},
        'model': 'gemini-3.5-flash',
      });
      expect(reply.hasReply, isTrue);
      expect(reply.orderPlaced, isTrue);
      expect(reply.ownerQuestions, 1);
      expect(reply.inputTokens, 900);
      expect(reply.model, 'gemini-3.5-flash');
    });

    test('explains why there is no reply', () {
      expect(
        PlaygroundReply.fromJson(<String, dynamic>{'status': 'not_configured', 'note': 'GEMINI_API_KEY is not set on the server.'}).problemText,
        'GEMINI_API_KEY is not set on the server.',
      );
      expect(
        PlaygroundReply.fromJson(<String, dynamic>{'status': 'limit_reached', 'reason': 'playground_cap'}).problemText,
        contains('limit for the test chat'),
      );
      expect(PlaygroundReply.fromJson(<String, dynamic>{'status': 'busy'}).problemText, contains('still answering'));
      expect(PlaygroundReply.fromJson(<String, dynamic>{'status': 'error'}).hasReply, isFalse);
    });
  });

  test('OwnerQuestion keeps the order a review question is about', () {
    final q = OwnerQuestion.fromJson(<String, dynamic>{
      'id': 'q1',
      'conversation_id': 'c1',
      'order_id': 'o1',
      'reason': 'order_review',
      'question': 'Check this order',
      'status': 'open',
      'created_at': '2026-11-20T04:30:00Z',
    });
    expect(q.orderId, 'o1');
    final plain = OwnerQuestion.fromJson(<String, dynamic>{
      'id': 'q2',
      'conversation_id': 'c1',
      'reason': 'unknown_info',
      'question': 'Do you ship to Sylhet?',
      'created_at': '2026-11-20T04:30:00Z',
    });
    expect(plain.orderId, isNull);
  });

  group('OwnerQuestion', () {
    OwnerQuestion build(String reason, {String status = 'open'}) => OwnerQuestion.fromJson(<String, dynamic>{
          'id': 'q1',
          'conversation_id': 'c1',
          'reason': reason,
          'question': 'Do you have a showroom?',
          'customer_message': 'showroom ache?',
          'status': status,
          'created_at': '2026-11-18T08:00:00Z',
        });

    test('labels and rules by reason', () {
      expect(build('unknown_info').reasonLabel, 'Question');
      expect(build('discount_request').reasonLabel, 'Discount request');
      expect(build('order_review').reasonLabel, 'Order to review');
      expect(build('unknown_info').canRemember, isTrue);
      expect(build('discount_request').canRemember, isFalse);
      expect(build('unknown_info').isOpen, isTrue);
      expect(build('unknown_info', status: 'answered').isOpen, isFalse);
    });
  });

  group('OwnerAnswerOutcome', () {
    test('answered and problems', () {
      expect(OwnerAnswerOutcome.fromJson(<String, dynamic>{'status': 'answered', 'message': 'ok', 'saved': true}).isAnswered, isTrue);
      expect(OwnerAnswerOutcome.fromJson(<String, dynamic>{'status': 'expired'}).problemText, contains('24 hours'));
      expect(OwnerAnswerOutcome.fromJson(<String, dynamic>{'status': 'invalid', 'reason': 'Write an answer first.'}).problemText, 'Write an answer first.');
      expect(OwnerAnswerOutcome.fromJson(<String, dynamic>{'status': 'not_open'}).problemText, contains('already handled'));
    });
  });

  group('Shop', () {
    test('emoji is off unless the database says so', () {
      final base = <String, dynamic>{'id': 's1', 'name': 'Shop'};
      expect(Shop.fromJson(base).useEmoji, isFalse);
      expect(Shop.fromJson(<String, dynamic>{...base, 'ai_use_emoji': true}).useEmoji, isTrue);
      expect(Shop.columns, contains('ai_use_emoji'));
    });
  });

  group('dhaka_time', () {
    test('the Bangladesh day starts at 18:00 UTC', () {
      expect(dhakaDay(DateTime.utc(2026, 11, 18, 17, 59)), '2026-11-18');
      expect(dhakaDay(DateTime.utc(2026, 11, 18, 18, 0)), '2026-11-19');
      expect(dhakaDay(DateTime.utc(2026, 12, 31, 20, 0)), '2027-01-01');
    });

    test('timeAgo', () {
      final now = DateTime.utc(2026, 11, 18, 12);
      expect(timeAgo(now.subtract(const Duration(seconds: 20)), now), 'Just now');
      expect(timeAgo(now.subtract(const Duration(minutes: 5)), now), '5 min ago');
      expect(timeAgo(now.subtract(const Duration(hours: 3)), now), '3 h ago');
      expect(timeAgo(now.subtract(const Duration(days: 2)), now), '2 d ago');
      expect(timeAgo(now.add(const Duration(minutes: 5)), now), 'Just now');
    });
  });
}
