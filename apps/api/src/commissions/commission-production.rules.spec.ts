import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CERAMIC_PRODUCTION_STAGES,
  chooseProductionTemplate,
  milestoneShare,
  normalizeShipmentTracking,
  productionQueueBucket,
  supportedTrackingUrl,
} from "./commission-production.rules";

test("category templates stay specific and ceramic is not the default", () => {
  const templates = [
    {
      key: "default",
      categoryId: null,
      stages: [{ id: "making", label: { fa: "ساخت", en: "Making" } }],
      active: true,
    },
    {
      key: "ceramic",
      categoryId: null,
      stages: CERAMIC_PRODUCTION_STAGES,
      active: true,
    },
    {
      key: "textile",
      categoryId: "cat-textile",
      stages: [{ id: "weave", label: { fa: "بافت", en: "Weaving" } }],
      active: true,
    },
  ];
  assert.equal(
    chooseProductionTemplate(templates, {
      id: "cat-ceramic",
      slug: "ceramics",
      name: "سفال و سرامیک",
    }).key,
    "ceramic",
  );
  assert.equal(
    chooseProductionTemplate(templates, {
      id: "cat-textile",
      slug: "textile",
      name: "پارچه",
    }).stages[0]?.id,
    "weave",
  );
  assert.equal(
    chooseProductionTemplate(templates, {
      id: "cat-wood",
      slug: "woodwork",
      name: "چوب",
    }).key,
    "default",
  );
});

test("milestone share is derived from configured stages", () => {
  assert.deepEqual(milestoneShare(2, 8), {
    completed: 2,
    total: 8,
    share: 25,
    basis: "configured_milestones",
  });
});

test("tracking numbers are explicit and urls must be real http(s) links", () => {
  assert.equal(normalizeShipmentTracking("AB-12 3456"), "AB123456");
  assert.equal(normalizeShipmentTracking("12"), null);
  assert.equal(
    supportedTrackingUrl("https://track.example/ABC"),
    "https://track.example/ABC",
  );
  assert.equal(supportedTrackingUrl("notaurl"), null);
  assert.equal(supportedTrackingUrl("javascript:alert(1)"), null);
});

test("an unresolved dispute outranks dispatch readiness", () => {
  assert.equal(
    productionQueueBucket({
      phase: "fulfillment",
      shipmentStatus: "ready",
      productionStatus: "revealed",
      productionAllowed: true,
      fullySettled: true,
      addressConfirmed: true,
      packagingCompleted: true,
      deliveryConfirmed: false,
      delayed: false,
      customerDecision: false,
      blockingKinds: ["dispute"],
    }),
    "requires_manager",
  );
  assert.equal(
    productionQueueBucket({
      phase: "fulfillment",
      shipmentStatus: "dispatched",
      productionStatus: "revealed",
      productionAllowed: true,
      fullySettled: true,
      addressConfirmed: true,
      packagingCompleted: true,
      deliveryConfirmed: false,
      delayed: false,
      customerDecision: false,
      blockingKinds: [],
    }),
    "dispatched",
  );
});
