import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Outlet, useLoaderData, useRouteError } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { AppProvider } from "@shopify/shopify-app-react-router/react";

import prisma from "../db.server";
import { PAID_PLANS } from "../lib/plans";
import { billingIsTest } from "../lib/plans";
import { syncPolicies } from "../lib/policies.server";
import { getShopSettings } from "../lib/settings.server";
import { authenticate } from "../shopify.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin, billing, session } = await authenticate.admin(request);
  const settings = await getShopSettings(session.shop);

  // Keep the cached plan in step with Shopify billing, so the storefront chat knows its limits.
  const check = await billing.check({ plans: [...PAID_PLANS], isTest: billingIsTest() });
  const plan = check.appSubscriptions.find((s) => s.status === "ACTIVE")?.name ?? "Free";
  if (plan !== settings.plan || settings.uninstalledAt) {
    await prisma.shopSettings.update({ where: { shop: session.shop }, data: { plan, uninstalledAt: null } });
  }
  // Read the store's policies the first time the merchant opens the app.
  if (!settings.policiesSyncedAt) {
    try {
      await syncPolicies(session.shop, admin);
    } catch (err) {
      console.error("First policy sync failed", err);
    }
  }

  // eslint-disable-next-line no-undef
  return { apiKey: process.env.SHOPIFY_API_KEY || "" };
};

export default function App() {
  const { apiKey } = useLoaderData<typeof loader>();

  return (
    <AppProvider apiKey={apiKey}>
      <s-app-nav>
        <s-link href="/app">Home</s-link>
        <s-link href="/app/policies">Policy facts</s-link>
        <s-link href="/app/check">Pre-launch check</s-link>
        <s-link href="/app/handoffs">Hand-offs</s-link>
        <s-link href="/app/settings">Settings</s-link>
        <s-link href="/app/billing">Plan</s-link>
      </s-app-nav>
      <Outlet />
    </AppProvider>
  );
}

// Shopify needs React Router to catch some thrown responses, so that their headers are included in the response.
export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
