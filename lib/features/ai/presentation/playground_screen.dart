import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/features/ai/application/ai_providers.dart';
import 'package:build_ai/features/ai/data/ai_repository.dart';
import 'package:build_ai/features/ai/domain/ai_models.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

/// Example messages, written the way customers really write (Bengali, Banglish and English).
const List<String> playgroundSamples = <String>[
  'genji ache ki',
  'x ponno ache naki?',
  'eta ki pauya jabe?',
  'kobe asbe amr ponno?',
  'ডেলিভারি চার্জ কত?',
  'Do you have a leather wallet?',
];

/// A message shown before the live stream has delivered it.
class _LocalEntry {
  _LocalEntry(this.role, this.text, {this.reply});

  final ChatRole role;
  final String text;
  final PlaygroundReply? reply;
}

/// Talk to your own AI agent as if you were a customer. Nothing is sent to anyone.
class PlaygroundScreen extends ConsumerStatefulWidget {
  const PlaygroundScreen({super.key});

  @override
  ConsumerState<PlaygroundScreen> createState() => _PlaygroundScreenState();
}

class _PlaygroundScreenState extends ConsumerState<PlaygroundScreen> {
  final TextEditingController _input = TextEditingController();
  final ScrollController _scroll = ScrollController();

  String? _conversationId;
  bool _sending = false;
  String? _error;
  int _shownRows = 0;

  /// Messages and replies this screen already knows about, until the stream has them too.
  final List<_LocalEntry> _extras = <_LocalEntry>[];

  /// Short notes under an AI reply ("A test order was created"), keyed by the reply text.
  final Map<String, List<String>> _footnotes = <String, List<String>>{};

  @override
  void dispose() {
    _input.dispose();
    _scroll.dispose();
    super.dispose();
  }

