import type { ActionFunctionArgs } from "react-router";
import prisma from "../db.server";
import { authenticate } from "../shopify.server";

/** Mandatory compliance webhook: delete every conversation that mentions the customer's email. */
export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, payload } = await authenticate.webhook(request);
  const email = (payload as { customer?: { email?: string } }).customer?.email?.toLowerCase();
  if (email) {
    const convs = await prisma.conversation.findMany({
      where: { shop, OR: [{ messages: { some: { text: { contains: email } } } }, { stateJson: { contains: email } }] },
      select: { id: true },
    });
    const ids = convs.map((c) => c.id);
    await prisma.$transaction([
      prisma.handoff.deleteMany({ where: { shop, conversationId: { in: ids } } }),
      prisma.guardEvent.deleteMany({ where: { shop, conversationId: { in: ids } } }),
      prisma.conversation.deleteMany({ where: { id: { in: ids } } }),
    ]);
  }
  return new Response();
};
