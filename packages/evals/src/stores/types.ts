import type { MerchantSettings, OrderContext, PolicyDocument, StoreProfile } from "@grounded/core";

/** A synthetic store used for evaluation. Every store and order here is made up. */
export interface EvalStore {
  id: string;
  profile: StoreProfile;
  docs: PolicyDocument[];
  orders: OrderContext[];
  settings?: Partial<MerchantSettings>;
  /** Hand-labelled facts a correct extractor should find (type plus key values). */
  gold: GoldFact[];
}

export type GoldFact = { type: string } & Record<string, unknown>;
