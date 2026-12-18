import type { FulfillmentStatus, OrderContext, OrderLookup } from "@grounded/core";
import type { AdminLike } from "./policies.server";

const ORDER_QUERY = `#graphql
  query GroundedOrderLookup($q: String!) {
    orders(first: 1, query: $q) {
      nodes {
        name
        email
        createdAt
        cancelledAt
        displayFinancialStatus
        displayFulfillmentStatus
        totalPriceSet { shopMoney { amount currencyCode } }
        shippingAddress { countryCodeV2 }
        lineItems(first: 25) { nodes { title quantity product { tags productType } } }
        fulfillments(first: 5) {
          createdAt
          deliveredAt
          estimatedDeliveryAt
          inTransitAt
          displayStatus
          trackingInfo(first: 3) { number url company }
        }
      }
    }
  }`;

interface OrderNode {
  name: string;
  email: string | null;
  createdAt: string;
  cancelledAt: string | null;
  displayFinancialStatus: string | null;
  displayFulfillmentStatus: string;
  totalPriceSet: { shopMoney: { amount: string; currencyCode: string } };
  shippingAddress: { countryCodeV2: string | null } | null;
  lineItems: { nodes: { title: string; quantity: number; product: { tags: string[]; productType: string } | null }[] };
  fulfillments: {
    createdAt: string;
    deliveredAt: string | null;
    estimatedDeliveryAt: string | null;
    inTransitAt: string | null;
    displayStatus: string | null;
    trackingInfo: { number: string | null; url: string | null; company: string | null }[];
  }[];
}

const FINANCIAL: Record<string, OrderContext["financialStatus"]> = {
  PAID: "paid",
  PENDING: "pending",
  AUTHORIZED: "pending",
  PARTIALLY_PAID: "pending",
  REFUNDED: "refunded",
  PARTIALLY_REFUNDED: "partially_refunded",
  VOIDED: "voided",
  EXPIRED: "voided",
};

export function toOrderContext(o: OrderNode): OrderContext {
  const f = o.fulfillments;
  const delivered = f.find((x) => x.deliveredAt || x.displayStatus === "DELIVERED");
  const shipped = f[0];
  let status: FulfillmentStatus;
  if (o.cancelledAt) status = "cancelled";
  else if (delivered && o.displayFulfillmentStatus === "FULFILLED") status = "delivered";
  else if (o.displayFulfillmentStatus === "FULFILLED") status = f.some((x) => x.inTransitAt || x.displayStatus === "IN_TRANSIT" || x.displayStatus === "OUT_FOR_DELIVERY") ? "in_transit" : "fulfilled";
  else if (o.displayFulfillmentStatus === "PARTIALLY_FULFILLED") status = "partially_fulfilled";
  else status = "unfulfilled";
  const tracking = f.flatMap((x) => x.trackingInfo);
  return {
    name: o.name,
    email: o.email ?? "",
    createdAt: o.createdAt,
    cancelledAt: o.cancelledAt ?? undefined,
    financialStatus: FINANCIAL[o.displayFinancialStatus ?? ""] ?? "pending",
    fulfillmentStatus: status,
    shippedAt: shipped?.createdAt,
    deliveredAt: delivered?.deliveredAt ?? undefined,
    estimatedDeliveryAt: f.find((x) => x.estimatedDeliveryAt)?.estimatedDeliveryAt ?? undefined,
    trackingNumbers: tracking.map((t) => t.number).filter((x): x is string => !!x),
    trackingUrls: tracking.map((t) => t.url).filter((x): x is string => !!x),
    carrier: tracking.find((t) => t.company)?.company ?? undefined,
    shippingCountry: o.shippingAddress?.countryCodeV2 ?? undefined,
    totalPrice: Number(o.totalPriceSet.shopMoney.amount),
    currency: o.totalPriceSet.shopMoney.currencyCode,
    lineItems: o.lineItems.nodes.map((li) => ({ title: li.title, quantity: li.quantity, tags: li.product?.tags ?? [], productType: li.product?.productType || undefined })),
  };
}

/** Order names are matched exactly; anything outside the usual characters is dropped so it can't change the search. */
export function orderSearchQuery(orderName: string): string | null {
  const clean = orderName.replace(/[^A-Za-z0-9#-]/g, "");
  if (!/\d/.test(clean)) return null;
  return `name:${clean.startsWith("#") ? clean : `#${clean}`}`;
}

/** Looks orders up in Shopify and returns one only when the order number AND the email match. */
export class ShopifyOrderLookup implements OrderLookup {
  constructor(private readonly admin: AdminLike) {}

  async findOrder(orderName: string, email: string): Promise<OrderContext | null> {
    const q = orderSearchQuery(orderName);
    if (!q) return null;
    const res = await this.admin.graphql(ORDER_QUERY, { variables: { q } });
    const json = (await res.json()) as { data?: { orders: { nodes: OrderNode[] } } };
    const node = json.data?.orders.nodes[0];
    if (!node || !node.email) return null;
    const wantName = q.slice("name:".length).toLowerCase();
    if (node.name.toLowerCase() !== wantName) return null;
    if (node.email.trim().toLowerCase() !== email.trim().toLowerCase()) return null;
    return toOrderContext(node);
  }
}
