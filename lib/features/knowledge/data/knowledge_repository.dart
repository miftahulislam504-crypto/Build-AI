import 'package:build_ai/features/knowledge/domain/knowledge_entry.dart';
import 'package:supabase_flutter/supabase_flutter.dart' show SupabaseClient;

class KnowledgeRepository {
  KnowledgeRepository(this._client);

  final SupabaseClient _client;

  Future<List<KnowledgeEntry>> list(String shopId) async {
    final rows = await _client
        .from('knowledge')
        .select(KnowledgeEntry.columns)
        .eq('shop_id', shopId)
        .order('updated_at', ascending: false)
        .limit(500);
    return rows.map<KnowledgeEntry>((r) => KnowledgeEntry.fromJson(r)).toList();
  }

  Future<KnowledgeEntry?> get(String id) async {
    final row = await _client
        .from('knowledge')
        .select(KnowledgeEntry.columns)
        .eq('id', id)
        .maybeSingle();
    return row == null ? null : KnowledgeEntry.fromJson(row);
  }

  Future<void> create(
    String shopId, {
    required String question,
    required String answer,
    required bool approved,
  }) async {
    await _client.from('knowledge').insert(<String, dynamic>{
      'shop_id': shopId,
      'question': question.trim(),
      'answer': answer.trim(),
      'approved': approved,
      'source': 'owner',
    });
  }

  Future<void> update(
    String id, {
    required String question,
    required String answer,
    required bool approved,
  }) async {
    await _client.from('knowledge').update(<String, dynamic>{
      'question': question.trim(),
      'answer': answer.trim(),
      'approved': approved,
    }).eq('id', id);
  }

  Future<void> delete(String id) async {
    await _client.from('knowledge').delete().eq('id', id);
  }
}
