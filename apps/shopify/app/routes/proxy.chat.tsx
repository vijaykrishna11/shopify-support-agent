import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { allowRequest, handleShopperMessage, MAX_MESSAGE_CHARS } from "../lib/agent.server";
import { authenticate, unauthenticated } from "../shopify.server";

/**
 * Storefront chat endpoint, reached through the app proxy at /apps/support/chat.
 * Shopify signs every proxied request; authenticate.public.appProxy rejects any
 * request whose signature doesn't check out.
 */
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

export const loader = async ({ request }: LoaderFunctionArgs) => {
  await authenticate.public.appProxy(request);
  return json({ ok: true });
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.public.appProxy(request);
  if (!session) return json({ reply: "Our support assistant isn't available right now.", conversationId: null }, 503);
  const shop = session.shop;

  let body: { message?: unknown; conversationId?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json({ error: "Send JSON with a message." }, 400);
  }
  const message = typeof body.message === "string" ? body.message.trim() : "";
  const conversationId = typeof body.conversationId === "string" && /^[a-z0-9]{10,40}$/i.test(body.conversationId) ? body.conversationId : null;
  if (!message) return json({ error: "Send a message." }, 400);
  if (message.length > MAX_MESSAGE_CHARS) return json({ error: `Messages can be up to ${MAX_MESSAGE_CHARS} characters.` }, 400);

  const visitor = conversationId ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "anon";
  if (!allowRequest(`${shop}:${visitor}`, 12) || !allowRequest(`shop:${shop}`, 600)) {
    return json({ reply: "You're sending messages quickly. Please wait a moment and try again.", conversationId }, 429);
  }

  const { admin } = await unauthenticated.admin(shop);
  try {
    const r = await handleShopperMessage({ shop, admin, conversationId, message });
    return json({ reply: r.reply, conversationId: r.conversationId, outcome: r.outcome });
  } catch (err) {
    console.error("Chat turn failed", err);
    return json({ reply: "Sorry, something went wrong on our side. Please try again in a moment.", conversationId }, 500);
  }
};
