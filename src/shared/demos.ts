import advisoryJwt from "../../fixtures/advisory-jwt.json";
import advisoryScim from "../../fixtures/advisory.json";
import advisoryWebhook from "../../fixtures/advisory-webhook.json";
import inventoryJwtV1 from "../../fixtures/inventory-jwt-v1.json";
import inventoryJwtV2 from "../../fixtures/inventory-jwt-v2.json";
import inventoryScimV1 from "../../fixtures/inventory-v1.json";
import inventoryScimV2 from "../../fixtures/inventory-v2.json";
import inventoryWebhookV1 from "../../fixtures/inventory-webhook-v1.json";
import inventoryWebhookV2 from "../../fixtures/inventory-webhook-v2.json";
import {
  AdvisorySchema,
  InventorySchema,
  type Advisory,
  type Inventory,
} from "./schemas";

export interface SyntheticDemo {
  id: string;
  advisory: Advisory;
  inventory: Inventory;
  updatedInventory: Inventory;
}

function demo(
  id: string,
  advisory: unknown,
  inventory: unknown,
  updatedInventory: unknown,
): SyntheticDemo {
  return {
    id,
    advisory: AdvisorySchema.parse(advisory),
    inventory: InventorySchema.parse(inventory),
    updatedInventory: InventorySchema.parse(updatedInventory),
  };
}

/** Sample cases loaded together. The first one is the documented walkthrough. */
export const SYNTHETIC_DEMOS: SyntheticDemo[] = [
  demo("scim", advisoryScim, inventoryScimV1, inventoryScimV2),
  demo("webhook", advisoryWebhook, inventoryWebhookV1, inventoryWebhookV2),
  demo("jwt", advisoryJwt, inventoryJwtV1, inventoryJwtV2),
];

export function demoByAdvisoryId(advisoryId: string): SyntheticDemo | undefined {
  return SYNTHETIC_DEMOS.find((demo) => demo.advisory.id === advisoryId);
}
