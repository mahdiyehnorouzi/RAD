import assert from "node:assert/strict";
import { test } from "node:test";
import { ConflictException, ForbiddenException } from "@nestjs/common";
import {
  CommissionAttachmentStorageService,
  COMMISSION_MEDIA_TYPES,
} from "./commission-attachment-storage.service";
import { CommissionsService } from "./commissions.service";
import type { Actor } from "../common/identity";

const row = {
  id: "c1",
  ownerKey: "user:customer",
  payload: { messages: [] },
  lifecycle: {
    version: 1,
    phase: "review",
    assignedArtistId: "artist-1",
    specificationRevision: 0,
    acceptedSpecificationRevision: null,
    quoteRevision: 0,
    acceptedQuoteRevision: null,
    depositStatus: "pending",
    balanceStatus: "pending",
    shipmentStatus: "not_ready",
    blocked: false,
    reconciliation: [],
    revision: 1,
  },
};
const actor = (
  id: string,
  role: "customer" | "artist" | "admin",
  adminRole?: string,
): Actor => ({
  user: {
    id,
    name: id,
    email: null,
    phone: null,
    role,
    adminRole: adminRole as never,
  },
  guestId: "guest",
});

test("private upload allowlist rejects executable, SVG, oversized, and mislabeled media before signing", async () => {
  const storage = new CommissionAttachmentStorageService({
    get: () => undefined,
  } as never);
  assert.equal("image/svg+xml" in COMMISSION_MEDIA_TYPES.image, false);
  await assert.rejects(
    storage.signUpload("c1", "application/x-msdownload", 32),
    /نوع یا اندازه فایل/,
  );
  await assert.rejects(
    storage.signUpload("c1", "image/png", 11 * 1024 * 1024),
    /نوع یا اندازه فایل/,
  );
  await assert.rejects(storage.signUpload("c1", "image/png", 1), /فضای خصوصی/);
});

test("conversation attachment signing enforces owner, current assignment, and independent staff read/write permission", async () => {
  const commissionRepo = { findOne: async () => row };
  const attachmentRepo = {
    find: async () => [],
    create: (value: unknown) => value,
    save: async (value: unknown) => value,
  };
  const storage = {
    signUpload: async () => ({
      objectKey: "commission-private/x/file",
      url: "https://private.invalid",
      fields: {},
      kind: "image",
    }),
    delete: async () => undefined,
  };
  const service = new CommissionsService(
    commissionRepo as never,
    { key: (value: Actor) => `user:${value.user?.id}` } as never,
    {} as never,
    attachmentRepo as never,
    storage as never,
  );
  const sign = { fileName: "proof.png", mimeType: "image/png", sizeBytes: 120 };
  await assert.rejects(
    service.signConversationAttachment(actor("other", "customer"), "c1", sign),
    (error) => error instanceof ForbiddenException,
  );
  await assert.rejects(
    service.signConversationAttachment(
      actor("former-artist", "artist"),
      "c1",
      sign,
    ),
    (error) => error instanceof ForbiddenException,
  );
  await assert.rejects(
    service.signConversationAttachment(
      actor("viewer", "admin", "viewer"),
      "c1",
      sign,
    ),
    (error) => error instanceof ForbiddenException,
  );
  await assert.rejects(
    service.signConversationAttachment(
      actor("finance", "admin", "finance"),
      "c1",
      sign,
    ),
    (error) => error instanceof ForbiddenException,
  );
  const customerResult = await service.signConversationAttachment(
    actor("customer", "customer"),
    "c1",
    sign,
  );
  const artistResult = await service.signConversationAttachment(
    actor("artist-1", "artist"),
    "c1",
    sign,
  );
  const staffResult = await service.signConversationAttachment(
    actor("manager", "admin", "manager"),
    "c1",
    sign,
  );
  assert.equal(customerResult.kind, "image");
  assert.equal("objectKey" in customerResult, false);
  assert.equal(artistResult.kind, "image");
  assert.equal(
    staffResult.kind,
    "image",
    "manager can upload because commission.write is granted",
  );
});

