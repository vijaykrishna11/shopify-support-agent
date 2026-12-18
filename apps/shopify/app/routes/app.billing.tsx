import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { billingIsTest, PAID_PLANS, PLANS, type PlanName } from "../lib/plans";
import { authenticate } from "../shopify.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { billing } = await authenticate.admin(request);
  const check = await billing.check({ plans: [...PAID_PLANS], isTest: billingIsTest() });
  const active = check.appSubscriptions.find((s) => s.status === "ACTIVE");
  return {
    current: (active?.name ?? "Free") as PlanName,
    test: billingIsTest(),
    plans: (Object.keys(PLANS) as PlanName[]).map((name) => ({ name, ...PLANS[name] })),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { billing, session } = await authenticate.admin(request);
  const f = await request.formData();
  const plan = String(f.get("plan"));
  const isTest = billingIsTest();
  if (plan === "Free") {
    const check = await billing.check({ plans: [...PAID_PLANS], isTest });
    for (const sub of check.appSubscriptions) await billing.cancel({ subscriptionId: sub.id, isTest, prorate: true });
    await prisma.shopSettings.update({ where: { shop: session.shop }, data: { plan: "Free" } });
    return null;
  }
  if (!(PAID_PLANS as readonly string[]).includes(plan)) throw new Response("Unknown plan", { status: 400 });
  // Sends the merchant to Shopify's own approval page; nothing is charged until they approve it there.
  return billing.request({ plan: plan as (typeof PAID_PLANS)[number], isTest, returnUrl: `${process.env.SHOPIFY_APP_URL}/app/billing` });
};

export default function Billing() {
  const d = useLoaderData<typeof loader>();
  return (
    <s-page heading="Plan">
      {d.test ? (
        <s-section>
          <s-paragraph>Billing is in test mode, so choosing a plan here never charges anyone.</s-paragraph>
        </s-section>
      ) : null}
      {d.plans.map((p) => (
        <s-section key={p.name} heading={`${p.name}${p.priceUsd ? `: $${p.priceUsd} a month` : ": free"}`}>
          <s-paragraph>{p.summary}.</s-paragraph>
          {p.name === d.current ? (
            <s-paragraph>This is your plan.</s-paragraph>
          ) : (
            <Form method="post">
              <input type="hidden" name="plan" value={p.name} />
              <s-button type="submit">{p.priceUsd ? "Choose this plan" : "Switch to free"}</s-button>
            </Form>
          )}
        </s-section>
      ))}
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