  void _scrollToEnd() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scroll.hasClients) _scroll.jumpTo(_scroll.position.maxScrollExtent);
    });
  }

  Future<void> _send([String? preset]) async {
    final text = (preset ?? _input.text).trim();
    if (text.isEmpty || _sending) return;

    setState(() {
      _sending = true;
      _error = null;
      _extras.add(_LocalEntry(ChatRole.customer, text));
      _input.clear();
    });
    _scrollToEnd();

    try {
      final reply = await ref.read(aiRepositoryProvider).sendTestMessage(
            conversationId: _conversationId,
            message: text,
          );
      if (!mounted) return;
      setState(() {
        _sending = false;
        if (reply.conversationId != null) _conversationId = reply.conversationId;
        if (reply.hasReply) {
          _extras.add(_LocalEntry(ChatRole.assistant, reply.reply!, reply: reply));
          final notes = <String>[
            if (reply.orderPlaced) 'A test order was created. It is saved with the source "playground".',
            if (reply.ownerQuestions > 0) 'A question was sent to your Inbox.',
            if (reply.status == 'fallback_owner') 'The AI could not answer safely, so it asked you.',
          ];
          if (notes.isNotEmpty) _footnotes[reply.reply!] = notes;
          _error = null;
        } else {
          _error = reply.problemText;
        }
      });
    } on AiException catch (e) {
      if (mounted) {
        setState(() {
          _sending = false;
          _error = e.message;
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() {
          _sending = false;
          _error = 'Could not reach the AI. Check your connection and try again.';
        });
      }
    }
    _scrollToEnd();
  }

  Future<void> _newChat() async {
    final id = _conversationId;
    setState(() {
      _conversationId = null;
      _extras.clear();
      _footnotes.clear();
      _error = null;
      _shownRows = 0;
    });
    if (id != null) {
      try {
        await ref.read(aiRepositoryProvider).deleteConversation(id);
      } catch (_) {
        // The old chat stays in the database; it is only a test chat.
      }
    }
  }

  /// Streamed messages first, then anything the stream has not delivered yet.
  List<_Row> _rows(List<ChatMessage> streamed) {
    final rows = <_Row>[for (final m in streamed) _Row(m.role, m.text, tools: m.tools, inTok: m.inputTokens, outTok: m.outputTokens)];
    final remaining = List<ChatMessage>.of(streamed);
    for (final e in _extras) {
      final at = remaining.indexWhere((m) => m.role == e.role && m.text == e.text);
      if (at >= 0) {
        remaining.removeAt(at);
        continue;
      }
      rows.add(_Row(e.role, e.text, tools: e.reply?.tools ?? const <String>[], inTok: e.reply?.inputTokens, outTok: e.reply?.outputTokens));
    }
    return rows;
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final id = _conversationId;
    final streamed = id == null ? const <ChatMessage>[] : (ref.watch(conversationMessagesProvider(id)).valueOrNull ?? const <ChatMessage>[]);
    final rows = _rows(streamed);
    if (rows.length != _shownRows) {
      _shownRows = rows.length;
      _scrollToEnd();
    }

    return SafeArea(
      bottom: false,
      child: Align(
        alignment: Alignment.topCenter,
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: AppLayout.maxContentWidth),
          child: Column(
            children: <Widget>[
              Padding(
                padding: const EdgeInsets.fromLTRB(AppSpacing.l, AppSpacing.l, AppSpacing.l, AppSpacing.s),
                child: Row(
                  children: <Widget>[
                    TextButton.icon(
                      onPressed: () => context.go('/more'),
                      icon: const Icon(Icons.arrow_back, size: 18),
                      label: const Text('More'),
                    ),
                    const Spacer(),
                    AppButton(
                      label: 'New chat',
                      icon: Icons.refresh,
                      style: AppButtonStyle.outlined,
                      onPressed: _sending || rows.isEmpty ? null : _newChat,
                    ),
                  ],
                ),
              ),
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: AppSpacing.l),
                child: Align(
                  alignment: Alignment.centerLeft,
                  child: Semantics(
                    header: true,
                    child: Text('AI Playground', style: text.headlineMedium),
                  ),
                ),
              ),
              const SizedBox(height: AppSpacing.m),
              Expanded(
                child: ListView(
                  controller: _scroll,
                  padding: const EdgeInsets.symmetric(horizontal: AppSpacing.l),
                  children: <Widget>[
                    const InlineNotice.info(
                      'This is a test chat. Write as a customer would. Nothing is sent to anyone.',
                    ),
                    const SizedBox(height: AppSpacing.l),
                    if (rows.isEmpty) ...<Widget>[
                      Text('Try one of these', style: text.titleSmall),
                      const SizedBox(height: AppSpacing.s),
                      Wrap(
                        spacing: AppSpacing.s,
                        runSpacing: AppSpacing.s,
                        children: <Widget>[
                          for (final sample in playgroundSamples)
                            OutlinedButton(
                              onPressed: _sending ? null : () => _send(sample),
                              child: Text(sample),
                            ),
                        ],
                      ),
                    ],
                    for (final row in rows) ...<Widget>[
                      _Bubble(row: row),
                      for (final note in _footnotes[row.text] ?? const <String>[])
                        if (row.role == ChatRole.assistant)
                          Padding(
                            padding: const EdgeInsets.only(bottom: AppSpacing.s),
                            child: InlineNotice.info(note),
                          ),
                    ],
                    if (_sending)
                      Padding(
                        padding: const EdgeInsets.symmetric(vertical: AppSpacing.m),
                        child: Text('The AI is typing...', style: text.bodyMedium?.copyWith(color: AppColors.gray500)),
                      ),
                    if (_error != null)
                      Padding(
                        padding: const EdgeInsets.only(bottom: AppSpacing.m),
                        child: InlineNotice.error(_error!),
                      ),
                    const SizedBox(height: AppSpacing.m),
                  ],
                ),
              ),
              Padding(
                padding: const EdgeInsets.fromLTRB(AppSpacing.l, AppSpacing.s, AppSpacing.l, AppSpacing.l),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: <Widget>[
                    Expanded(
                      child: TextField(
                        controller: _input,
                        enabled: !_sending,
                        minLines: 1,
                        maxLines: 4,
                        maxLength: 1500,
                        keyboardType: TextInputType.text,
                        textInputAction: TextInputAction.send,
                        onSubmitted: (_) => _send(),
                        decoration: const InputDecoration(hintText: 'Write as a customer', counterText: ''),
                      ),
                    ),
                    const SizedBox(width: AppSpacing.s),
                    IconButton.filled(
                      tooltip: 'Send',
                      onPressed: _sending ? null : _send,
                      icon: const Icon(Icons.arrow_upward),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _Row {
  _Row(this.role, this.text, {this.tools = const <String>[], this.inTok, this.outTok});

  final ChatRole role;
  final String text;
  final List<String> tools;
  final int? inTok;
  final int? outTok;
}

String _thousands(int n) {
  final s = n.toString();
  final out = StringBuffer();
  for (var i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 == 0) out.write(',');
    out.write(s[i]);
  }
  return out.toString();
}

class _Bubble extends StatelessWidget {
  const _Bubble({required this.row});

  final _Row row;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final isCustomer = row.role == ChatRole.customer;
    final label = row.role == ChatRole.owner ? 'You (owner)' : null;

    final details = <String>[
      if (row.tools.isNotEmpty) 'Used: ${row.tools.toSet().join(', ')}',
      if (row.inTok != null && row.outTok != null) '${_thousands(row.inTok!)} in, ${_thousands(row.outTok!)} out tokens',
    ];

    return Padding(
      padding: const EdgeInsets.only(bottom: AppSpacing.m),
      child: Column(
        crossAxisAlignment: isCustomer ? CrossAxisAlignment.end : CrossAxisAlignment.start,
        children: <Widget>[
          ConstrainedBox(
            constraints: BoxConstraints(maxWidth: MediaQuery.sizeOf(context).width * 0.8),
            child: DecoratedBox(
              decoration: BoxDecoration(
                color: isCustomer ? AppColors.black : AppColors.white,
                border: Border.all(color: isCustomer ? AppColors.black : AppColors.gray300),
                borderRadius: BorderRadius.circular(AppRadius.md),
              ),
              child: Padding(
                padding: const EdgeInsets.all(AppSpacing.m),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: <Widget>[
                    if (label != null)
                      Text(label, style: text.labelSmall?.copyWith(fontWeight: FontWeight.w600)),
                    SelectableText(
                      row.text,
                      style: text.bodyMedium?.copyWith(color: isCustomer ? AppColors.white : AppColors.black),
                    ),
                  ],
                ),
              ),
            ),
          ),
          if (details.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 2),
              child: Text(
                details.join('  |  '),
                style: text.labelSmall?.copyWith(color: AppColors.gray500),
              ),
            ),
        ],
      ),
    );
  }
}
