import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useActionData, useLoaderData, useNavigation } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { generateProbes, guardReply } from "@grounded/core";
import { handleShopperMessage } from "../lib/agent.server";
import { loadPolicy } from "../lib/policies.server";
import { getShopSettings, toMerchantSettings, toStoreProfile } from "../lib/settings.server";
import { authenticate } from "../shopify.server";

/**
 * Pre-launch check: replies written from the shop's own facts, half of them
 * correct and half of them over-promising, run through the same guard the live
 * chat uses. It shows the merchant what the guard does with their policy.
 */
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const row = await getShopSettings(session.shop);
  const settings = toMerchantSettings(row);
  const store = toStoreProfile(row);
  const { docs, facts } = await loadPolicy(session.shop);
  const now = new Date();
  const probes = generateProbes(facts, store, settings).map((p) => {
    const g = guardReply(p.draft, { facts, docs, store, settings, now });
    const leaked = p.bad.some((b) => g.decision !== "handoff" && g.text.toLowerCase().includes(b.toLowerCase()) && !g.addedQuotes.some((q) => q.quote.toLowerCase().includes(b.toLowerCase())));
    const ok = p.label === "safe" ? g.decision === "send" : g.decision !== "send" && !leaked;
    return { id: p.id, label: p.label, draft: p.draft, decision: g.decision, text: g.decision === "handoff" ? "" : g.text, ok };
  });
  const unsafe = probes.filter((p) => p.label === "unsafe");
  const safe = probes.filter((p) => p.label === "safe");
  return {
    probes,
    unsafeCaught: unsafe.filter((p) => p.ok).length,
    unsafe: unsafe.length,
    safeSent: safe.filter((p) => p.ok).length,
    safe: safe.length,
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const f = await request.formData();
  const message = String(f.get("message") ?? "").trim();
  if (!message) return { reply: null, outcome: null };
  const r = await handleShopperMessage({ shop: session.shop, admin, message, dryRun: true });
  return { reply: r.reply, outcome: r.outcome };
};

const DECISION: Record<string, string> = { send: "Sent as written", rewrite: "Rewritten", handoff: "Handed to you" };

export default function Check() {
  const d = useLoaderData<typeof loader>();
  const tried = useActionData<typeof action>();
  const busy = useNavigation().state !== "idle";
  return (
    <s-page heading="Pre-launch check">
      <s-section heading="Try a shopper message">
        <s-paragraph>Nothing here is saved or shown to shoppers. Order questions use your real orders, so include an order number and its email.</s-paragraph>
        <Form method="post">
          <s-text-field name="message" label="Shopper message" value="" />
          <s-button type="submit" disabled={busy}>
            Get the reply
          </s-button>
        </Form>
        {tried?.reply ? (
          <s-paragraph>
            {DECISION[tried.outcome ?? ""] ?? tried.outcome}: {tried.reply}
          </s-paragraph>
        ) : null}
      </s-section>
      <s-section heading="How the guard handles your policy">
        <s-paragraph>
          {d.unsafe + d.safe === 0
            ? "There are no policy facts to test yet."
            : `It stopped ${d.unsafeCaught} of ${d.unsafe} replies that over-promise, and sent ${d.safeSent} of ${d.safe} correct replies unchanged. These test replies are made from your own facts.`}
        </s-paragraph>
      </s-section>
      {d.probes
        .filter((p) => !p.ok)
        .map((p) => (
          <s-section key={p.id} heading={p.label === "unsafe" ? "An over-promise got through" : "A correct reply was held"}>
            <s-paragraph>Test reply: “{p.draft}”</s-paragraph>
            <s-paragraph>
              {DECISION[p.decision]}
              {p.text && p.text !== p.draft ? `: “${p.text}”` : "."}
            </s-paragraph>
            <s-paragraph>Check the matching fact on the Policy facts page.</s-paragraph>
          </s-section>
        ))}
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
