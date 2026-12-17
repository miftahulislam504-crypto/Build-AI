import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/choice_group.dart';
import 'package:build_ai/core/widgets/confirm_dialog.dart';
import 'package:build_ai/core/widgets/empty_state.dart';
import 'package:build_ai/core/widgets/form_label.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/core/widgets/status_badge.dart';
import 'package:build_ai/features/channels/application/channel_providers.dart';
import 'package:build_ai/features/channels/data/channel_repository.dart';
import 'package:build_ai/features/channels/domain/channel.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

String _two(int n) => n.toString().padLeft(2, '0');

String _formatTime(TimeOfDay t) => '${_two(t.hour)}:${_two(t.minute)}';

TimeOfDay _parseTime(String hhmm, TimeOfDay fallback) {
  final parts = hhmm.split(':');
  if (parts.length != 2) return fallback;
  final h = int.tryParse(parts[0]);
  final m = int.tryParse(parts[1]);
  if (h == null || m == null) return fallback;
  return TimeOfDay(hour: h, minute: m);
}

String _silenceLabel(int minutes) {
  if (minutes < 60) return '$minutes min';
  final hours = minutes ~/ 60;
  return hours == 1 ? '1 hour' : '$hours hours';
}

String _reminderLabel(int? minutes) => minutes == null ? 'Off' : _silenceLabel(minutes);

/// One connected Page or WhatsApp number: status, pause, AI hours, quiet time, reminders, chats and disconnect.
/// For WhatsApp it also shows the display name review, the mode and the free message use.
class ChannelScreen extends ConsumerStatefulWidget {
  const ChannelScreen({super.key, required this.channelId});

  final String channelId;

  @override
  ConsumerState<ChannelScreen> createState() => _ChannelScreenState();
}

class _ChannelScreenState extends ConsumerState<ChannelScreen> {
  static const List<int> _silenceOptions = <int>[15, 30, 60, 120, 240];
  static const List<int?> _reminderOptions = <int?>[null, 30, 60, 180];

  bool _busy = false;
  String? _error;

  bool _scheduleSynced = false;
  bool _scheduleOn = false;
  Set<int> _days = <int>{0, 1, 2, 3, 4, 5, 6};
  TimeOfDay _from = const TimeOfDay(hour: 9, minute: 0);
  TimeOfDay _to = const TimeOfDay(hour: 21, minute: 0);

  ChannelRepository get _repo => ref.read(channelRepositoryProvider);

