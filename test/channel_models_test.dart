import 'package:build_ai/core/utils/dhaka_time.dart';
import 'package:build_ai/features/channels/domain/channel.dart';
import 'package:flutter_test/flutter_test.dart';

Map<String, dynamic> _row({Map<String, dynamic>? over}) {
  return <String, dynamic>{
    'id': 'c1',
    'shop_id': 's1',
    'type': 'messenger',
    'external_id': '100000000000001',
    'name': 'Rongdhonu',
    'status': 'connected',
    'paused': false,
    'pause_until': null,
    'schedule': null,
    'silence_minutes': 30,
    'reminder_delay_minutes': null,
    'last_error': null,
    ...?over,
  };
}

// 2026-11-18 06:00 UTC is Wednesday 12:00 in Dhaka (UTC+6).
final DateTime _noonWednesday = DateTime.utc(2026, 11, 18, 6, 0);

void main() {
  group('Dhaka clock helpers', () {
    test('weekday uses 0 for Sunday and the Dhaka day, not the UTC day', () {
      expect(dhakaWeekdayAndMinutes(_noonWednesday), (weekday: 3, minutes: 720));
      expect(dhakaWeekdayAndMinutes(DateTime.utc(2026, 11, 22, 6, 0)).weekday, 0);
      // 19:00 UTC on Wednesday is already 01:00 on Thursday in Dhaka.
      expect(dhakaWeekdayAndMinutes(DateTime.utc(2026, 11, 18, 19, 0)), (weekday: 4, minutes: 60));
    });

    test('clock text and midnight', () {
      expect(dhakaClock(DateTime.utc(2026, 11, 18, 9, 40)), '3:40 PM');
      expect(dhakaClock(DateTime.utc(2026, 11, 18, 18, 0)), '12:00 AM');
      expect(dhakaClock(DateTime.utc(2026, 11, 18, 6, 5)), '12:05 PM');
      expect(isDhakaMidnight(DateTime.utc(2026, 11, 18, 18, 0)), isTrue);
      expect(isDhakaMidnight(DateTime.utc(2026, 11, 18, 18, 1)), isFalse);
    });
  });

  group('Channel', () {
    test('reads a database row', () {
      final channel = Channel.fromJson(_row(over: <String, dynamic>{
        'schedule': <Map<String, dynamic>>[
          <String, dynamic>{'day': 1, 'from': '09:00', 'to': '21:00'},
        ],
        'reminder_delay_minutes': 60,
        'silence_minutes': 45,
      }));
      expect(channel.name, 'Rongdhonu');
      expect(channel.status, ChannelStatus.connected);
      expect(channel.schedule!.single.day, 1);
      expect(channel.reminderDelayMinutes, 60);
      expect(channel.silenceMinutes, 45);
    });

    test('the columns the app reads never include server-only data', () {
      expect(Channel.columns.contains('fb_user_id'), isFalse);
      expect(Channel.columns.contains('token'), isFalse);
      expect(Channel.columns.contains('ciphertext'), isFalse);
    });

    test('live state: on, paused until resumed, timed pause, outside hours, needs reconnect', () {
      expect(Channel.fromJson(_row()).liveAt(_noonWednesday), ChannelLive.active);
      expect(Channel.fromJson(_row(over: <String, dynamic>{'paused': true})).liveAt(_noonWednesday), ChannelLive.paused);

      final timed = Channel.fromJson(_row(over: <String, dynamic>{'pause_until': '2026-11-18T07:00:00Z'}));
      expect(timed.liveAt(_noonWednesday), ChannelLive.paused);
      expect(timed.liveAt(DateTime.utc(2026, 11, 18, 7, 1)), ChannelLive.active);

      final thursdayOnly = Channel.fromJson(_row(over: <String, dynamic>{
        'schedule': <Map<String, dynamic>>[
          <String, dynamic>{'day': 4, 'from': '09:00', 'to': '21:00'},
        ],
      }));
      expect(thursdayOnly.liveAt(_noonWednesday), ChannelLive.outsideSchedule);

      expect(Channel.fromJson(_row(over: <String, dynamic>{'status': 'needs_reconnect'})).liveAt(_noonWednesday),
          ChannelLive.needsReconnect);
      expect(Channel.fromJson(_row(over: <String, dynamic>{'status': 'disconnected'})).liveAt(_noonWednesday),
          ChannelLive.disconnected);
    });

    test('schedule windows end exclusive and use the Dhaka clock', () {
      final channel = Channel.fromJson(_row(over: <String, dynamic>{
        'schedule': <Map<String, dynamic>>[
          <String, dynamic>{'day': 3, 'from': '09:00', 'to': '12:00'},
        ],
      }));
      expect(channel.isWithinScheduleAt(DateTime.utc(2026, 11, 18, 3, 0)), isTrue); // 09:00
      expect(channel.isWithinScheduleAt(DateTime.utc(2026, 11, 18, 5, 59)), isTrue); // 11:59
      expect(channel.isWithinScheduleAt(_noonWednesday), isFalse); // 12:00
    });

    test('status labels', () {
      expect(Channel.fromJson(_row()).statusLabelAt(_noonWednesday), 'AI on');
      expect(Channel.fromJson(_row(over: <String, dynamic>{'paused': true})).statusLabelAt(_noonWednesday), 'Paused');
      expect(
        Channel.fromJson(_row(over: <String, dynamic>{'pause_until': '2026-11-18T09:40:00Z'})).statusLabelAt(_noonWednesday),
        'Paused until 3:40 PM',
      );
      expect(
        Channel.fromJson(_row(over: <String, dynamic>{'pause_until': '2026-11-18T18:00:00Z'})).statusLabelAt(_noonWednesday),
        'Paused until tomorrow',
      );
      expect(Channel.fromJson(_row(over: <String, dynamic>{'status': 'needs_reconnect'})).statusLabelAt(_noonWednesday),
          'Needs reconnect');
    });

    test('describeSchedule', () {
      expect(describeSchedule(null), 'Always on');
      expect(describeSchedule(const <ScheduleWindow>[]), 'Always on');
      expect(
        describeSchedule(const <ScheduleWindow>[
          ScheduleWindow(day: 6, from: '09:00', to: '21:00'),
          ScheduleWindow(day: 0, from: '09:00', to: '21:00'),
        ]),
        'Sun, Sat 09:00-21:00',
      );
      expect(
        describeSchedule(const <ScheduleWindow>[
          ScheduleWindow(day: 1, from: '09:00', to: '21:00'),
          ScheduleWindow(day: 2, from: '10:00', to: '18:00'),
        ]),
        'Custom hours',
      );
    });

    test('pause options match what the server accepts', () {
      expect(PauseOption.values.map((o) => o.code).toList(), <String>['1h', '3h', 'today', 'until_resumed']);
    });
  });

  group('Facebook login models', () {
    test('status: waiting, ready with pages, error, expired', () {
      expect(LoginStatus.fromJson(<String, dynamic>{'status': 'waiting'}).phase, LoginPhase.waiting);
      final ready = LoginStatus.fromJson(<String, dynamic>{
        'status': 'ready',
        'pages': <Map<String, dynamic>>[
          <String, dynamic>{'id': '1', 'name': 'One', 'connected': null},
          <String, dynamic>{'id': 2, 'name': 'Two', 'connected': 'other_shop'},
        ],
      });
      expect(ready.phase, LoginPhase.ready);
      expect(ready.pages.map((p) => p.id).toList(), <String>['1', '2']);
      expect(ready.pages.last.connected, 'other_shop');
      final failed = LoginStatus.fromJson(<String, dynamic>{'status': 'error', 'error': 'Facebook login was cancelled.'});
      expect(failed.phase, LoginPhase.error);
      expect(failed.error, 'Facebook login was cancelled.');
      expect(LoginStatus.fromJson(<String, dynamic>{'status': 'expired'}).phase, LoginPhase.expired);
    });
  });

  group('ChannelConversation', () {
    test('shows a plain name when the customer has none', () {
      final named = ChannelConversation.fromJson(<String, dynamic>{
        'id': 'a',
        'customer_name': 'Rahim Uddin',
        'last_customer_msg_at': '2026-11-18T06:00:00Z',
        'blocked': false,
        'state': 'open',
      });
      expect(named.displayName, 'Rahim Uddin');
      expect(named.lastCustomerMsgAt, DateTime.utc(2026, 11, 18, 6));
      final unnamed = ChannelConversation.fromJson(<String, dynamic>{'id': 'b', 'customer_name': ' ', 'blocked': true});
      expect(unnamed.displayName, 'Customer');
      expect(unnamed.blocked, isTrue);
      expect(unnamed.state, 'open');
    });
  });

  group('WhatsApp channel', () {
    test('reads the WhatsApp columns and builds the screen path', () {
      final channel = Channel.fromJson(_row(over: <String, dynamic>{
        'id': 'w1',
        'type': 'whatsapp',
        'name': 'Rongdhonu Shop',
        'display_phone': '+880 1712-345678',
        'wa_mode': 'ads_and_direct',
        'name_status': 'PENDING_REVIEW',
        'wa_coexistence': true,
      }));
      expect(channel.isWhatsApp, isTrue);
      expect(channel.platformLabel, 'WhatsApp');
      expect(channel.path, '/more/agents/whatsapp/w1');
      expect(channel.displayPhone, '+880 1712-345678');
      expect(channel.waMode, WhatsAppMode.adsAndDirect);
      expect(channel.nameStatus, 'PENDING_REVIEW');
      expect(channel.coexistence, isTrue);
    });

    test('a Messenger page keeps its path and the safe WhatsApp defaults', () {
      final page = Channel.fromJson(_row());
      expect(page.isWhatsApp, isFalse);
      expect(page.platformLabel, 'Messenger');
      expect(page.path, '/more/agents/messenger/c1');
      expect(page.waMode, WhatsAppMode.adsOnly);
      expect(page.nameStatus, isNull);
      expect(page.coexistence, isFalse);
      expect(Channel.columns, contains('wa_mode'));
    });

    test('the mode code defaults to ads only', () {
      expect(WhatsAppMode.fromCode('ads_and_direct'), WhatsAppMode.adsAndDirect);
      expect(WhatsAppMode.fromCode('ads_only'), WhatsAppMode.adsOnly);
      expect(WhatsAppMode.fromCode(null), WhatsAppMode.adsOnly);
      expect(WhatsAppMode.adsAndDirect.code, 'ads_and_direct');
    });

    test('display name notes appear only when something needs doing', () {
      expect(displayNameNote(null), isNull);
      expect(displayNameNote('APPROVED'), isNull);
      expect(displayNameNote('AVAILABLE_WITHOUT_REVIEW'), isNull);
      expect(displayNameNote('PENDING_REVIEW'), contains('reviewing'));
      expect(displayNameNote('DECLINED'), contains('WhatsApp Manager'));
      expect(displayNameNote('EXPIRED'), contains('again'));
      expect(displayNameNote('NONE'), contains('WhatsApp Manager'));
    });

    test('the info answer shows the free allowance and when it is used up', () {
      final info = WhatsAppInfo.fromJson(<String, dynamic>{
        'ok': true,
        'name_status': 'APPROVED',
        'display_phone': '+880 1712-345678',
        'mode': 'ads_and_direct',
        'coexistence': false,
        'used': 120,
        'usable': 900,
        'remaining': 780,
        'free_limit': 1000,
        'billed_seen': 0,
      });
      expect(info.mode, WhatsAppMode.adsAndDirect);
      expect(info.used, 120);
      expect(info.usable, 900);
      expect(info.freeLimit, 1000);
      expect(info.allowanceUsedUp, isFalse);

      final spent = WhatsAppInfo.fromJson(<String, dynamic>{'used': 900, 'usable': 900, 'remaining': 0, 'free_limit': 1000});
      expect(spent.allowanceUsedUp, isTrue);
      final billed = WhatsAppInfo.fromJson(<String, dynamic>{'used': 5, 'usable': 900, 'remaining': 895, 'billed_seen': 1});
      expect(billed.allowanceUsedUp, isTrue);
      expect(WhatsAppInfo.fromJson(<String, dynamic>{}).mode, WhatsAppMode.adsOnly);
    });

    test('signup status maps the server words', () {
      final ready = WhatsAppSignupStatus.fromJson(<String, dynamic>{'status': 'ready', 'channel_id': 'w1', 'name': 'Rongdhonu Shop'});
      expect(ready.phase, LoginPhase.ready);
      expect(ready.channelId, 'w1');
      expect(ready.name, 'Rongdhonu Shop');
      final failed = WhatsAppSignupStatus.fromJson(<String, dynamic>{'status': 'error', 'error': 'The WhatsApp signup was cancelled.'});
      expect(failed.phase, LoginPhase.error);
      expect(failed.error, 'The WhatsApp signup was cancelled.');
      expect(WhatsAppSignupStatus.fromJson(<String, dynamic>{'status': 'expired'}).phase, LoginPhase.expired);
      expect(WhatsAppSignupStatus.fromJson(<String, dynamic>{'status': 'waiting'}).phase, LoginPhase.waiting);
    });
  });
}
