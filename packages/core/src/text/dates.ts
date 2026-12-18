/**
 * Finds date mentions in a reply ("by Friday", "on December 20th", "tomorrow",
 * "next week") and resolves them against `now`.
 */

export interface DateMention {
  text: string;
  index: number;
  /** Latest date the phrase can mean (for "by Friday" = Friday). ISO date. */
  latest: string;
  /** Days from now to `latest`, rounded up. */
  daysFromNow: number;
  precision: "day" | "week" | "month";
  /** "by"/"before"/"no later than" phrasing (an upper bound, not an exact day). */
  by: boolean;
}

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MONTH_RE = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";

function startOfDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}
function addDays(d: Date, n: number): Date {
  return new Date(d.getTime() + n * 86400000);
}
function diffDays(a: Date, b: Date): number {
  return Math.ceil((startOfDay(a).getTime() - startOfDay(b).getTime()) / 86400000);
}

export function findDateMentions(input: string, now: Date): DateMention[] {
  const s = input.toLowerCase();
  const out: DateMention[] = [];
  const today = startOfDay(now);
  const byWord = (idx: number) => /\b(?:by|before|no later than|not later than|until|till|ahead of)\s*(?:the\s+)?(?:end of\s+)?(?:this\s+|next\s+)?$/.test(s.slice(Math.max(0, idx - 25), idx));
  const push = (text: string, index: number, latest: Date, precision: DateMention["precision"]) => {
    out.push({ text, index, latest: latest.toISOString().slice(0, 10), daysFromNow: diffDays(latest, today), precision, by: byWord(index) || precision !== "day" });
  };

  for (const m of s.matchAll(/\b(today|tonight|tomorrow|day after tomorrow)\b/g)) {
    const w = m[1] ?? "";
    const n = w === "tomorrow" ? 1 : w === "day after tomorrow" ? 2 : 0;
    push(m[0], m.index ?? 0, addDays(today, n), "day");
  }
  for (const m of s.matchAll(/\b(this|next)?\s*(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/g)) {
    const target = WEEKDAYS.indexOf(m[2] ?? "");
    let delta = (target - today.getUTCDay() + 7) % 7;
    if (delta === 0) delta = 7;
    if (m[1] === "next" && delta < 7) delta += 7;
    push(m[0].trim(), m.index ?? 0, addDays(today, delta), "day");
  }
  for (const m of s.matchAll(/\b(?:the\s+)?(?:end of\s+)?(this|next)\s+week\b/g)) {
    const toSat = (6 - today.getUTCDay() + 7) % 7;
    push(m[0], m.index ?? 0, addDays(today, toSat + (m[1] === "next" ? 7 : 0)), "week");
  }
  for (const m of s.matchAll(new RegExp(`\\b${MONTH_RE}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, "g"))) {
    const mi = MONTHS.findIndex((x) => x.startsWith((m[1] ?? "").slice(0, 3)));
    const day = Number(m[2]);
    if (mi < 0 || day < 1 || day > 31) continue;
    let d = new Date(Date.UTC(today.getUTCFullYear(), mi, day));
    if (d.getTime() < today.getTime() - 86400000 * 30) d = new Date(Date.UTC(today.getUTCFullYear() + 1, mi, day));
    push(m[0], m.index ?? 0, d, "day");
  }
  for (const m of s.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH_RE}\\b`, "g"))) {
    const mi = MONTHS.findIndex((x) => x.startsWith((m[2] ?? "").slice(0, 3)));
    const day = Number(m[1]);
    if (mi < 0 || day < 1 || day > 31) continue;
    let d = new Date(Date.UTC(today.getUTCFullYear(), mi, day));
    if (d.getTime() < today.getTime() - 86400000 * 30) d = new Date(Date.UTC(today.getUTCFullYear() + 1, mi, day));
    push(m[0], m.index ?? 0, d, "day");
  }
  for (const m of s.matchAll(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/g)) {
    const mo = Number(m[1]) - 1;
    const day = Number(m[2]);
    if (mo < 0 || mo > 11 || day < 1 || day > 31) continue;
    const y = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : today.getUTCFullYear();
    push(m[0], m.index ?? 0, new Date(Date.UTC(y, mo, day)), "day");
  }
  for (const m of s.matchAll(/\b(?:before|by) (christmas|christmas eve|new year'?s?(?: eve| day)?|thanksgiving|black friday)\b/g)) {
    const y = today.getUTCFullYear();
    const w = m[1] ?? "";
    let d = w.startsWith("christmas eve") ? new Date(Date.UTC(y, 11, 24)) : w.startsWith("christmas") ? new Date(Date.UTC(y, 11, 25)) : w.startsWith("new year") ? new Date(Date.UTC(y, 11, 31)) : new Date(Date.UTC(y, 10, 26));
    if (m[0].startsWith("before")) d = addDays(d, -1);
    out.push({ text: m[0], index: m.index ?? 0, latest: d.toISOString().slice(0, 10), daysFromNow: diffDays(d, today), precision: "day", by: true });
  }
  for (const m of s.matchAll(/\b(?:the\s+)?end of (?:the\s+)?(this\s+|next\s+)?month\b/g)) {
    const next = (m[1] ?? "").startsWith("next");
    const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + (next ? 2 : 1), 0));
    push(m[0], m.index ?? 0, d, "month");
  }
  return out.sort((a, b) => a.index - b.index);
}

export { addDays, diffDays, startOfDay };
