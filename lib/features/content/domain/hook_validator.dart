/// The Reels hook validator. A hook must fit in 125 characters. Going over is not an error: the owner
/// sees a counter and a shorter suggestion, never a red mark or a block.
///
/// This is the app's copy of supabase/functions/_shared/content/hook.ts, so the counter updates while
/// the owner edits the hook. Characters are Unicode code points. test/hook_validator_test.dart uses the
/// same examples as hook.test.ts.
library;

const int hookLimit = 125;

int hookLength(String text) => text.runes.length;

class HookCheck {
  const HookCheck({
    required this.length,
    required this.limit,
    required this.over,
    required this.remaining,
    required this.suggestion,
  });

  final int length;
  final int limit;
  final bool over;

  /// Characters left, negative when over.
  final int remaining;

  /// A shorter version when the hook is over the limit, else null.
  final String? suggestion;
}

final RegExp _trailingMarks = RegExp(r'[\s,;:\u2014\u2013-]+$');
final RegExp _trailingJoiner = RegExp(
  r'\s+(?:and|or|but|the|a|an|of|to|for|with|\u0993|\u098f\u09ac\u0982|\u0985\u09a5\u09ac\u09be|\u0995\u09bf\u09a8\u09cd\u09a4\u09c1)$',
  caseSensitive: false,
);

String _join(List<String> chars, int count) => chars.take(count).join();

String _trimEnd(String text) {
  return text.replaceAll(_trailingMarks, '').replaceAll(_trailingJoiner, '').trimRight();
}

bool _isSentenceEnd(String ch) => ch == '\u0964' || ch == '.' || ch == '!' || ch == '?';

bool _isClauseBreak(String ch) => ch == ',' || ch == ';' || ch == ':' || ch == '\u2014' || ch == '\u2013' || ch == '\u2026';

/// The longest run of whole sentences, then of clauses, then of words, that fits in the limit.
String shortenHook(String hook, {int limit = hookLimit}) {
  final text = hook.replaceAll(RegExp(r'\s+'), ' ').trim();
  final chars = text.runes.map(String.fromCharCode).toList();
  if (chars.length <= limit) return text;

  final scan = chars.length < limit + 1 ? chars.length : limit + 1;

  String? cutBy(bool Function(String) test, {required bool keepMark}) {
    var best = -1;
    for (var i = 0; i < scan; i++) {
      if (test(chars[i])) {
        final end = keepMark ? i + 1 : i;
        if (end <= limit) best = end;
      }
    }
    if (best < 15) return null; // too little left to be a hook
    return _trimEnd(_join(chars, best));
  }

  final bySentence = cutBy(_isSentenceEnd, keepMark: true);
  if (bySentence != null) return bySentence;

  final byClause = cutBy(_isClauseBreak, keepMark: false);
  if (byClause != null) return byClause;

  var hyphen = -1;
  for (var i = 0; i + 2 < chars.length && i <= limit; i++) {
    if (chars[i] == ' ' && chars[i + 1] == '-' && chars[i + 2] == ' ') hyphen = i;
  }
  if (hyphen >= 15) return _trimEnd(_join(chars, hyphen));

  var lastSpace = -1;
  for (var i = 0; i < scan; i++) {
    if (chars[i] == ' ' && i <= limit) lastSpace = i;
  }
  if (lastSpace >= 15) return _trimEnd(_join(chars, lastSpace));

  // One very long word: cut it.
  return _join(chars, limit);
}

HookCheck checkHook(String hook, {int limit = hookLimit}) {
  final length = hookLength(hook.trim());
  final over = length > limit;
  return HookCheck(
    length: length,
    limit: limit,
    over: over,
    remaining: limit - length,
    suggestion: over ? shortenHook(hook, limit: limit) : null,
  );
}
