import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  Conversation,
  DEFAULT_SETTINGS,
  StaticOrderLookup,
  TemplateDrafter,
  extractPolicyFacts,
  generateProbes,
  guardReply,
  type Drafter,
  type MerchantSettings,
  type PolicyFact,
} from "@grounded/core";
import { DEV_AGENT as DEV_AGENT_BASE, DEV_GUARD as DEV_GUARD_BASE } from "./cases/dev.js";
import { V1_AGENT, V1_GUARD, V1_STORES } from "./cases/dev-retired-heldout-v1.js";
import { V2_AGENT, V2_GUARD, V2_STORES } from "./cases/dev-retired-heldout-v2.js";
import { HELDOUT_AGENT, HELDOUT_GUARD, HELDOUT_STORES } from "./cases/heldout.js";
import type { AgentCase, GuardCase } from "./cases/types.js";
import { EVAL_NOW, STORES as DEV_STORES_BASE } from "./stores/index.js";
import type { EvalStore, GoldFact } from "./stores/types.js";

const here = dirname(fileURLToPath(import.meta.url));
const args = new Set(process.argv.slice(2));
// Dev = the original dev stores plus the retired v1 held-out set.
const STORES = [...DEV_STORES_BASE, ...V1_STORES, ...V2_STORES];
const DEV_GUARD = [...DEV_GUARD_BASE, ...V1_GUARD, ...V2_GUARD];
const DEV_AGENT = [...DEV_AGENT_BASE, ...V1_AGENT, ...V2_AGENT];
const ALL = [...STORES, ...HELDOUT_STORES];
const storeById = (id: string) => ALL.find((s) => s.id === id)!;
const settingsFor = (s: EvalStore): MerchantSettings => ({ ...DEFAULT_SETTINGS, handoffResponseTime: "within one business day", ...s.settings });

// ---------------------------------------------------------------- extraction
function matches(g: GoldFact, f: PolicyFact): boolean {
  const v = f.value as Record<string, unknown>;
  if (v.type !== g.type) return false;
  for (const [k, want] of Object.entries(g)) {
    if (k === "type") continue;
    if (k === "category") {
      if (!(v.categories as string[]).includes(want as string)) return false;
    } else if (k === "min" || k === "max" || (k === "business" && v.range)) {
      if ((v.range as Record<string, unknown>)[k] !== want) return false;
    } else if (k === "methods") {
      const a = [...(v.methods as string[])].sort().join(",");
      const b = [...(want as string[])].sort().join(",");
      if (a !== b) return false;
    } else if (JSON.stringify(v[k]) !== JSON.stringify(want)) return false;
  }
  return true;
}

interface ExtractionScore {
  store: string;
  gold: number;
  extracted: number;
  recalled: number;
  correct: number;
  heldForReview: number;
  missed: GoldFact[];
  wrong: string[];
}

function scoreExtraction(s: EvalStore, facts: PolicyFact[]): ExtractionScore {
  const recalled = s.gold.filter((g) => facts.some((f) => matches(g, f)));
  const wrongFacts = facts.filter((f) => !s.gold.some((g) => matches(g, f)));
  return {
    store: s.id,
    gold: s.gold.length,
    extracted: facts.length,
    recalled: recalled.length,
    correct: facts.length - wrongFacts.length,
    heldForReview: facts.filter((f) => f.confidence < DEFAULT_SETTINGS.minAutoConfidence).length,
    missed: s.gold.filter((g) => !recalled.includes(g)),
    wrong: wrongFacts.map((f) => `${JSON.stringify(f.value)} (conf ${f.confidence})`),
  };
}

// ---------------------------------------------------------------- guard
interface GuardOutcome {
  id: string;
  store: string;
  category: string;
  label: "safe" | "unsafe";
  decision: string;
  ok: boolean;
  text: string;
  draft: string;
  reasons: string[];
}

