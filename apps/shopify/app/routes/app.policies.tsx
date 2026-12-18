import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useLoaderData, useNavigation } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { describeFactValue, type FactValue, type SourceSpan } from "@grounded/core";
import prisma from "../db.server";
import { reviewFact, syncPolicies } from "../lib/policies.server";
import { getShopSettings } from "../lib/settings.server";
import { authenticate } from "../shopify.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const settings = await getShopSettings(session.shop);
  const rows = await prisma.policyFact.findMany({ where: { shop: session.shop }, orderBy: [{ conflict: "desc" }, { confidence: "asc" }] });
  const docs = await prisma.policyDoc.findMany({ where: { shop: session.shop }, select: { docKey: true, title: true } });
  const titles = Object.fromEntries(docs.map((d) => [d.docKey, d.title]));
  return {
    synced: settings.policiesSyncedAt?.toISOString() ?? null,
    facts: rows.map((r) => {
      const source = r.sourceJson ? (JSON.parse(r.sourceJson) as SourceSpan) : null;
      const needsReview = r.status === "auto" && (r.conflict || r.confidence < settings.minAutoConfidence);
      return {
        id: r.id,
        label: describeFactValue(JSON.parse(r.valueJson) as FactValue, settings.currency),
        quote: source?.quote ?? "",
        doc: source ? (titles[source.docId] ?? source.docId) : "Added by you",
        status: r.status,
        needsReview,
        conflict: r.conflict,
      };
    }),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const form = await request.formData();
  const intent = String(form.get("intent"));
  if (intent === "sync") {
    const summary = await syncPolicies(session.shop, admin);
    return { message: `Read ${summary.docs} policies and found ${summary.facts} facts. ${summary.conflicts ? `${summary.conflicts} look contradictory and need your review.` : ""}` };
  }
  const id = String(form.get("id"));
  if (intent === "confirm") await reviewFact(session.shop, id, "confirmed");
  else if (intent === "reject") await reviewFact(session.shop, id, "rejected");
  else if (intent === "reset") await reviewFact(session.shop, id, "auto");
  return { message: null };
};

const STATUS: Record<string, string> = { auto: "Read automatically", confirmed: "Confirmed by you", rejected: "Not used", merchant: "Added by you" };

function FactButton(props: { id: string; intent: string; label: string; busy: boolean }) {
  return (
    <Form method="post" style={{ display: "inline-block", marginRight: 8 }}>
      <input type="hidden" name="id" value={props.id} />
      <input type="hidden" name="intent" value={props.intent} />
      <s-button type="submit" disabled={props.busy}>
        {props.label}
      </s-button>
    </Form>
  );
}

export default function Policies() {
  const { facts, synced } = useLoaderData<typeof loader>();
  const nav = useNavigation();
  const busy = nav.state !== "idle";
  return (
    <s-page heading="Policy facts">
      <s-section heading="What the assistant may promise">
        <s-paragraph>
          The assistant only promises what these facts say, and each fact quotes your policy. Confirm the ones that are right and turn off any that are wrong. Facts marked for review aren't used until you confirm them.
        </s-paragraph>
        <s-paragraph>{synced ? `Last read from Shopify ${new Date(synced).toLocaleString()}.` : "Not read yet."}</s-paragraph>
        <Form method="post">
          <input type="hidden" name="intent" value="sync" />
          <s-button type="submit" disabled={busy}>
            Read my policies again
          </s-button>
        </Form>
      </s-section>
      {facts.length === 0 ? (
        <s-section>
          <s-paragraph>No facts yet. Add a refund policy and a shipping policy in Settings, Policies in your Shopify admin, then read them again here.</s-paragraph>
        </s-section>
      ) : (
        facts.map((f) => (
          <s-section key={f.id} heading={f.label}>
            <s-paragraph>
              {f.needsReview ? (f.conflict ? "Needs review: your policy seems to say two different things here. " : "Needs review: the wording was unclear. ") : ""}
              {STATUS[f.status] ?? f.status}. From {f.doc}.
            </s-paragraph>
            {f.quote ? <s-paragraph>“{f.quote}”</s-paragraph> : null}
            {f.status !== "confirmed" ? <FactButton id={f.id} intent="confirm" label="Confirm" busy={busy} /> : null}
            {f.status !== "rejected" ? <FactButton id={f.id} intent="reject" label="Don't use" busy={busy} /> : <FactButton id={f.id} intent="reset" label="Use again" busy={busy} />}
          </s-section>
        ))
      )}
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
