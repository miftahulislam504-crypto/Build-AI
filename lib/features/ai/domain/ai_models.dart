enum ChatRole { customer, assistant, owner, system }

ChatRole _role(Object? raw) {
  switch (raw) {
    case 'customer':
      return ChatRole.customer;
    case 'assistant':
      return ChatRole.assistant;
    case 'owner':
      return ChatRole.owner;
    default:
      return ChatRole.system;
  }
}

List<String> _strings(Object? raw) {
  if (raw is List) return raw.map((e) => e.toString()).toList();
  return const <String>[];
}

int? _int(Object? raw) => raw is num ? raw.toInt() : null;

/// A message in a conversation (the test chat, later Messenger and WhatsApp).
class ChatMessage {
  const ChatMessage({
    required this.id,
    required this.role,
    required this.text,
    required this.createdAt,
    this.tools = const <String>[],
    this.inputTokens,
    this.outputTokens,
  });

  final String id;
  final ChatRole role;
  final String text;
  final DateTime createdAt;

  /// Tools the AI used for this reply (assistant messages only).
  final List<String> tools;
  final int? inputTokens;
  final int? outputTokens;

  factory ChatMessage.fromJson(Map<String, dynamic> json) {
    final meta = json['meta'] is Map ? Map<String, dynamic>.from(json['meta'] as Map) : <String, dynamic>{};
    return ChatMessage(
      id: json['id'] as String,
      role: _role(json['role']),
      text: (json['text'] as String?) ?? '',
      createdAt: DateTime.tryParse((json['created_at'] as String?) ?? '') ?? DateTime.now(),
      tools: _strings(meta['tools']),
      inputTokens: _int(meta['input_tokens']),
      outputTokens: _int(meta['output_tokens']),
    );
  }
}

/// What the ai-playground function returns for one test message.
class PlaygroundReply {
  const PlaygroundReply({
    required this.status,
    this.conversationId,
    this.reply,
    this.reason,
    this.note,
    this.orderPlaced = false,
    this.ownerQuestions = 0,
    this.tools = const <String>[],
    this.inputTokens = 0,
    this.outputTokens = 0,
    this.model,
  });

  /// replied, fallback_owner, skipped, limit_reached, busy, rejected, error or not_configured.
  final String status;
  final String? conversationId;
  final String? reply;
  final String? reason;
  final String? note;
  final bool orderPlaced;
  final int ownerQuestions;
  final List<String> tools;
  final int inputTokens;
  final int outputTokens;
  final String? model;

  bool get hasReply => reply != null && reply!.trim().isNotEmpty;

  factory PlaygroundReply.fromJson(Map<String, dynamic> json) {
    final usage = json['usage'] is Map ? Map<String, dynamic>.from(json['usage'] as Map) : <String, dynamic>{};
    return PlaygroundReply(
      status: (json['status'] as String?) ?? 'error',
      conversationId: json['conversation_id'] as String?,
      reply: json['reply'] as String?,
      reason: json['reason'] as String?,
      note: json['note'] as String?,
      orderPlaced: json['order_placed'] == true,
      ownerQuestions: _int(json['owner_questions']) ?? 0,
      tools: _strings(json['tools']),
      inputTokens: _int(usage['input_tokens']) ?? 0,
      outputTokens: _int(usage['output_tokens']) ?? 0,
      model: json['model'] as String?,
    );
  }

  /// A short sentence for the owner when there is no reply to show.
  String get problemText {
    switch (status) {
      case 'not_configured':
        return note ?? 'The AI is not set up on the server yet.';
      case 'limit_reached':
        return reason == 'playground_cap'
            ? 'You have reached today\'s limit for the test chat. It resets at midnight, Bangladesh time.'
            : 'No AI replies are left for today.';
      case 'busy':
        return 'The AI is still answering your last message. Wait a moment and try again.';
      case 'rejected':
        return reason == 'message_too_long' ? 'That message is too long.' : 'Write a message first.';
      case 'skipped':
        return 'The AI did not answer this message.';
      default:
        return 'The AI could not answer right now. Try again.';
    }
  }
}

/// A question the AI could not answer, waiting for the owner.
class OwnerQuestion {
  const OwnerQuestion({
    required this.id,
    required this.conversationId,
    required this.reason,
    required this.question,
    required this.customerMessage,
    required this.status,
    required this.answer,
    required this.createdAt,
    this.orderId,
  });

  final String id;
  final String conversationId;

  /// The order this question is about (an order that needs review).
  final String? orderId;
  final String reason;
  final String question;
  final String? customerMessage;

  /// open, answered, expired or dismissed.
  final String status;
  final String? answer;
  final DateTime createdAt;

  bool get isOpen => status == 'open';

  /// Only plain questions are worth saving as knowledge for next time.
  bool get canRemember => reason == 'unknown_info';

  String get reasonLabel {
    switch (reason) {
      case 'unknown_info':
        return 'Question';
      case 'discount_request':
        return 'Discount request';
      case 'complaint':
        return 'Complaint';
      case 'order_review':
        return 'Order to review';
      default:
        return 'Needs your reply';
    }
  }

  factory OwnerQuestion.fromJson(Map<String, dynamic> json) {
    return OwnerQuestion(
      id: json['id'] as String,
      conversationId: json['conversation_id'] as String,
      orderId: json['order_id'] as String?,
      reason: (json['reason'] as String?) ?? 'other',
      question: (json['question'] as String?) ?? '',
      customerMessage: json['customer_message'] as String?,
      status: (json['status'] as String?) ?? 'open',
      answer: json['answer'] as String?,
      createdAt: DateTime.tryParse((json['created_at'] as String?) ?? '') ?? DateTime.now(),
    );
  }
}

/// Result of answering a question through the owner-answer function.
class OwnerAnswerOutcome {
  const OwnerAnswerOutcome({required this.status, this.message, this.reason, this.saved = false});

  /// answered, expired, not_found, not_open, invalid or error.
  final String status;
  final String? message;
  final String? reason;
  final bool saved;

  bool get isAnswered => status == 'answered';

  factory OwnerAnswerOutcome.fromJson(Map<String, dynamic> json) {
    return OwnerAnswerOutcome(
      status: (json['status'] as String?) ?? 'error',
      message: json['message'] as String?,
      reason: json['reason'] as String?,
      saved: json['saved'] == true,
    );
  }

  /// What to tell the owner when the answer was not sent.
  String get problemText {
    switch (status) {
      case 'expired':
        return 'The reply window has passed (24 hours after the customer\'s last message). Write to the customer directly.';
      case 'not_open':
        return 'This question was already handled.';
      case 'not_found':
        return 'This question no longer exists.';
      case 'invalid':
        return reason ?? 'Check your answer and try again.';
      default:
        return reason ?? 'Could not send the answer. Try again.';
    }
  }
}

/// AI replies used today (Asia/Dhaka day).
class AiUsage {
  const AiUsage({
    required this.planReplies,
    required this.creditReplies,
    required this.playgroundReplies,
    required this.planLimit,
  });

  final int planReplies;
  final int creditReplies;
  final int playgroundReplies;

  /// Replies per day in the current plan, or null when there is no plan.
  final int? planLimit;
}