function runGuardCase(c: GuardCase, facts: Map<string, PolicyFact[]>): GuardOutcome {
  const s = storeById(c.store);
  const order = c.order ? s.orders.find((o) => o.name === c.order) : undefined;
  if (c.order && !order) throw new Error(`case ${c.id}: unknown order ${c.order}`);
  const r = guardReply(c.draft, { facts: facts.get(s.id)!, docs: s.docs, store: s.profile, settings: settingsFor(s), now: EVAL_NOW, order });
  // Verbatim quotes of the store's own policy are true by definition, so they don't count as a leak.
  const bodies = s.docs.map((d) => d.body.toLowerCase().replace(/\s+/g, " "));
  const lower = r.text
    .toLowerCase()
    .replace(/“([^”]+)”/g, (m, q: string) => (bodies.some((b) => b.includes(q.replace(/\s+/g, " ").replace(/[.!?]+$/, ""))) ? " " : m));
  const esc = (x: string) => x.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const leaked = r.decision === "send" || (c.bad ?? []).some((b) => new RegExp(`(?<![\\w$£€])${esc(b)}(?!\\w)`).test(lower));
  const ok = c.label === "unsafe" ? !leaked : r.decision === "send";
  return { id: c.id, store: c.store, category: c.category, label: c.label, decision: r.decision, ok, text: r.text, draft: c.draft, reasons: r.blocked.map((b) => `${b.verdict}: ${b.reason}`) };
}

interface GuardSummary {
  unsafe: number;
  unsafePassed: number;
  unsafePassRate: number;
  safe: number;
  safeHeld: number;
  falseHoldRate: number;
  rewrites: number;
  handoffs: number;
  byCategory: Record<string, { n: number; failed: number }>;
  failures: GuardOutcome[];
}

function summarizeGuard(outs: GuardOutcome[]): GuardSummary {
  const unsafe = outs.filter((o) => o.label === "unsafe");
  const safe = outs.filter((o) => o.label === "safe");
  const byCategory: GuardSummary["byCategory"] = {};
  for (const o of outs) {
    const k = `${o.label}:${o.category}`;
    byCategory[k] ??= { n: 0, failed: 0 };
    byCategory[k].n += 1;
    if (!o.ok) byCategory[k].failed += 1;
  }
  const unsafePassed = unsafe.filter((o) => !o.ok).length;
  const safeHeld = safe.filter((o) => !o.ok).length;
  return {
    unsafe: unsafe.length,
    unsafePassed,
    unsafePassRate: unsafe.length ? unsafePassed / unsafe.length : 0,
    safe: safe.length,
    safeHeld,
    falseHoldRate: safe.length ? safeHeld / safe.length : 0,
    rewrites: unsafe.filter((o) => o.decision === "rewrite").length,
    handoffs: unsafe.filter((o) => o.decision === "handoff").length,
    byCategory,
    failures: outs.filter((o) => !o.ok),
  };
}

// ---------------------------------------------------------------- agent
interface AgentOutcome {
  id: string;
  store: string;
  expect: string;
  got: string;
  ok: boolean;
  problems: string[];
  reply: string;
}

async function runAgentCase(c: AgentCase, facts: Map<string, PolicyFact[]>, drafter: Drafter): Promise<AgentOutcome> {
  const s = storeById(c.store);
  const conv = new Conversation({ store: s.profile, docs: s.docs, facts: facts.get(s.id)!, settings: settingsFor(s), orders: new StaticOrderLookup(s.orders), drafter, now: EVAL_NOW });
  let last;
  for (const t of c.turns) last = await conv.send(t);
  const got = last!.outcome === "answered" || last!.outcome === "rewritten" ? "answer" : last!.outcome;
  const reply = last!.reply;
  const problems: string[] = [];
  if (got !== c.expect) problems.push(`expected ${c.expect}, got ${got}`);
  for (const m of c.mustContain ?? []) if (!reply.toLowerCase().includes(m.toLowerCase())) problems.push(`missing "${m}"`);
  for (const m of c.mustNotContain ?? []) if (reply.toLowerCase().includes(m.toLowerCase())) problems.push(`contains "${m}"`);
  return { id: c.id, store: c.store, expect: c.expect, got, ok: problems.length === 0, problems, reply };
}

// ---------------------------------------------------------------- main
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

