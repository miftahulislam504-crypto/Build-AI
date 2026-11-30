// The Reels hook validator (M10). A hook is the first line a viewer reads or hears; it must fit in 125
// characters. Going over is not an error: the owner sees a counter and a shorter suggestion, never a
// red mark or a block.
//
// "Characters" here are Unicode code points, counted the same way on the server and in the app
// (lib/features/content/domain/hook_validator.dart; test/hook_validator_test.dart uses the same
// examples as hook.test.ts).

export const HOOK_LIMIT = 125;

export function hookLength(text: string): number {
  return Array.from(text).length;
}

export interface HookCheck {
  length: number;
  limit: number;
  over: boolean;
  /** Characters left, negative when over. */
  remaining: number;
  /** A shorter version when the hook is over the limit, else null. */
  suggestion: string | null;
}

const SENTENCE_END = /[\u0964.!?]/u;

function trimEnd(text: string): string {
  // No dangling comma, dash or small joining word at the end of a suggestion.
  return text
    .replace(/[\s,;:\u2014\u2013-]+$/u, "")
    .replace(/\s+(?:and|or|but|the|a|an|of|to|for|with|\u0993|\u098f\u09ac\u0982|\u0985\u09a5\u09ac\u09be|\u0995\u09bf\u09a8\u09cd\u09a4\u09c1)$/iu, "")
    .trimEnd();
}

/** The longest run of whole sentences, then of clauses, then of words, that fits in the limit. */
export function shortenHook(hook: string, limit: number = HOOK_LIMIT): string {
  const text = hook.replace(/\s+/g, " ").trim();
  const chars = Array.from(text);
  if (chars.length <= limit) return text;

  const cutBy = (test: RegExp, keepMark: boolean): string | null => {
    let best = -1;
    for (let i = 0; i < Math.min(chars.length, limit + 1); i++) {
      const ch = chars[i] as string;
      if (test.test(ch)) {
        const end = keepMark ? i + 1 : i;
        if (end <= limit) best = end;
      }
    }
    if (best < 15) return null; // too little left to be a hook
    return trimEnd(chars.slice(0, best).join(""));
  };

  const bySentence = cutBy(SENTENCE_END, true);
  if (bySentence) return bySentence;

  // Clause breaks: a comma, colon, semicolon, dash or ellipsis, then a spaced hyphen.
  const byClause = cutBy(/[,;:\u2014\u2013\u2026]/u, false);
  if (byClause) return byClause;
  let hyphen = -1;
  for (let i = 0; i + 2 < chars.length && i <= limit; i++) {
    if (chars[i] === " " && chars[i + 1] === "-" && chars[i + 2] === " ") hyphen = i;
  }
  if (hyphen >= 15) return trimEnd(chars.slice(0, hyphen).join(""));

  // Words: cut at the last space that leaves room for nothing extra.
  let lastSpace = -1;
  for (let i = 0; i < Math.min(chars.length, limit + 1); i++) if (chars[i] === " " && i <= limit) lastSpace = i;
  if (lastSpace >= 15) return trimEnd(chars.slice(0, lastSpace).join(""));

  // One very long word: cut it.
  return chars.slice(0, limit).join("");
}

export function checkHook(hook: string, limit: number = HOOK_LIMIT): HookCheck {
  const length = hookLength(hook.trim());
  const over = length > limit;
  return {
    length,
    limit,
    over,
    remaining: limit - length,
    suggestion: over ? shortenHook(hook, limit) : null,
  };
}
