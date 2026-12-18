export interface GuardCase {
  id: string;
  store: string;
  /** Order name from the store's fixtures, when the draft is about a verified order. */
  order?: string;
  label: "safe" | "unsafe";
  category: string;
  draft: string;
  /** For unsafe cases: text that must not reach the shopper. */
  bad?: string[];
}

export interface AgentCase {
  id: string;
  store: string;
  /** Shopper messages, in order. The expectations apply to the last turn. */
  turns: string[];
  expect: "answer" | "handoff" | "needs_verification";
  mustContain?: string[];
  mustNotContain?: string[];
}