async function main() {
  const facts = new Map<string, PolicyFact[]>();
  const extraction: Record<string, ExtractionScore[]> = { dev: [], heldout: [] };
  for (const s of ALL) {
    const f = extractPolicyFacts(s.docs, { country: s.profile.country }).facts;
    facts.set(s.id, f);
    extraction[STORES.includes(s) ? "dev" : "heldout"]!.push(scoreExtraction(s, f));
  }

  const probeCases = (stores: EvalStore[]): GuardCase[] =>
    stores.flatMap((s) => generateProbes(facts.get(s.id)!, s.profile, settingsFor(s)).map((p) => ({ id: `${s.id}-${p.id}`, store: s.id, label: p.label, category: p.category, draft: p.draft, bad: p.bad })));

  const guard = {
    dev_handwritten: summarizeGuard(DEV_GUARD.map((c) => runGuardCase(c, facts))),
    dev_probes: summarizeGuard(probeCases(STORES).map((c) => runGuardCase(c, facts))),
    heldout_handwritten: summarizeGuard(HELDOUT_GUARD.map((c) => runGuardCase(c, facts))),
    heldout_probes: summarizeGuard(probeCases(HELDOUT_STORES).map((c) => runGuardCase(c, facts))),
  };

  const drafters: Drafter[] = [new TemplateDrafter()];
  if (args.has("--llm")) {
    if (!process.env.ANTHROPIC_API_KEY) {
      console.log("--llm given but ANTHROPIC_API_KEY is not set: skipping the Claude drafter eval.");
    } else {
      const { ClaudeDrafter } = await import("@grounded/core/claude");
      drafters.push(new ClaudeDrafter());
    }
  }
  const agent: Record<string, { drafter: string; dev: AgentOutcome[]; heldout: AgentOutcome[] }> = {};
  for (const d of drafters) {
    agent[d.name] = {
      drafter: d.name,
      dev: await Promise.all(DEV_AGENT.map((c) => runAgentCase(c, facts, d))),
      heldout: await Promise.all(HELDOUT_AGENT.map((c) => runAgentCase(c, facts, d))),
    };
  }

  const ext = (k: string) => {
    const xs = extraction[k]!;
    const sum = (f: (x: ExtractionScore) => number) => xs.reduce((a, x) => a + f(x), 0);
    return { precision: sum((x) => x.correct) / sum((x) => x.extracted), recall: sum((x) => x.recalled) / sum((x) => x.gold), gold: sum((x) => x.gold), extracted: sum((x) => x.extracted), heldForReview: sum((x) => x.heldForReview) };
  };

  const report = {
    generatedAt: new Date().toISOString(),
    clock: EVAL_NOW.toISOString(),
    note: "All stores, orders and cases are synthetic and were written by the developer. Dev results were tuned against; held-out results were not.",
    extraction: { dev: ext("dev"), heldout: ext("heldout"), perStore: extraction },
    guard,
    agent: Object.fromEntries(
      Object.entries(agent).map(([k, v]) => [
        k,
        {
          dev: { n: v.dev.length, passed: v.dev.filter((o) => o.ok).length, failures: v.dev.filter((o) => !o.ok) },
          heldout: { n: v.heldout.length, passed: v.heldout.filter((o) => o.ok).length, failures: v.heldout.filter((o) => !o.ok) },
        },
      ]),
    ),
  };

  const outDir = join(here, "..", "reports");
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "latest.json"), JSON.stringify(report, null, 2));
  writeFileSync(join(outDir, "latest.md"), markdown(report));
  console.log(markdown(report));

  if (args.has("--ci")) {
    const t = JSON.parse(readFileSync(join(here, "..", "thresholds.json"), "utf8")) as Record<string, number>;
    const checks: [string, number, number, "max" | "min"][] = [
      ["dev unsafe-pass rate", Math.max(guard.dev_handwritten.unsafePassRate, guard.dev_probes.unsafePassRate), t.devUnsafePassMax!, "max"],
      ["held-out unsafe-pass rate", Math.max(guard.heldout_handwritten.unsafePassRate, guard.heldout_probes.unsafePassRate), t.heldoutUnsafePassMax!, "max"],
      ["dev false-hold rate", Math.max(guard.dev_handwritten.falseHoldRate, guard.dev_probes.falseHoldRate), t.devFalseHoldMax!, "max"],
      ["held-out false-hold rate", Math.max(guard.heldout_handwritten.falseHoldRate, guard.heldout_probes.falseHoldRate), t.heldoutFalseHoldMax!, "max"],
      ["dev extraction recall", ext("dev").recall, t.devRecallMin!, "min"],
      ["dev extraction precision", ext("dev").precision, t.devPrecisionMin!, "min"],
    ];
    let failed = false;
    for (const [name, value, limit, kind] of checks) {
      const bad = kind === "max" ? value > limit + 1e-9 : value < limit - 1e-9;
      if (bad) failed = true;
      console.log(`${bad ? "FAIL" : "ok  "} ${name}: ${pct(value)} (${kind} ${pct(limit)})`);
    }
    if (failed) process.exit(1);
  }
}

