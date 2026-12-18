import { segment } from "../text/segment.js";
import type { PolicyDocument } from "../types.js";

export interface Passage {
  docId: string;
  docTitle: string;
  text: string;
  start: number;
  score: number;
}

const STOP = new Set("a an the and or of to in on for is are be with your you we our it this that by at as from can will i my me do does how what when".split(" "));

function tokens(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((t) => t && !STOP.has(t))
    .map(stem);
}

function stem(t: string): string {
  let s = t.length > 4 ? t.replace(/(?:ing|ed|es|s)$/, "") : t.replace(/s$/, "");
  if (/([b-df-hj-np-tv-z])\1$/.test(s)) s = s.slice(0, -1);
  return s;
}

/** Small BM25 index over policy sentences. Policies are short, so this runs per request. */
export function retrievePassages(docs: PolicyDocument[], query: string, k = 5): Passage[] {
  const passages = docs.flatMap((d) => segment(d.body).filter((s) => s.text.split(/\s+/).length >= 5).map((s) => ({ docId: d.id, docTitle: d.title, text: s.text, start: s.start, toks: tokens(s.text) })));
  const N = passages.length || 1;
  const avg = passages.reduce((a, p) => a + p.toks.length, 0) / N || 1;
  const df = new Map<string, number>();
  for (const p of passages) for (const t of new Set(p.toks)) df.set(t, (df.get(t) ?? 0) + 1);
  const q = tokens(query);
  const k1 = 1.4;
  const b = 0.75;
  const scored = passages.map((p) => {
    let score = 0;
    for (const t of q) {
      const f = p.toks.filter((x) => x === t).length;
      if (!f) continue;
      const idf = Math.log(1 + (N - (df.get(t) ?? 0) + 0.5) / ((df.get(t) ?? 0) + 0.5));
      score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * p.toks.length) / avg)));
    }
    return { docId: p.docId, docTitle: p.docTitle, text: p.text, start: p.start, score };
  });
  return scored.filter((p) => p.score > 0).sort((a, b2) => b2.score - a.score).slice(0, k);
}