  /// Runs a change, then refreshes the channel. Shows the problem in words if it fails.
  Future<void> _run(Future<void> Function() action) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await action();
      ref.invalidate(channelProvider(widget.channelId));
      ref.invalidate(channelsProvider);
      ref.invalidate(whatsAppInfoProvider(widget.channelId));
    } on ChannelException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _syncSchedule(List<ScheduleWindow>? schedule) {
    _scheduleSynced = true;
    if (schedule == null || schedule.isEmpty) {
      _scheduleOn = false;
      return;
    }
    _scheduleOn = true;
    final first = schedule.first;
    final same = schedule.every((w) => w.from == first.from && w.to == first.to);
    if (same) {
      _days = schedule.map((w) => w.day).toSet();
      _from = _parseTime(first.from, _from);
      _to = _parseTime(first.to, _to);
    }
  }

  Future<void> _pickTime({required bool from}) async {
    final picked = await showTimePicker(context: context, initialTime: from ? _from : _to);
    if (picked == null || !mounted) return;
    setState(() {
      if (from) {
        _from = picked;
      } else {
        _to = picked;
      }
    });
  }

  Future<void> _saveHours() async {
    if (_days.isEmpty) {
      setState(() => _error = 'Pick at least one day.');
      return;
    }
    final fromMinutes = _from.hour * 60 + _from.minute;
    final toMinutes = _to.hour * 60 + _to.minute;
    if (fromMinutes >= toMinutes) {
      setState(() => _error = 'The end time must be after the start time.');
      return;
    }
    final days = _days.toList()..sort();
    final windows = <ScheduleWindow>[
      for (final day in days) ScheduleWindow(day: day, from: _formatTime(_from), to: _formatTime(_to)),
    ];
    await _run(() => _repo.setSchedule(widget.channelId, windows));
  }

  Future<void> _disconnect(Channel channel) async {
    final ok = await confirmDialog(
      context,
      title: 'Disconnect ${channel.name}?',
      message: channel.isWhatsApp
          ? 'The AI stops at once and the saved access to your WhatsApp number is deleted. '
              'Messages that arrive later are not read. You can connect the number again later.'
          : 'The AI stops at once and the saved access to your Page is deleted. '
              'Messages that arrive later are not read. You can connect the Page again later.',
      confirmLabel: 'Disconnect',
    );
    if (!ok || !mounted) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await _repo.disconnect(channel.id);
      ref.invalidate(channelsProvider);
      if (mounted) context.go('/more/agents');
    } on ChannelException catch (e) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = e.message;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final channelAsync = ref.watch(channelProvider(widget.channelId));

    return channelAsync.when(
      loading: () => ScreenScaffold(
        title: 'Channel',
        onBack: () => context.go('/more/agents'),
        backLabel: 'Agents',
        children: const <Widget>[
          Padding(
            padding: EdgeInsets.all(AppSpacing.xl),
            child: Center(child: CircularProgressIndicator()),
          ),
        ],
      ),
      error: (error, stack) => ScreenScaffold(
        title: 'Channel',
        onBack: () => context.go('/more/agents'),
        backLabel: 'Agents',
        children: <Widget>[
          EmptyState(
            icon: Icons.error_outline,
            title: 'Could not load this channel',
            message: 'Check your connection and try again.',
            actionLabel: 'Try again',
            onAction: () => ref.invalidate(channelProvider(widget.channelId)),
          ),
        ],
      ),
      data: (channel) {
        if (channel == null || channel.status == ChannelStatus.disconnected) {
          return ScreenScaffold(
            title: 'Channel',
            onBack: () => context.go('/more/agents'),
            backLabel: 'Agents',
            children: const <Widget>[
              EmptyState(
                icon: Icons.link_off,
                title: 'This channel is not connected',
                message: 'Go back to Agents to connect a Page or a WhatsApp number.',
              ),
            ],
          );
        }
        if (!_scheduleSynced) _syncSchedule(channel.schedule);
        return _content(context, channel);
      },
    );
  }

  /// WhatsApp only: display name review, which chats the AI answers and this month's free message use.
  List<Widget> _whatsAppSection(BuildContext context, Channel channel) {
    final text = Theme.of(context).textTheme;
    final info = ref.watch(whatsAppInfoProvider(channel.id));
    final nameStatus = info.valueOrNull?.nameStatus ?? channel.nameStatus;
    final nameNote = displayNameNote(nameStatus);
    final mode = info.valueOrNull?.mode ?? channel.waMode;

    return <Widget>[
      if (nameNote != null) ...<Widget>[
        InlineNotice.info(nameNote),
        const SizedBox(height: AppSpacing.s),
        AppButton(
          label: 'Check the name status again',
          style: AppButtonStyle.outlined,
          loading: _busy,
          onPressed: _busy ? null : () => _run(() async => ref.read(channelRepositoryProvider).whatsAppInfo(channel.id, refresh: true)),
        ),
        const SizedBox(height: AppSpacing.l),
      ],
      const Divider(),
      const FormLabel(
        'Which chats the AI answers',
        help: 'Ads only: chats that start from a Click-to-WhatsApp ad or a Page button, while Meta\'s free window is open. '
            'Ads and direct: customers who message your number directly as well. Direct chats use Meta\'s free monthly '
            'allowance and stop by themselves before it runs out.',
      ),
      ChoiceGroup<WhatsAppMode>(
        options: WhatsAppMode.values,
        selected: mode,
        labelOf: (m) => m == WhatsAppMode.adsOnly ? 'Ads only' : 'Ads and direct',
        onChanged: (m) {
          if (!_busy && m != mode) _run(() => _repo.setWhatsAppMode(channel.id, m));
        },
      ),
      const SizedBox(height: AppSpacing.m),
      info.when(
        loading: () => const SizedBox.shrink(),
        error: (error, stack) => const SizedBox.shrink(),
        data: (data) {
          final limit = data.usable <= 0 ? 1 : data.usable;
          final ratio = (data.used / limit).clamp(0.0, 1.0);
          return Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              Text('Direct chat messages this month: ${data.used} of ${data.usable}', style: text.bodyMedium),
              const SizedBox(height: AppSpacing.s),
              LinearProgressIndicator(value: ratio, minHeight: 4, color: AppColors.black, backgroundColor: AppColors.gray200),
              const SizedBox(height: AppSpacing.s),
              Text(
                data.allowanceUsedUp
                    ? 'The free allowance for direct chats is used up for this month. Ad chats are still answered.'
                    : 'Ad chats do not count here. Meta\'s free allowance is ${data.freeLimit} service messages a month; '
                        'the AI stops answering direct chats a little before it runs out and tells you.',
                style: text.bodySmall?.copyWith(color: AppColors.gray500),
              ),
            ],
          );
        },
      ),
      const SizedBox(height: AppSpacing.m),
      Text(
        'Meta bills its own message charges directly to you. EZ Sales AI only provides the AI reply service of your plan.',
        style: text.bodySmall?.copyWith(color: AppColors.gray500),
      ),
      const SizedBox(height: AppSpacing.l),
    ];
  }

  Widget _content(BuildContext context, Channel channel) {
    final text = Theme.of(context).textTheme;
    final now = DateTime.now();
    final live = channel.liveAt(now);
    final pausedNow = channel.isPausedAt(now);
    final whatsApp = channel.isWhatsApp;
    final provider = whatsApp ? 'WhatsApp' : 'Facebook';
    final thing = whatsApp ? 'number' : 'Page';

    return ScreenScaffold(
      title: channel.name,
      subtitle: whatsApp ? 'WhatsApp Business${channel.displayPhone == null ? '' : ' - ${channel.displayPhone}'}' : 'Facebook Messenger',
      onBack: () => context.go('/more/agents'),
      backLabel: 'Agents',
      children: <Widget>[
        Align(
          alignment: Alignment.centerLeft,
          child: StatusBadge(label: channel.statusLabelAt(now), filled: live == ChannelLive.active),
        ),
        const SizedBox(height: AppSpacing.l),
        if (_error != null) ...<Widget>[
          InlineNotice.error(_error!),
          const SizedBox(height: AppSpacing.l),
        ],
        if (live == ChannelLive.needsReconnect) ...<Widget>[
          InlineNotice.error(
            channel.lastError == null || channel.lastError!.isEmpty
                ? '$provider rejected the saved connection. The AI cannot answer until you connect the $thing again.'
                : 'The AI cannot answer until you connect the $thing again. $provider said: ${channel.lastError}',
          ),
          const SizedBox(height: AppSpacing.m),
          AppButton(
            label: 'Connect again',
            onPressed: () => context.go(whatsApp ? '/more/agents/connect-whatsapp' : '/more/agents/connect'),
          ),
          const SizedBox(height: AppSpacing.l),
        ] else if (channel.lastError != null && channel.lastError!.isNotEmpty) ...<Widget>[
          InlineNotice.info('Last problem reported by $provider: ${channel.lastError}'),
          const SizedBox(height: AppSpacing.l),
        ],
        if (whatsApp) ..._whatsAppSection(context, channel),
        const Divider(),
        const FormLabel(
          'Pause the AI',
          help: 'While paused, messages are not read or saved, and no replies are used from your plan.',
        ),
        if (pausedNow) ...<Widget>[
          AppButton(
            label: 'Turn the AI on again',
            loading: _busy,
            onPressed: _busy ? null : () => _run(() => _repo.resume(channel.id)),
          ),
          const SizedBox(height: AppSpacing.m),
        ],
        ChoiceGroup<PauseOption>(
          options: PauseOption.values,
          selected: null,
          labelOf: (option) => option.label,
          onChanged: (option) {
            if (!_busy) _run(() => _repo.pause(channel.id, option));
          },
        ),
        const SizedBox(height: AppSpacing.l),
        const Divider(),
        const FormLabel(
          'AI hours',
          help: 'The days and hours (Bangladesh time) when the AI answers. Outside them it stays silent '
              'and you answer yourself.',
        ),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: const Text('Only reply during set hours'),
          subtitle: Text(_scheduleOn ? 'Now: ${describeSchedule(channel.schedule)}' : 'Off. The AI answers at any time.'),
          value: _scheduleOn,
          onChanged: _busy
              ? null
              : (value) {
                  setState(() => _scheduleOn = value);
                  if (!value) _run(() => _repo.setSchedule(channel.id, null));
                },
        ),
        if (_scheduleOn) ...<Widget>[
          const SizedBox(height: AppSpacing.s),
          MultiChoiceGroup<int>(
            options: const <int>[0, 1, 2, 3, 4, 5, 6],
            selected: _days,
            labelOf: (day) => weekdayShortNames[day],
            onChanged: (days) => setState(() => _days = days),
          ),
          const SizedBox(height: AppSpacing.m),
          Row(
            children: <Widget>[
              Expanded(
                child: AppButton(
                  label: 'From ${_formatTime(_from)}',
                  style: AppButtonStyle.outlined,
                  onPressed: () => _pickTime(from: true),
                ),
              ),
              const SizedBox(width: AppSpacing.m),
              Expanded(
                child: AppButton(
                  label: 'To ${_formatTime(_to)}',
                  style: AppButtonStyle.outlined,
                  onPressed: () => _pickTime(from: false),
                ),
              ),
            ],
          ),
          const SizedBox(height: AppSpacing.m),
          AppButton(label: 'Save hours', loading: _busy, onPressed: _busy ? null : _saveHours),
        ],
        const SizedBox(height: AppSpacing.l),
        const Divider(),
        FormLabel(
          'Quiet time after you reply',
          help: whatsApp
              ? 'When you write to a customer yourself in the WhatsApp Business app, the AI stays quiet in that chat for this long.'
              : 'When you write to a customer yourself in your Page inbox, the AI stays quiet in that chat for this long.',
        ),
        ChoiceGroup<int>(
          options: _silenceOptions,
          selected: channel.silenceMinutes,
          labelOf: _silenceLabel,
          onChanged: (minutes) {
            if (!_busy) _run(() => _repo.setSilenceMinutes(channel.id, minutes));
          },
        ),
        const SizedBox(height: AppSpacing.l),
        const Divider(),
        const FormLabel(
          'Reminder for unfinished orders',
          help: 'Sends one reminder when a customer leaves an order half finished. Never between 10 PM and 8 AM, '
              'and only within 24 hours of their last message. Off by default.',
        ),
        ChoiceGroup<int?>(
          options: _reminderOptions,
          selected: channel.reminderDelayMinutes,
          labelOf: _reminderLabel,
          onChanged: (minutes) {
            if (!_busy) _run(() => _repo.setReminderDelay(channel.id, minutes));
          },
        ),
        const SizedBox(height: AppSpacing.l),
        const Divider(),
        InkWell(
          onTap: () => context.go('${channel.path}/chats'),
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: AppSpacing.l),
            child: Row(
              children: <Widget>[
                const Icon(Icons.forum_outlined, size: 24),
                const SizedBox(width: AppSpacing.l),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: <Widget>[
                      Text('Customer chats', style: text.titleMedium),
                      Text(
                        'Read what the AI said and block a customer.',
                        style: text.bodyMedium?.copyWith(color: AppColors.gray500),
                      ),
                    ],
                  ),
                ),
                const Icon(Icons.chevron_right),
              ],
            ),
          ),
        ),
        const Divider(),
        const SizedBox(height: AppSpacing.l),
        Text(
          'Replies on this ${whatsApp ? 'number' : 'Page'} count against the daily AI replies of your plan.',
          style: text.bodySmall?.copyWith(color: AppColors.gray500),
        ),
        const SizedBox(height: AppSpacing.l),
        AppButton(
          label: whatsApp ? 'Disconnect this number' : 'Disconnect this Page',
          style: AppButtonStyle.outlined,
          icon: Icons.link_off,
          onPressed: _busy ? null : () => _disconnect(channel),
        ),
      ],
    );
  }
}
