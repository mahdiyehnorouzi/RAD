import assert from "node:assert/strict";
import test from "node:test";
import { ConfigService } from "@nestjs/config";
import {
  configuredPatterns,
  SMS_PATTERN_KEYS,
  smsPattern,
  validOrderCode,
} from "./const/live-patterns";
import { MelipayamakCommissionSmsGateway } from "./commission-sms.gateway";
import { COMMISSION_TEMPLATES } from "./const/templates";

const patternIds = Object.fromEntries(
  SMS_PATTERN_KEYS.map((key, index) => [key, String(10000 + index)]),
);
const gateway = () =>
  new MelipayamakCommissionSmsGateway(
    new ConfigService({
      RAD_COMMISSION_SMS_TEMPLATES: JSON.stringify(patternIds),
      MELIPAYAMAK_USERNAME: "fake-user",
      MELIPAYAMAK_PASSWORD: "fake-password",
      RAD_COMMISSION_SMS_API_KEY: "fake-key",
    }),
  );
const input = {
  to: "09120000000",
  templateKey: "commission.registered.customer",
  recipientRole: "customer",
  variables: ["RAD-M-1405-123"],
  financial: false,
};
test("exactly 16 approved-pattern slots, shared by role and event, with no tracking or URLs", () => {
  const reachable = new Set(
    COMMISSION_TEMPLATES.flatMap(({ key }) =>
      ["customer", "artist", "manager", "finance", "artist_former"].map(
        (role) => smsPattern(key, role),
      ),
    ).filter(Boolean),
  );
  assert.deepEqual([...reachable].sort(), [...SMS_PATTERN_KEYS].sort());
  assert.equal(smsPattern("commission.message.artist", "artist"), "message");
  assert.equal(
    smsPattern("commission.message.customer", "customer"),
    "message",
  );
  assert.equal(
    smsPattern("commission.receipt.approved", "customer"),
    "deposit.verified",
  );
  assert.equal(smsPattern("commission.receipt.approved", "finance"), undefined);
  assert.equal(smsPattern("commission.artwork.ready", "customer"), undefined);
  assert.equal(
    smsPattern("commission.settlement.requested", "customer"),
    "settlement.requested",
  );
  assert.equal(
    smsPattern("commission.dispatched.untracked", "customer"),
    "dispatched",
  );
  assert.equal(smsPattern("commission.handoff", "customer"), "handoff");
  assert.equal(
    smsPattern("commission.reassigned.previous", "artist_former"),
    undefined,
  );
  assert.equal(smsPattern("commission.quote.expired", "customer"), undefined);
  assert.equal(smsPattern("commission.completed", "artist"), undefined);
  assert.equal(validOrderCode(input.variables[0]), true);
  for (const invalid of ["https://rad.example", "abc;def", "hi there", ""])
    assert.equal(validOrderCode(invalid), false);
  assert.ok(configuredPatterns(JSON.stringify(patternIds)));
  assert.equal(configuredPatterns("{}"), null);
  assert.equal(
    configuredPatterns(
      JSON.stringify({ ...patternIds, handoff: patternIds.completed }),
    ),
    null,
  );
});

test("provider gets one order code and preserves long string receipt; short error not accepted", async (t) => {
  let payload: Record<string, unknown> = {
    RetStatus: 1,
    Value: "987654321012345678",
  };
  const fetchMock = t.mock.method(
    globalThis,
    "fetch",
    async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      assert.equal(body.password, "fake-key");
      assert.equal(body.text, "RAD-M-1405-123");
      assert.equal(body.bodyId, Number(patternIds["registered.customer"]));
      return new Response(JSON.stringify(payload));
    },
  );
  assert.deepEqual(await gateway().send(input), {
    outcome: "submitted",
    reference: "987654321012345678",
  });
  payload = { RetStatus: 1, Value: "11" };
  assert.equal((await gateway().send(input)).outcome, "permanent");
  assert.equal(
    (await gateway().send({ ...input, variables: ["https://rad.example"] }))
      .outcome,
    "permanent",
  );
  assert.equal(fetchMock.mock.callCount(), 2);
});

test("unknown send outcome never automatically retries, delivery status is not submission status", async (t) => {
  const fetchMock = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("lost");
  });
  assert.equal((await gateway().send(input)).outcome, "ambiguous");
  fetchMock.mock.restore();
  let status = "0";
  t.mock.method(
    globalThis,
    "fetch",
    async (url: string, init?: RequestInit) => {
      assert.match(url, /GetDeliveries2$/);
      assert.equal(JSON.parse(String(init?.body)).recID, "987654321012345678");
      return new Response(JSON.stringify({ RetStatus: 1, Value: status }));
    },
  );
  assert.equal(await gateway().deliveryStatus("987654321012345678"), "pending");
  status = "1";
  assert.equal(
    await gateway().deliveryStatus("987654321012345678"),
    "delivered",
  );
  status = "2";
  assert.equal(await gateway().deliveryStatus("987654321012345678"), "failed");
});
