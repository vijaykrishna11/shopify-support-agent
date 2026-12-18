export interface Segment {
  text: string;
  start: number;
  end: number;
  index: number;
}

/**
 * Splits text into sentences and list items while keeping character offsets, so
 * every fact and claim can point back at the exact words it came from.
 */
export function segment(text: string): Segment[] {
  const out: Segment[] = [];
  // Break on sentence-final punctuation followed by space+capital/quote/digit, or on newlines.
  const boundary = /(?<=[.!?])["”')\]]?\s+(?=["“(\[]?[A-Z0-9#*•\-])|\n+/g;
  let last = 0;
  const push = (s: number, e: number) => {
    let a = s;
    let b = e;
    while (a < b && /\s/.test(text[a] ?? "")) a++;
    while (b > a && /\s/.test(text[b - 1] ?? "")) b--;
    // Strip list markers.
    const lead = text.slice(a, b).match(/^(?:[-*•]|\d+[.)])\s+/);
    if (lead) a += lead[0].length;
    if (b > a) out.push({ text: text.slice(a, b), start: a, end: b, index: out.length });
  };
  for (const m of text.matchAll(boundary)) {
    const idx = m.index ?? 0;
    // Avoid splitting on common abbreviations.
    const before = text.slice(Math.max(0, idx - 6), idx + 1);
    if (/\b(?:e\.g|i\.e|etc|approx|Mr|Ms|Mrs|Dr|St|No|vs)\.$/i.test(before.trim())) continue;
    push(last, idx + (m[0].match(/^["”')\]]/) ? 1 : 0));
    last = idx + m[0].length;
  }
  push(last, text.length);
  return out;
}

export function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}