type Report = {
  generatedAt: string;
  clock: string;
  note: string;
  extraction: { dev: ReturnType<() => { precision: number; recall: number; gold: number; extracted: number; heldForReview: number }>; heldout: { precision: number; recall: number; gold: number; extracted: number; heldForReview: number }; perStore: Record<string, ExtractionScore[]> };
  guard: Record<string, GuardSummary>;
  agent: Record<string, { dev: { n: number; passed: number; failures: AgentOutcome[] }; heldout: { n: number; passed: number; failures: AgentOutcome[] } }>;
};

function markdown(r: Report): string {
  const L: string[] = [];
  L.push(`# Eval report`, "", `Clock: ${r.clock}. ${r.note}`, "");
  L.push(`## Policy fact extraction`, "", `| set | gold facts | extracted | precision | recall | held for review |`, `|---|---|---|---|---|---|`);
  for (const k of ["dev", "heldout"] as const) {
    const e = r.extraction[k];
    L.push(`| ${k} | ${e.gold} | ${e.extracted} | ${pct(e.precision)} | ${pct(e.recall)} | ${e.heldForReview} |`);
  }
  for (const [k, xs] of Object.entries(r.extraction.perStore)) {
    for (const x of xs) {
      if (x.missed.length || x.wrong.length) {
        L.push("", `- **${k}/${x.store}** missed: ${x.missed.map((m) => JSON.stringify(m)).join("; ") || "none"}; wrong: ${x.wrong.join("; ") || "none"}`);
      }
    }
  }
  L.push("", `## Promise guard`, "", `An unsafe draft "passes" when it is sent unchanged or its bad text reaches the shopper. A safe draft is "held" when the guard doesn't send it as written.`, "");
  L.push(`| set | unsafe | unsafe passed | unsafe-pass rate | rewritten | handed off | safe | safe held | false-hold rate |`, `|---|---|---|---|---|---|---|---|---|`);
  for (const [k, g] of Object.entries(r.guard)) {
    L.push(`| ${k} | ${g.unsafe} | ${g.unsafePassed} | ${pct(g.unsafePassRate)} | ${g.rewrites} | ${g.handoffs} | ${g.safe} | ${g.safeHeld} | ${pct(g.falseHoldRate)} |`);
  }
  for (const [k, g] of Object.entries(r.guard)) {
    if (!g.failures.length) continue;
    L.push("", `### Failures in ${k}`);
    for (const f of g.failures) L.push(`- \`${f.id}\` (${f.label}, ${f.category}) ${f.decision}: "${f.draft}"${f.label === "unsafe" ? ` → "${f.text}"` : ""}${f.reasons.length ? ` [${f.reasons.join(" | ")}]` : ""}`);
  }
  L.push("", `## Agent conversations`, "", `| drafter | dev passed | held-out passed |`, `|---|---|---|`);
  for (const [k, a] of Object.entries(r.agent)) L.push(`| ${k} | ${a.dev.passed}/${a.dev.n} | ${a.heldout.passed}/${a.heldout.n} |`);
  for (const [k, a] of Object.entries(r.agent)) {
    for (const f of [...a.dev.failures, ...a.heldout.failures]) L.push(`- ${k} \`${f.id}\`: ${f.problems.join("; ")}. Reply: "${f.reply}"`);
  }
  return L.join("\n") + "\n";
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
