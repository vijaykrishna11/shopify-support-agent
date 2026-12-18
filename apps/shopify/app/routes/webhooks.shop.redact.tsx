import type { ActionFunctionArgs } from "react-router";
import prisma from "../db.server";
import { authenticate } from "../shopify.server";

/** Mandatory compliance webhook, sent 48 hours after uninstall: delete everything the app holds for the shop. */
export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop } = await authenticate.webhook(request);
  await prisma.$transaction([
    prisma.handoff.deleteMany({ where: { shop } }),
    prisma.guardEvent.deleteMany({ where: { shop } }),
    prisma.conversation.deleteMany({ where: { shop } }),
    prisma.policyFact.deleteMany({ where: { shop } }),
    prisma.policyDoc.deleteMany({ where: { shop } }),
    prisma.shopSettings.deleteMany({ where: { shop } }),
    prisma.session.deleteMany({ where: { shop } }),
  ]);
  return new Response();
};
