import 'package:build_ai/core/utils/dhaka_time.dart';

enum ChannelStatus { connected, needsReconnect, disconnected }

ChannelStatus _status(Object? raw) {
  switch (raw) {
    case 'needs_reconnect':
      return ChannelStatus.needsReconnect;
    case 'disconnected':
      return ChannelStatus.disconnected;
    default:
      return ChannelStatus.connected;
  }
}

int _minutesOf(String hhmm) {
  final parts = hhmm.split(':');
  if (parts.length != 2) return 0;
  return (int.tryParse(parts[0]) ?? 0) * 60 + (int.tryParse(parts[1]) ?? 0);
}

/// One window of the weekly schedule, on the Asia/Dhaka clock. Day 0 is Sunday.
class ScheduleWindow {
  const ScheduleWindow({required this.day, required this.from, required this.to});

  final int day;

  /// "HH:MM", 24 hour clock.
  final String from;
  final String to;

  factory ScheduleWindow.fromJson(Map<String, dynamic> json) {
    return ScheduleWindow(
      day: (json['day'] as num?)?.toInt() ?? 0,
      from: (json['from'] as String?) ?? '00:00',
      to: (json['to'] as String?) ?? '00:00',
    );
  }

  Map<String, dynamic> toJson() => <String, dynamic>{'day': day, 'from': from, 'to': to};

  bool contains(int weekday, int minutes) {
    return day == weekday && _minutesOf(from) <= minutes && minutes < _minutesOf(to);
  }
}

