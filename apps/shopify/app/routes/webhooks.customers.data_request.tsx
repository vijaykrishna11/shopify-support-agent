import type { ActionFunctionArgs } from "react-router";
import prisma from "../db.server";
import { authenticate } from "../shopify.server";

/**
 * Mandatory compliance webhook. The app keeps chat messages, which can contain a
 * customer's email and order numbers. This logs what is held so the store can be
 * sent it; the payload's customer id isn't stored by the app.
 */
export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, payload } = await authenticate.webhook(request);
  const email = (payload as { customer?: { email?: string } }).customer?.email?.toLowerCase();
  const count = email ? await prisma.message.count({ where: { conversation: { shop }, text: { contains: email } } }) : 0;
  console.log(`customers/data_request for ${shop}: ${count} stored messages mention the customer's email.`);
  return new Response();
};
