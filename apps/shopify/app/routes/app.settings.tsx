import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useActionData, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { COMPENSATION_KINDS } from "../lib/compensation";
import { getShopSettings } from "../lib/settings.server";
import { authenticate } from "../shopify.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const s = await getShopSettings(session.shop);
  return {
    enabled: s.enabled,
    mode: s.mode,
    minAutoConfidence: s.minAutoConfidence,
    allowedCompensation: JSON.parse(s.allowedCompensation) as string[],
    handoffResponseTime: s.handoffResponseTime ?? "",
    supportEmail: s.supportEmail ?? "",
    agentName: s.agentName,
    synced: !!s.policiesSyncedAt,
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const f = await request.formData();
  const email = String(f.get("supportEmail") ?? "").trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "The support email doesn't look like an email address." };
  const conf = Number(f.get("minAutoConfidence"));
  const comp = COMPENSATION_KINDS.map((c) => c.value).filter((v) => f.get(`comp_${v}`) === "on");
  await prisma.shopSettings.update({
    where: { shop: session.shop },
    data: {
      enabled: f.get("enabled") === "on",
      mode: f.get("mode") === "strict" ? "strict" : "rewrite",
      minAutoConfidence: Number.isFinite(conf) ? Math.min(1, Math.max(0.5, conf)) : 0.6,
      allowedCompensation: JSON.stringify(comp),
      handoffResponseTime: String(f.get("handoffResponseTime") ?? "").trim().slice(0, 80) || null,
      supportEmail: email || null,
      agentName: String(f.get("agentName") ?? "").trim().slice(0, 40) || "the support assistant",
    },
  });
  return { error: null, saved: true };
};

export default function Settings() {
  const s = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  return (
    <s-page heading="Settings">
      <Form method="post">
        <s-section heading="Chat on your store">
          <label>
            <input type="checkbox" name="enabled" defaultChecked={s.enabled} /> Answer shoppers in the storefront chat
          </label>
          {!s.synced ? <s-paragraph>Your policies haven't been read yet, so the assistant would hand every policy question to you.</s-paragraph> : null}
        </s-section>
        <s-section heading="When a reply promises something your policy doesn't say">
          <label>
            <input type="radio" name="mode" value="rewrite" defaultChecked={s.mode !== "strict"} /> Remove the promise and quote the policy instead (recommended)
          </label>
          <br />
          <label>
            <input type="radio" name="mode" value="strict" defaultChecked={s.mode === "strict"} /> Don't reply; hand the conversation to me
          </label>
        </s-section>
        <s-section heading="Hand-offs">
          <s-text-field name="supportEmail" label="Support email shown to shoppers" value={s.supportEmail} />
          <s-text-field name="handoffResponseTime" label="When you usually reply, for example within one business day" value={s.handoffResponseTime} />
          <s-paragraph>The assistant never tells shoppers a reply time you haven't set here.</s-paragraph>
        </s-section>
        <s-section heading="What the assistant may offer">
          <s-paragraph>By default it offers nothing that costs you money. Tick only what you're happy for it to offer when your policy allows it.</s-paragraph>
          {COMPENSATION_KINDS.map((c) => (
            <div key={c.value}>
              <label>
                <input type="checkbox" name={`comp_${c.value}`} defaultChecked={s.allowedCompensation.includes(c.value)} /> {c.label}
              </label>
            </div>
          ))}
        </s-section>
        <s-section heading="Advanced">
          <s-text-field name="agentName" label="Assistant name" value={s.agentName} />
          <s-text-field name="minAutoConfidence" label="How sure the policy reader must be before using a fact without your review (0.5 to 1)" value={String(s.minAutoConfidence)} />
        </s-section>
        <s-section>
          {result?.error ? <s-paragraph>{result.error}</s-paragraph> : null}
          {result && "saved" in result && result.saved ? <s-paragraph>Saved.</s-paragraph> : null}
          <s-button type="submit" variant="primary">
            Save
          </s-button>
        </s-section>
      </Form>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
