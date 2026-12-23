import 'package:build_ai/core/utils/dhaka_time.dart';
import 'package:build_ai/features/ai/domain/ai_models.dart';
import 'package:supabase_flutter/supabase_flutter.dart' show FunctionException, SupabaseClient;

/// A problem the owner can read.
class AiException implements Exception {
  AiException(this.message);

  final String message;

  @override
  String toString() => message;
}

/// How many rows the live lists keep. Both stay under the 1000 rows the API returns per request.
const int _chatWindow = 500;
const int _questionWindow = 500;

class AiRepository {
  AiRepository(this._client);

  final SupabaseClient _client;

  Map<String, dynamic> _asMap(Object? data) {
    if (data is Map) return Map<String, dynamic>.from(data);
    throw AiException('The AI service sent an answer the app could not read.');
  }

  String _describe(FunctionException error) {
    final details = error.details;
    if (details is Map && details['error'] is String) return details['error'] as String;
    if (error.status == 401) return 'Your session has ended. Sign in again.';
    return 'The AI service is not reachable right now. Try again.';
  }

  /// Sends one message to the test chat. Pass [conversationId] to continue a chat.
  Future<PlaygroundReply> sendTestMessage({String? conversationId, required String message}) async {
    try {
      final response = await _client.functions.invoke(
        'ai-playground',
        body: <String, dynamic>{
          'action': 'send',
          if (conversationId != null) 'conversation_id': conversationId,
          'message': message,
        },
      );
      return PlaygroundReply.fromJson(_asMap(response.data));
    } on FunctionException catch (e) {
      throw AiException(_describe(e));
    }
  }

  /// Sends a test alert to the owner's email. Returns a sentence to show.
  Future<String> sendTestEmail() async {
    try {
      final response = await _client.functions.invoke(
        'ai-playground',
        body: <String, dynamic>{'action': 'test_email'},
      );
      final data = _asMap(response.data);
      if (data['sent'] == true) return 'Test email sent. Check your inbox.';
      final note = data['note'];
      return note is String && note.isNotEmpty ? note : 'The email could not be sent.';
    } on FunctionException catch (e) {
      throw AiException(_describe(e));
    }
  }

  /// Deletes a test chat. Real customer conversations cannot be deleted from the app.
  Future<void> deleteConversation(String conversationId) async {
    await _client.from('conversations').delete().eq('id', conversationId);
  }

  /// The latest [_chatWindow] messages of a chat, oldest first. Asking for the oldest first with no limit gave the
  /// first 1000 messages of a long chat and left out the newest ones.
  Stream<List<ChatMessage>> watchMessages(String conversationId) {
    return _client
        .from('messages')
        .stream(primaryKey: <String>['id'])
        .eq('conversation_id', conversationId)
        .order('created_at', ascending: false)
        .limit(_chatWindow)
        .map((rows) => rows.map(ChatMessage.fromJson).toList().reversed.toList());
  }

  /// The latest [_questionWindow] questions, newest first. Open ones are recent (they expire with the chat window), so
  /// they are always inside it. Every question the shop ever had used to be sent to the phone.
  Stream<List<OwnerQuestion>> watchQuestions(String shopId) {
    return _client
        .from('owner_questions')
        .stream(primaryKey: <String>['id'])
        .eq('shop_id', shopId)
        .order('created_at', ascending: false)
        .limit(_questionWindow)
        .map((rows) => rows.map(OwnerQuestion.fromJson).toList());
  }

  Future<OwnerAnswerOutcome> answerQuestion({
    required String questionId,
    required String answer,
    required bool remember,
  }) async {
    try {
      final response = await _client.functions.invoke(
        'owner-answer',
        body: <String, dynamic>{
          'action': 'answer',
          'question_id': questionId,
          'answer': answer,
          'remember': remember,
        },
      );
      return OwnerAnswerOutcome.fromJson(_asMap(response.data));
    } on FunctionException catch (e) {
      throw AiException(_describe(e));
    }
  }

  Future<void> dismissQuestion(String questionId) async {
    try {
      await _client.functions.invoke(
        'owner-answer',
        body: <String, dynamic>{'action': 'dismiss', 'question_id': questionId},
      );
    } on FunctionException catch (e) {
      throw AiException(_describe(e));
    }
  }

  Future<void> setUseEmoji(String shopId, bool value) async {
    await _client.from('shops').update(<String, dynamic>{'ai_use_emoji': value}).eq('id', shopId);
  }

  Future<AiUsage> usageToday({required String shopId, required String? planId, required DateTime now}) async {
    final row = await _client
        .from('usage')
        .select('ai_replies, credit_replies, playground_replies')
        .eq('shop_id', shopId)
        .eq('day', dhakaDay(now))
        .maybeSingle();
    int? limit;
    if (planId != null) {
      final plan = await _client.from('plans').select('ai_replies_per_day').eq('id', planId).maybeSingle();
      limit = (plan?['ai_replies_per_day'] as num?)?.toInt();
    }
    int read(String key) => ((row?[key]) as num?)?.toInt() ?? 0;
    return AiUsage(
      planReplies: read('ai_replies'),
      creditReplies: read('credit_replies'),
      playgroundReplies: read('playground_replies'),
      planLimit: limit,
    );
  }
}
