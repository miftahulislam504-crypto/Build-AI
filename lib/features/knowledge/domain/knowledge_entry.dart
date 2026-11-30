class KnowledgeEntry {
  const KnowledgeEntry({
    required this.id,
    required this.shopId,
    required this.question,
    required this.answer,
    required this.source,
    required this.approved,
  });

  final String id;
  final String shopId;
  final String question;
  final String answer;

  /// "owner", "learned" (from an owner reply) or "import".
  final String source;
  final bool approved;

  static const String columns = 'id, shop_id, question, answer, source, approved';

  factory KnowledgeEntry.fromJson(Map<String, dynamic> json) {
    return KnowledgeEntry(
      id: json['id'] as String,
      shopId: json['shop_id'] as String,
      question: json['question'] as String,
      answer: json['answer'] as String,
      source: (json['source'] as String?) ?? 'owner',
      approved: (json['approved'] as bool?) ?? true,
    );
  }
}
