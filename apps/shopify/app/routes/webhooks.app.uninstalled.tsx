import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, session, topic } = await authenticate.webhook(request);
  console.log(`Received ${topic} webhook for ${shop}`);

  // Webhooks can arrive more than once and after the app is already uninstalled.
  if (session) await db.session.deleteMany({ where: { shop } });
  // Stop answering shoppers straight away; shop/redact deletes the data later.
  await db.shopSettings.updateMany({ where: { shop }, data: { enabled: false, uninstalledAt: new Date() } });
  return new Response();
};
