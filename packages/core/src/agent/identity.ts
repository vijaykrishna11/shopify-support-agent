import type { OrderContext } from "../types.js";

/**
 * Order lookup needs both the order number and the email on the order. The agent
 * never says whether an order number exists on its own, so a stranger can't probe
 * for other people's orders.
 */

export interface OrderLookup {
  /** Return the order only when BOTH the name and email match. */
  findOrder(orderName: string, email: string): Promise<OrderContext | null>;
}

export interface Identifiers {
  orderName?: string;
  email?: string;
}

export function extractIdentifiers(texts: string[]): Identifiers {
  const out: Identifiers = {};
  for (const t of texts) {
    const email = t.match(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i);
    if (email) out.email = email[0].toLowerCase();
    const order =
      t.match(/#\s?([A-Z]{0,4}-?\d{3,10})\b/i) ??
      t.match(/\border\s*(?:number|no\.?|num|id)?\s*(?:is|:)?\s*#?\s*([A-Z]{0,4}-?\d{3,10})\b/i) ??
      (/^\s*#?\d{3,10}\s*$/.test(t) ? t.match(/(\d{3,10})/) : null) ??
      // "B102 and liz@example.com": a letter-prefixed order name next to an email.
      (email ? t.replace(email[0], " ").match(/\b([A-Z]{1,4}-?\d{3,10})\b/i) : null) ??
      (email && t.split(/\s+/).length <= 8 ? t.replace(email[0], " ").match(/(?:^|\s)#?(\d{3,10})(?=\s|$|[,.])/) : null);
    if (order?.[1]) out.orderName = `#${order[1].toUpperCase()}`;
  }
  return out;
}

/** Normalizes for comparison: "#1001", "1001", " #1001 " all match. */
export function sameOrderName(a: string, b: string): boolean {
  const n = (x: string) => x.replace(/^#/, "").trim().toUpperCase();
  return n(a) === n(b);
}

export function sameEmail(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** In-memory lookup used by tests and evals. */
export class StaticOrderLookup implements OrderLookup {
  constructor(private readonly orders: OrderContext[]) {}
  async findOrder(orderName: string, email: string): Promise<OrderContext | null> {
    return this.orders.find((o) => sameOrderName(o.name, orderName) && sameEmail(o.email, email)) ?? null;
  }
}
