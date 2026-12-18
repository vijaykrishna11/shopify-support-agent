import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { authenticate } from "../shopify.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const rows = await prisma.handoff.findMany({ where: { shop: session.shop, status: "open" }, orderBy: { createdAt: "desc" }, take: 50 });
  const convs = await prisma.message.findMany({ where: { conversationId: { in: rows.map((r) => r.conversationId) } }, orderBy: { createdAt: "asc" } });
  return {
    handoffs: rows.map((r) => ({
      id: r.id,
      at: r.createdAt.toISOString(),
      intent: r.intent,
      orderName: r.orderName,
      reasons: JSON.parse(r.reasonsJson) as string[],
      blocked: JSON.parse(r.blockedJson) as { sentence: string; reason: string }[],
      transcript: convs.filter((m) => m.conversationId === r.conversationId).map((m) => ({ role: m.role, text: m.text })),
    })),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const f = await request.formData();
  await prisma.handoff.updateMany({ where: { id: String(f.get("id")), shop: session.shop }, data: { status: "closed" } });
  return null;
};

export default function Handoffs() {
  const { handoffs } = useLoaderData<typeof loader>();
  return (
    <s-page heading="Hand-offs">
      {handoffs.length === 0 ? (
        <s-section>
          <s-paragraph>Nothing is waiting for you.</s-paragraph>
        </s-section>
      ) : (
        handoffs.map((h) => (
          <s-section key={h.id} heading={`${h.orderName ? `Order ${h.orderName}` : "Shopper question"}, ${new Date(h.at).toLocaleString()}`}>
            <s-paragraph>Why it came to you: {h.reasons.join(" ")}</s-paragraph>
            {h.blocked.length ? <s-paragraph>The assistant wanted to say, but your policy doesn't support it: {h.blocked.map((b) => `“${b.sentence}”`).join(" ")}</s-paragraph> : null}
            {h.transcript.map((m, i) => (
              <s-paragraph key={i}>
                {m.role === "shopper" ? "Shopper" : "Assistant"}: {m.text}
              </s-paragraph>
            ))}
            <Form method="post">
              <input type="hidden" name="id" value={h.id} />
              <s-button type="submit">Mark as handled</s-button>
            </Form>
          </s-section>
        ))
      )}
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
