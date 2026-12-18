import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { PLANS } from "../lib/plans";
import { getShopSettings, planOf } from "../lib/settings.server";
import { authenticate } from "../shopify.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const settings = await getShopSettings(shop);
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const [facts, toReview, conversations, openHandoffs, held] = await Promise.all([
    prisma.policyFact.count({ where: { shop, status: { not: "rejected" } } }),
    prisma.policyFact.count({ where: { shop, status: "auto", OR: [{ conflict: true }, { confidence: { lt: settings.minAutoConfidence } }] } }),
    prisma.conversation.count({ where: { shop, createdAt: { gte: monthStart } } }),
    prisma.handoff.count({ where: { shop, status: "open" } }),
    prisma.guardEvent.count({ where: { shop, createdAt: { gte: monthStart } } }),
  ]);
  const plan = planOf(settings);
  return {
    enabled: settings.enabled,
    synced: settings.policiesSyncedAt?.toISOString() ?? null,
    facts,
    toReview,
    conversations,
    limit: PLANS[plan].conversationsPerMonth,
    plan,
    openHandoffs,
    held,
  };
};

export default function Index() {
  const d = useLoaderData<typeof loader>();
  return (
    <s-page heading="Support assistant">
      <s-section heading={d.enabled ? "The chat is on" : "The chat is off"}>
        <s-paragraph>
          {d.enabled
            ? "Shoppers can ask the assistant about orders, returns and shipping. Every promise in a reply is checked against your policy text before it's sent."
            : "Review the policy facts and run the pre-launch check, then turn the chat on in Settings and add the Support chat block in your theme editor."}
        </s-paragraph>
      </s-section>
      <s-section heading="This month">
        <s-paragraph>
          {d.conversations} of {d.limit} conversations used on the {d.plan} plan. {d.held} replies were rewritten or held because they promised something your policy doesn't say. {d.openHandoffs} hand-offs are waiting for you.
        </s-paragraph>
      </s-section>
      <s-section heading="Your policy">
        <s-paragraph>
          {d.synced ? `${d.facts} facts read from your policies.` : "Your policies haven't been read yet."} {d.toReview > 0 ? `${d.toReview} need your review before the assistant will use them.` : ""}
        </s-paragraph>
        <s-link href="/app/policies">Review policy facts</s-link>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
