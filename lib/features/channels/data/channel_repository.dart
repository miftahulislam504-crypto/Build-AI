import 'package:build_ai/features/channels/domain/channel.dart';
import 'package:supabase_flutter/supabase_flutter.dart' show FunctionException, SupabaseClient;

/// A problem the owner can read.
class ChannelException implements Exception {
  ChannelException(this.message);

  final String message;

  @override
  String toString() => message;
}

/// Talks to the `channels` Edge Function (connect, settings, disconnect, block) and reads the
/// owner's own channels and chats from the database. Page tokens never reach the app.
class ChannelRepository {
  ChannelRepository(this._client);

  final SupabaseClient _client;

  Map<String, dynamic> _asMap(Object? data) {
    if (data is Map) return Map<String, dynamic>.from(data);
    throw ChannelException('The server sent an answer the app could not read.');
  }

  String _describe(FunctionException error) {
    final details = error.details;
    if (details is Map && details['error'] is String) return details['error'] as String;
    if (error.status == 401) return 'Your session has ended. Sign in again.';
    return 'The server is not reachable right now. Try again.';
  }

  Future<Map<String, dynamic>> _call(Map<String, dynamic> body) async {
    try {
      final response = await _client.functions.invoke('channels', body: body);
      return _asMap(response.data);
    } on FunctionException catch (e) {
      throw ChannelException(_describe(e));
    }
  }

  /// Calls an action that answers {ok: true} or {ok: false, error}.
  Future<Map<String, dynamic>> _callChecked(Map<String, dynamic> body) async {
    final data = await _call(body);
    if (data['ok'] == true) return data;
    final error = data['error'];
    throw ChannelException(error is String && error.isNotEmpty ? error : 'That did not work. Try again.');
  }

  Future<List<Channel>> fetchChannels(String shopId) async {
    final rows = await _client
        .from('channels')
        .select(Channel.columns)
        .eq('shop_id', shopId)
        .neq('status', 'disconnected')
        .order('connected_at');
    return rows.map<Channel>((r) => Channel.fromJson(r)).toList();
  }

  Future<Channel?> fetchChannel(String shopId, String channelId) async {
    final row = await _client
        .from('channels')
        .select(Channel.columns)
        .eq('shop_id', shopId)
        .eq('id', channelId)
        .maybeSingle();
    return row == null ? null : Channel.fromJson(row);
  }

  Future<LoginStart> startFacebookLogin() async {
    final data = await _callChecked(<String, dynamic>{'action': 'facebook_start'});
    final stateId = data['state_id'];
    final loginUrl = data['login_url'];
    if (stateId is! String || loginUrl is! String) {
      throw ChannelException('The server did not return a Facebook login address.');
    }
    return LoginStart(stateId: stateId, loginUrl: loginUrl);
  }

  Future<LoginStatus> loginStatus(String stateId) async {
    final data = await _call(<String, dynamic>{'action': 'facebook_status', 'state_id': stateId});
    // A server that is not set up answers {ok: false, error}.
    if (data['ok'] == false) {
      final error = data['error'];
      throw ChannelException(error is String ? error : 'Facebook is not set up yet.');
    }
    return LoginStatus.fromJson(data);
  }

  Future<WhatsAppSignupStart> startWhatsAppSignup() async {
    final data = await _callChecked(<String, dynamic>{'action': 'whatsapp_start'});
    final stateId = data['state_id'];
    final url = data['connect_url'];
    if (stateId is! String || url is! String) {
      throw ChannelException('The server did not return a WhatsApp connection address.');
    }
    return WhatsAppSignupStart(stateId: stateId, connectUrl: url);
  }

  Future<WhatsAppSignupStatus> whatsAppSignupStatus(String stateId) async {
    final data = await _call(<String, dynamic>{'action': 'whatsapp_status', 'state_id': stateId});
    // A server that is not set up answers {ok: false, error}.
    if (data['ok'] == false) {
      final error = data['error'];
      throw ChannelException(error is String ? error : 'WhatsApp is not set up yet.');
    }
    return WhatsAppSignupStatus.fromJson(data);
  }

  /// The number's display name status, mode and this month's use of free messages. [refresh] asks Meta again.
  Future<WhatsAppInfo> whatsAppInfo(String channelId, {bool refresh = false}) async {
    final data = await _callChecked(<String, dynamic>{
      'action': 'whatsapp_info',
      'channel_id': channelId,
      if (refresh) 'refresh': true,
    });
    return WhatsAppInfo.fromJson(data);
  }

  Future<void> setWhatsAppMode(String channelId, WhatsAppMode mode) {
    return _callChecked(<String, dynamic>{'action': 'update_settings', 'channel_id': channelId, 'wa_mode': mode.code});
  }

  /// Connects the chosen Page. Returns the new channel's id.
  Future<String> connectPage({required String stateId, required String pageId}) async {
    final data = await _callChecked(<String, dynamic>{
      'action': 'connect_page',
      'state_id': stateId,
      'page_id': pageId,
    });
    final id = data['channel_id'];
    if (id is! String) throw ChannelException('The Page was connected but the server did not say which one.');
    return id;
  }

  Future<void> pause(String channelId, PauseOption option) {
    return _callChecked(<String, dynamic>{'action': 'update_settings', 'channel_id': channelId, 'pause': option.code});
  }

  Future<void> resume(String channelId) {
    return _callChecked(<String, dynamic>{'action': 'update_settings', 'channel_id': channelId, 'pause': 'resume'});
  }

  /// Null windows turn the schedule off (the AI is on at all times).
  Future<void> setSchedule(String channelId, List<ScheduleWindow>? windows) {
    return _callChecked(<String, dynamic>{
      'action': 'update_settings',
      'channel_id': channelId,
      'schedule': windows?.map((w) => w.toJson()).toList(),
    });
  }

  Future<void> setSilenceMinutes(String channelId, int minutes) {
    return _callChecked(<String, dynamic>{'action': 'update_settings', 'channel_id': channelId, 'silence_minutes': minutes});
  }

  /// Null turns reminders off.
  Future<void> setReminderDelay(String channelId, int? minutes) {
    return _callChecked(<String, dynamic>{
      'action': 'update_settings',
      'channel_id': channelId,
      'reminder_delay_minutes': minutes,
    });
  }

  Future<void> disconnect(String channelId) {
    return _callChecked(<String, dynamic>{'action': 'disconnect', 'channel_id': channelId});
  }

  Future<void> setBlocked(String conversationId, {required bool blocked}) {
    return _callChecked(<String, dynamic>{
      'action': blocked ? 'block' : 'unblock',
      'conversation_id': conversationId,
    });
  }

  Future<List<ChannelConversation>> fetchConversations(String channelId) async {
    final rows = await _client
        .from('conversations')
        .select(ChannelConversation.columns)
        .eq('channel_id', channelId)
        .order('last_customer_msg_at', ascending: false)
        .limit(100);
    return rows.map<ChannelConversation>((r) => ChannelConversation.fromJson(r)).toList();
  }

  Future<ChannelConversation?> fetchConversation(String conversationId) async {
    final row = await _client
        .from('conversations')
        .select(ChannelConversation.columns)
        .eq('id', conversationId)
        .maybeSingle();
    return row == null ? null : ChannelConversation.fromJson(row);
  }
}
