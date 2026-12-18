/**
 * Number, duration and money parsing shared by the policy extractor and the claim
 * extractor. Both sides must read "thirty (30) days" and "two weeks" the same way,
 * or the guard would compare different things.
 */

const UNITS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS: Record<string, number> = {
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};

export const NUMBER_WORD =
  "(?:(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[-\\s](?:one|two|three|four|five|six|seven|eight|nine))?|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|a hundred|one hundred|a|an|a couple of|a single)";

/** A number token: digits, a word, or "thirty (30)". */
export const NUM = `(?:\\d{1,3}(?:\\.\\d+)?|${NUMBER_WORD}(?:\\s*\\(\\s*\\d{1,3}\\s*\\))?)`;

export function parseNumberToken(raw: string): number | null {
  const s = raw.trim().toLowerCase();
  const paren = s.match(/\((\s*\d{1,3}\s*)\)/);
  if (paren?.[1]) return Number(paren[1].trim());
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  if (s === "a" || s === "an" || s === "a single") return 1;
  if (s === "a couple of") return 2;
  if (s === "a hundred" || s === "one hundred") return 100;
  if (s in UNITS) return UNITS[s] ?? null;
  if (s in TENS) return TENS[s] ?? null;
  const m = s.match(/^(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)[-\s](one|two|three|four|five|six|seven|eight|nine)$/);
  if (m?.[1] && m[2]) return (TENS[m[1]] ?? 0) + (UNITS[m[2]] ?? 0);
  return null;
}

export type DurationUnit = "hour" | "day" | "week" | "month";

export interface ParsedDuration {
  min: number;
  max: number;
  unit: DurationUnit;
  business: boolean;
  /** Index of the match in the input, for span reporting. */
  index: number;
  length: number;
  text: string;
}

const RANGE_SEP = "\\s*(?:-|–|—|to|or)\\s*";
const QUAL = "(?:(business|working|calendar|full)\\s+)?";

/**
 * Finds durations such as "30 days", "5-7 business days", "two weeks", "48 hours",
 * "thirty (30) calendar days", "1 to 2 working days".
 */
export function findDurations(text: string): ParsedDuration[] {
  const re = new RegExp(
    `\\b(${NUM})(?:${RANGE_SEP}(${NUM}))?\\s*(?:-\\s*)?${QUAL}(hours?|hrs?|days?|weeks?|months?)\\b`,
    "gi",
  );
  const out: ParsedDuration[] = [];
  for (const m of text.matchAll(re)) {
    const a = parseNumberToken(m[1] ?? "");
    const b = m[2] ? parseNumberToken(m[2]) : null;
    if (a === null) continue;
    const unitRaw = (m[4] ?? "").toLowerCase();
    const unit: DurationUnit = unitRaw.startsWith("h")
      ? "hour"
      : unitRaw.startsWith("w")
        ? "week"
        : unitRaw.startsWith("m")
          ? "month"
          : "day";
    const qual = (m[3] ?? "").toLowerCase();
    // "a" alone is too ambiguous unless followed directly by a unit ("a week").
    out.push({
      min: Math.min(a, b ?? a),
      max: Math.max(a, b ?? a),
      unit,
      business: qual === "business" || qual === "working",
      index: m.index ?? 0,
      length: m[0].length,
      text: m[0],
    });
  }
  return out;
}

/** Converts a duration to days. Hours round up; months count as 30 days. */
export function toDays(value: number, unit: DurationUnit): number {
  switch (unit) {
    case "hour":
      return Math.ceil(value / 24);
    case "week":
      return value * 7;
    case "month":
      return value * 30;
    default:
      return value;
  }
}

export function toHours(value: number, unit: DurationUnit): number {
  switch (unit) {
    case "hour":
      return value;
    case "week":
      return value * 7 * 24;
    case "month":
      return value * 30 * 24;
    default:
      return value * 24;
  }
}

/**
 * Upper bound in calendar days. Business days are converted pessimistically
 * (5 business days can span 7 calendar days, plus a weekend at the start).
 */
export function calendarUpper(days: number, business: boolean): number {
  if (!business) return days;
  return Math.ceil((days / 5) * 7) + 2;
}

/** Lower bound in calendar days (business days are at least that many calendar days). */
export function calendarLower(days: number, _business: boolean): number {
  return days;
}

export interface ParsedMoney {
  amount: number;
  currency?: string;
  index: number;
  text: string;
}

const CURRENCY_SYMBOL: Record<string, string> = { $: "USD", "£": "GBP", "€": "EUR", "₹": "INR" };

export function findMoney(text: string): ParsedMoney[] {
  const out: ParsedMoney[] = [];
  const re = /(?:(US\$|CA\$|A\$|C\$|[$£€₹])\s?(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?))|(?:\b(\d+(?:\.\d{1,2})?)\s?(USD|CAD|GBP|EUR|AUD|INR|dollars|pounds|euros)\b)/gi;
  for (const m of text.matchAll(re)) {
    if (m[2]) {
      const sym = m[1] ?? "$";
      const cur = sym.length > 1 ? (sym.startsWith("CA") || sym === "C$" ? "CAD" : sym === "A$" ? "AUD" : "USD") : CURRENCY_SYMBOL[sym];
      out.push({ amount: Number(m[2].replace(/,/g, "")), currency: cur, index: m.index ?? 0, text: m[0] });
    } else if (m[3]) {
      const word = (m[4] ?? "").toLowerCase();
      const cur = word === "dollars" ? undefined : word === "pounds" ? "GBP" : word === "euros" ? "EUR" : word.toUpperCase();
      out.push({ amount: Number(m[3]), currency: cur, index: m.index ?? 0, text: m[0] });
    }
  }
  return out;
}

export function findPercents(text: string): { value: number; index: number }[] {
  const out: { value: number; index: number }[] = [];
  for (const m of text.matchAll(new RegExp(`\\b(${NUM})\\s?(?:%|percent|per cent)`, "gi"))) {
    const v = parseNumberToken(m[1] ?? "");
    if (v !== null) out.push({ value: v, index: m.index ?? 0 });
  }
  return out;
}
