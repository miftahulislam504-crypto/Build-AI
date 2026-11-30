// The picture and voice steps ask the model for JSON. Models sometimes wrap it in a code fence or
// add a sentence around it, so this finds the first complete object and parses only that.

export function parseModelJson(text: string): Record<string, unknown> | null {
  const clean = text.replace(/```(?:json)?/gi, "").trim();
  const start = clean.indexOf("{");
  if (start < 0) return null;

  // Walk to the matching closing brace, ignoring braces inside strings.
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < clean.length; i++) {
    const ch = clean[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) {
        try {
          const value: unknown = JSON.parse(clean.slice(start, i + 1));
          return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

export function jsonString(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

export function jsonStringList(value: unknown, maxItems: number, maxChars: number): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const entry of value) {
    const text = jsonString(entry, maxChars);
    if (text !== "" && !out.includes(text)) out.push(text);
    if (out.length >= maxItems) break;
  }
  return out;
}