const List<String> weekdayShortNames = <String>['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/// What the owner sees for a channel right now.
enum ChannelLive { active, paused, outsideSchedule, needsReconnect, disconnected }

/// Which chats the AI answers on a WhatsApp number.
enum WhatsAppMode {
  /// Only chats that start from a Click-to-WhatsApp ad or a Page button, while Meta's free window is open.
  adsOnly('ads_only'),

  /// Direct messages as well, while the free monthly allowance lasts.
  adsAndDirect('ads_and_direct');

  const WhatsAppMode(this.code);

  final String code;

  static WhatsAppMode fromCode(Object? raw) => raw == 'ads_and_direct' ? WhatsAppMode.adsAndDirect : WhatsAppMode.adsOnly;
}

/// A connected Facebook Page or WhatsApp number.
class Channel {
  const Channel({
    required this.id,
    required this.shopId,
    required this.type,
    required this.externalId,
    required this.name,
    required this.status,
    required this.paused,
    required this.pauseUntil,
    required this.schedule,
    required this.silenceMinutes,
    required this.reminderDelayMinutes,
    required this.lastError,
    this.displayPhone,
    this.waMode = WhatsAppMode.adsOnly,
    this.nameStatus,
    this.coexistence = false,
  });

  final String id;
  final String shopId;
  final String type;
  final String externalId;
  final String name;
  final ChannelStatus status;

  /// Paused until the owner turns it on again.
  final bool paused;

  /// Paused until this time.
  final DateTime? pauseUntil;

  /// Null means the AI is on at all times.
  final List<ScheduleWindow>? schedule;
  final int silenceMinutes;

  /// Null means reminders are off.
  final int? reminderDelayMinutes;
  final String? lastError;

  /// WhatsApp only: the number as people know it.
  final String? displayPhone;

  /// WhatsApp only: which chats the AI answers.
  final WhatsAppMode waMode;

  /// WhatsApp only: Meta's display name review (APPROVED, PENDING_REVIEW, DECLINED ...), when known.
  final String? nameStatus;

  /// WhatsApp only: the number is also used in the WhatsApp Business app.
  final bool coexistence;

  bool get isWhatsApp => type == 'whatsapp';

  /// "WhatsApp" or "Messenger".
  String get platformLabel => isWhatsApp ? 'WhatsApp' : 'Messenger';

  /// The screen of this channel.
  String get path => '/more/agents/${isWhatsApp ? 'whatsapp' : 'messenger'}/$id';

  /// The columns the app may read (the others are server only). Keep in sync with the database grant.
  static const String columns = 'id, shop_id, type, external_id, name, status, paused, pause_until, '
      'schedule, silence_minutes, reminder_delay_minutes, last_error, connected_at, '
      'display_phone, wa_mode, name_status, wa_coexistence';

  factory Channel.fromJson(Map<String, dynamic> json) {
    final rawSchedule = json['schedule'];
    return Channel(
      id: json['id'] as String,
      shopId: json['shop_id'] as String,
      type: (json['type'] as String?) ?? 'messenger',
      externalId: (json['external_id'] as String?) ?? '',
      name: (json['name'] as String?) ?? (json['type'] == 'whatsapp' ? 'WhatsApp number' : 'Facebook Page'),
      status: _status(json['status']),
      paused: json['paused'] == true,
      pauseUntil: DateTime.tryParse((json['pause_until'] as String?) ?? ''),
      schedule: rawSchedule is List
          ? rawSchedule
              .whereType<Map<dynamic, dynamic>>()
              .map((w) => ScheduleWindow.fromJson(Map<String, dynamic>.from(w)))
              .toList()
          : null,
      silenceMinutes: (json['silence_minutes'] as num?)?.toInt() ?? 30,
      reminderDelayMinutes: (json['reminder_delay_minutes'] as num?)?.toInt(),
      lastError: json['last_error'] as String?,
      displayPhone: json['display_phone'] as String?,
      waMode: WhatsAppMode.fromCode(json['wa_mode']),
      nameStatus: json['name_status'] as String?,
      coexistence: json['wa_coexistence'] == true,
    );
  }

  bool isPausedAt(DateTime now) {
    if (paused) return true;
    final until = pauseUntil;
    return until != null && until.isAfter(now);
  }

  bool isWithinScheduleAt(DateTime now) {
    final windows = schedule;
    if (windows == null || windows.isEmpty) return true;
    final clock = dhakaWeekdayAndMinutes(now);
    return windows.any((w) => w.contains(clock.weekday, clock.minutes));
  }

  ChannelLive liveAt(DateTime now) {
    if (status == ChannelStatus.disconnected) return ChannelLive.disconnected;
    if (status == ChannelStatus.needsReconnect) return ChannelLive.needsReconnect;
    if (isPausedAt(now)) return ChannelLive.paused;
    if (!isWithinScheduleAt(now)) return ChannelLive.outsideSchedule;
    return ChannelLive.active;
  }

  /// Short text for the status badge.
  String statusLabelAt(DateTime now) {
    switch (liveAt(now)) {
      case ChannelLive.active:
        return 'AI on';
      case ChannelLive.paused:
        final until = pauseUntil;
        if (paused || until == null) return 'Paused';
        return isDhakaMidnight(until) ? 'Paused until tomorrow' : 'Paused until ${dhakaClock(until)}';
      case ChannelLive.outsideSchedule:
        return 'Outside AI hours';
      case ChannelLive.needsReconnect:
        return 'Needs reconnect';
      case ChannelLive.disconnected:
        return 'Disconnected';
    }
  }
}

/// "Always on", "Sun, Mon 09:00-21:00" or "Custom hours".
String describeSchedule(List<ScheduleWindow>? schedule) {
  if (schedule == null || schedule.isEmpty) return 'Always on';
  final first = schedule.first;
  final sameHours = schedule.every((w) => w.from == first.from && w.to == first.to);
  if (!sameHours) return 'Custom hours';
  final days = schedule.map((w) => w.day).toSet().toList()..sort();
  return '${days.map((d) => weekdayShortNames[d % 7]).join(', ')} ${first.from}-${first.to}';
}

/// The kinds of pause the owner can pick. Turning the AI back on is a separate action.
enum PauseOption {
  oneHour('1h', '1 hour'),
  threeHours('3h', '3 hours'),
  today('today', 'Rest of today'),
  untilResumed('until_resumed', 'Until I turn it on');

  const PauseOption(this.code, this.label);

  final String code;
  final String label;
}

/// A Page the owner shared in the Facebook login.
class LoginPage {
  const LoginPage({required this.id, required this.name, required this.connected});

  final String id;
  final String name;

  /// "this_shop", "other_shop" or null.
  final String? connected;

  factory LoginPage.fromJson(Map<String, dynamic> json) {
    return LoginPage(
      id: (json['id'] ?? '').toString(),
      name: (json['name'] as String?) ?? 'Facebook Page',
      connected: json['connected'] as String?,
    );
  }
}

enum LoginPhase { waiting, ready, error, expired }

class LoginStatus {
  const LoginStatus({required this.phase, this.pages = const <LoginPage>[], this.error});

  final LoginPhase phase;
  final List<LoginPage> pages;
  final String? error;

  factory LoginStatus.fromJson(Map<String, dynamic> json) {
    final pages = json['pages'];
    return LoginStatus(
      phase: switch (json['status']) {
        'ready' => LoginPhase.ready,
        'error' => LoginPhase.error,
        'expired' => LoginPhase.expired,
        _ => LoginPhase.waiting,
      },
      pages: pages is List
          ? pages.whereType<Map<dynamic, dynamic>>().map((p) => LoginPage.fromJson(Map<String, dynamic>.from(p))).toList()
          : const <LoginPage>[],
      error: json['error'] as String?,
    );
  }
}

/// What start returns: the Facebook address to open and the id to poll.
class LoginStart {
  const LoginStart({required this.stateId, required this.loginUrl});

  final String stateId;
  final String loginUrl;
}

/// What the WhatsApp number's screen shows besides the channel itself: the display name review, the mode
/// and this month's use of Meta's free service messages. Comes from the server, which holds the numbers.
class WhatsAppInfo {
  const WhatsAppInfo({
    required this.nameStatus,
    required this.displayPhone,
    required this.mode,
    required this.coexistence,
    required this.used,
    required this.usable,
    required this.remaining,
    required this.freeLimit,
    required this.billedSeen,
  });

  final String? nameStatus;
  final String? displayPhone;
  final WhatsAppMode mode;
  final bool coexistence;

  /// Service messages sent this month outside a free window.
  final int used;

  /// Messages direct chats may use (the free limit minus a safety buffer).
  final int usable;
  final int remaining;
  final int freeLimit;

  /// Messages Meta reported as billed. More than zero means the free allowance is gone.
  final int billedSeen;

  factory WhatsAppInfo.fromJson(Map<String, dynamic> json) {
    int number(String key) => (json[key] as num?)?.toInt() ?? 0;
    return WhatsAppInfo(
      nameStatus: json['name_status'] as String?,
      displayPhone: json['display_phone'] as String?,
      mode: WhatsAppMode.fromCode(json['mode']),
      coexistence: json['coexistence'] == true,
      used: number('used'),
      usable: number('usable'),
      remaining: number('remaining'),
      freeLimit: number('free_limit'),
      billedSeen: number('billed_seen'),
    );
  }

  /// The free allowance for direct chats is used up (or Meta already billed a message).
  bool get allowanceUsedUp => billedSeen > 0 || remaining <= 0;
}

/// What the owner is told about Meta's display name review. Null when nothing needs doing.
String? displayNameNote(String? status) {
  switch (status) {
    case null:
    case '':
    case 'APPROVED':
    case 'AVAILABLE_WITHOUT_REVIEW':
      return null;
    case 'PENDING_REVIEW':
      return 'Meta is reviewing your display name. WhatsApp does not deliver messages until it is approved.';
    case 'DECLINED':
      return 'Meta declined your display name. Submit a new name in WhatsApp Manager.';
    case 'EXPIRED':
      return 'Your display name approval expired. Submit it again in WhatsApp Manager.';
    default:
      return 'Your display name is not approved yet. Submit the name in WhatsApp Manager.';
  }
}

/// What starting a WhatsApp signup returns: the address to open and the id to poll.
class WhatsAppSignupStart {
  const WhatsAppSignupStart({required this.stateId, required this.connectUrl});

  final String stateId;
  final String connectUrl;
}

class WhatsAppSignupStatus {
  const WhatsAppSignupStatus({required this.phase, this.channelId, this.name, this.error});

  final LoginPhase phase;
  final String? channelId;
  final String? name;
  final String? error;

  factory WhatsAppSignupStatus.fromJson(Map<String, dynamic> json) {
    return WhatsAppSignupStatus(
      phase: switch (json['status']) {
        'ready' => LoginPhase.ready,
        'error' => LoginPhase.error,
        'expired' => LoginPhase.expired,
        _ => LoginPhase.waiting,
      },
      channelId: json['channel_id'] as String?,
      name: json['name'] as String?,
      error: json['error'] as String?,
    );
  }
}

/// One customer chat on a channel, for the owner's list.
class ChannelConversation {
  const ChannelConversation({
    required this.id,
    required this.customerName,
    required this.lastCustomerMsgAt,
    required this.blocked,
    required this.state,
  });

  final String id;
  final String? customerName;
  final DateTime? lastCustomerMsgAt;
  final bool blocked;

  /// open, ordered or closed.
  final String state;

  static const String columns = 'id, customer_name, last_customer_msg_at, blocked, state';

  String get displayName => (customerName == null || customerName!.trim().isEmpty) ? 'Customer' : customerName!;

  factory ChannelConversation.fromJson(Map<String, dynamic> json) {
    return ChannelConversation(
      id: json['id'] as String,
      customerName: json['customer_name'] as String?,
      lastCustomerMsgAt: DateTime.tryParse((json['last_customer_msg_at'] as String?) ?? ''),
      blocked: json['blocked'] == true,
      state: (json['state'] as String?) ?? 'open',
    );
  }
}