test("linked attachment records restore their server snapshot after a stale commission payload write", async () => {
  const attachment = {
    id: "file-1",
    commissionId: "c1",
    messageId: "op-customer-m-upload",
    fileName: "reference.png",
    mimeType: "image/png",
    sizeBytes: 120,
    mediaKind: "image",
    status: "linked",
    createdAt: new Date(1),
    messageSnapshot: {
      id: "op-customer-m-upload",
      author: "customer",
      body: { fa: "فایل پیوست", en: "Attachment" },
      stageId: "review",
      createdAt: 10,
      attachments: [],
    },
  };
  const service = new CommissionsService(
    {} as never,
    {} as never,
    {} as never,
    { find: async () => [attachment] } as never,
  );
  const internal = service as unknown as {
    restoreAttachmentMessages: (
      commissionId: string,
      payload: { messages: Array<Record<string, unknown>> },
    ) => Promise<{ messages: Array<Record<string, unknown>> }>;
  };
  const restored = await internal.restoreAttachmentMessages("c1", {
    messages: [],
  });
  assert.equal(restored.messages.length, 1);
  assert.equal(restored.messages[0]?.id, "op-customer-m-upload");
  assert.deepEqual(restored.messages[0]?.attachments, [
    {
      id: "file-1",
      fileName: "reference.png",
      mimeType: "image/png",
      sizeBytes: 120,
      mediaKind: "image",
      downloadPath: "/backend/commissions/c1/attachments/file-1",
    },
  ]);
});

test("verification retries are idempotent and cannot resurrect an upload claimed by cleanup", async () => {
  const pending = {
    id: "upload-1",
    commissionId: "c1",
    ownerKey: "user:customer",
    purpose: "conversation" as const,
    objectKey: "commission-private/c1/object",
    fileName: "proof.png",
    mimeType: "image/png",
    sizeBytes: 120,
    mediaKind: "image",
    status: "pending" as const,
    expiresAt: new Date(Date.now() + 60_000),
  };
  let persisted: { status: "pending" | "ready" | "linked" | "deleting" } & Omit<
    typeof pending,
    "status"
  > = { ...pending };
  let verificationCalls = 0;
  const rowRepo = { findOne: async () => row };
  const attachmentRepo = {
    findOne: async () => ({ ...persisted }),
    update: async () => {
      if (persisted.status !== "pending") return { affected: 0 };
      persisted = { ...persisted, status: "ready" };
      return { affected: 1 };
    },
  };
  const storage = {
    verify: async () => {
      verificationCalls += 1;
      return { size: 120, kind: "image" };
    },
  };
  const service = new CommissionsService(
    rowRepo as never,
    { key: (value: Actor) => `user:${value.user?.id}` } as never,
    {} as never,
    attachmentRepo as never,
    storage as never,
  );
  const first = await service.verifyConversationAttachment(
    actor("customer", "customer"),
    "c1",
    "upload-1",
  );
  assert.equal(first.id, "upload-1");
  assert.equal(persisted.status, "ready");
  const retry = await service.verifyConversationAttachment(
    actor("customer", "customer"),
    "c1",
    "upload-1",
  );
  assert.deepEqual(retry, first);
  assert.equal(verificationCalls, 1);

  persisted = { ...pending };
  let reads = 0;
  attachmentRepo.findOne = async () => {
    reads += 1;
    return reads === 1
      ? { ...pending }
      : { ...pending, status: "deleting" as const };
  };
  attachmentRepo.update = async () => ({ affected: 0 });
  await assert.rejects(
    service.verifyConversationAttachment(
      actor("customer", "customer"),
      "c1",
      "upload-1",
    ),
    (error) => error instanceof ConflictException,
  );
  assert.equal(verificationCalls, 2);
});

test("presigned private POST returns the exact MIME field required by its policy", async () => {
  const values: Record<string, string> = {
    SEAWEEDFS_ENDPOINT: "http://127.0.0.1:8333",
    SEAWEEDFS_BUCKET: "public-test",
    COMMISSION_MEDIA_BUCKET: "private-test",
    COMMISSION_MEDIA_UPLOAD_URL: "https://example.invalid/storage",
    SEAWEEDFS_ACCESS_KEY: "test-access",
    SEAWEEDFS_SECRET_KEY: "test-secret",
    SEAWEEDFS_REGION: "us-east-1",
  };
  const storage = new CommissionAttachmentStorageService({
    get: (name: string) => values[name],
  } as never);
  for (const mime of ["image/png", "audio/webm", "application/pdf"]) {
    const signed = await storage.signUpload("test-intent", mime, 100);
    assert.equal(signed.fields["Content-Type"], mime);
    const policy = JSON.parse(
      Buffer.from(
        (signed.fields.Policy ?? signed.fields.policy)!,
        "base64",
      ).toString("utf8"),
    );
    assert.ok(
      policy.conditions.some(
        (condition: unknown) =>
          Array.isArray(condition) &&
          condition[0] === "eq" &&
          condition[1] === "$Content-Type" &&
          condition[2] === mime,
      ),
    );
    assert.match(new URL(signed.url).pathname, /^\/storage\/private-test\/?$/);
    assert.ok(signed.objectKey.startsWith("commission-private/test-intent/"));
  }
});
