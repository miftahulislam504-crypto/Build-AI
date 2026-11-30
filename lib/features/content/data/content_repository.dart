import 'package:build_ai/features/content/domain/content.dart';
import 'package:supabase_flutter/supabase_flutter.dart' show FunctionException, SupabaseClient;

/// Talks to the `content` Edge Function (credits, chips, writing a draft) and reads the owner's finished
/// drafts straight from content_history (row level security: only the shop's own).
class ContentRepository {
  ContentRepository(this._client);

  final SupabaseClient _client;

  Map<String, dynamic> _asMap(Object? data) {
    if (data is Map) return Map<String, dynamic>.from(data);
    throw ContentException('The server sent an answer the app could not read.');
  }

  String _describe(FunctionException error) {
    final details = error.details;
    if (details is Map && details['error'] is String) return details['error'] as String;
    if (error.status == 401) return 'Your session has ended. Sign in again.';
    return 'The server is not reachable right now. Try again.';
  }

  /// Calls an action that answers {ok: true, ...}. A refusal {ok: false, code, error} becomes a [ContentException].
  Future<Map<String, dynamic>> _call(Map<String, dynamic> body) async {
    final Map<String, dynamic> data;
    try {
      final response = await _client.functions.invoke('content', body: body);
      data = _asMap(response.data);
    } on FunctionException catch (e) {
      throw ContentException(_describe(e));
    }
    if (data['ok'] == true) return data;
    final error = data['error'];
    throw ContentException(
      error is String && error.isNotEmpty ? error : 'That did not work. Try again.',
      limitReached: data['code'] == 'limit',
    );
  }

  Future<ContentStatus> status() async {
    return ContentStatus.fromJson(await _call(<String, dynamic>{'action': 'status'}));
  }

  Future<List<ChipCategory>> chips() async {
    final data = await _call(<String, dynamic>{'action': 'chips'});
    final list = data['categories'];
    if (list is! List) return const <ChipCategory>[];
    return list.whereType<Map>().map((m) => ChipCategory.fromJson(Map<String, dynamic>.from(m))).toList();
  }

  /// Writes a draft. Uses one content credit when it works; none when it does not.
  Future<ContentDraft> generate({
    required String kind,
    required String language,
    required Map<String, dynamic> source,
  }) async {
    final data = await _call(<String, dynamic>{
      'action': 'generate',
      'kind': kind,
      'language': language,
      'source': source,
    });
    return ContentDraft.fromAnswer(data);
  }

  Future<List<ContentDraft>> history(String shopId, {int limit = 50}) async {
    final rows = await _client
        .from('content_history')
        .select('id, title, kind, language, result, created_at')
        .eq('shop_id', shopId)
        .order('created_at', ascending: false)
        .limit(limit);
    return (rows as List).whereType<Map>().map((r) => ContentDraft.fromRow(Map<String, dynamic>.from(r))).toList();
  }

  /// Removes a draft from the history. The credit it used is not given back.
  Future<void> deleteDraft(String id) async {
    await _client.from('content_history').delete().eq('id', id);
  }
}
