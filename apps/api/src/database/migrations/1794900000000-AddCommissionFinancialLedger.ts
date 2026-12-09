import { MigrationInterface, QueryRunner } from "typeorm";

/** Additive commission ledger. Existing commission JSON and legacy payment flags are never backfilled as money. */
export class AddCommissionFinancialLedger1794900000000 implements MigrationInterface {
  name = "AddCommissionFinancialLedger1794900000000";

  async up(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE "CommissionAttachment" ADD COLUMN IF NOT EXISTS "purpose" text NOT NULL DEFAULT 'conversation', ADD COLUMN IF NOT EXISTS "contentHash" text`,
    );
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_CommissionAttachment_purpose_commission" ON "CommissionAttachment" ("purpose","commissionId","createdAt")`,
    );
    await q.query(`
      ALTER TABLE "CommissionPaymentEvidence"
        ADD COLUMN IF NOT EXISTS "submittedAmountToman" integer,
        ADD COLUMN IF NOT EXISTS "bankReference" text,
        ADD COLUMN IF NOT EXISTS "transferDate" timestamptz,
        ADD COLUMN IF NOT EXISTS "receiptAttachmentId" uuid
    `);
    await q.query(`CREATE UNIQUE INDEX IF NOT EXISTS "UQ_CommissionPaymentEvidence_bankReference"
      ON "CommissionPaymentEvidence" (lower(regexp_replace("bankReference", '[^[:alnum:]]', '', 'g')))
      WHERE "bankReference" IS NOT NULL AND "bankReference" <> ''`);
    await q.query(`
      CREATE TABLE IF NOT EXISTS "CommissionPaymentAttempt" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(), "commissionId" text NOT NULL,
        "customerKey" text NOT NULL, "operationId" uuid NOT NULL, "requestHash" text NOT NULL,
        "kind" text NOT NULL CHECK ("kind" IN ('deposit','balance')),
        "method" text NOT NULL CHECK ("method" IN ('zarinpal','card_to_card')),
        "amountToman" integer NOT NULL CHECK ("amountToman" > 0), "quoteRevision" integer NOT NULL CHECK ("quoteRevision" > 0),
        "status" text NOT NULL CHECK ("status" IN ('created','awaiting_gateway','verification_pending','under_review','verified','failed','canceled','expired','rejected','requires_reconciliation')),
        "authority" text, "providerReference" text, "providerEvidence" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "failureCode" text, "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_CommissionPaymentAttempt" PRIMARY KEY ("id"),
        CONSTRAINT "FK_CommissionPaymentAttempt_commission" FOREIGN KEY ("commissionId") REFERENCES "Commission"("id"),
        CONSTRAINT "UQ_CommissionPaymentAttempt_operation" UNIQUE ("commissionId","operationId"),
        CONSTRAINT "UQ_CommissionPaymentAttempt_authority" UNIQUE ("authority"),
        CONSTRAINT "UQ_CommissionPaymentAttempt_providerReference" UNIQUE ("providerReference")
      )`);
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_CommissionPaymentAttempt_queue" ON "CommissionPaymentAttempt" ("status","createdAt")`,
    );
    await q.query(
      `ALTER TABLE "CommissionPaymentEvidence" ADD COLUMN IF NOT EXISTS "paymentAttemptId" uuid`,
    );
    await q.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='FK_CommissionPaymentEvidence_receiptAttachment') THEN
        ALTER TABLE "CommissionPaymentEvidence" ADD CONSTRAINT "FK_CommissionPaymentEvidence_receiptAttachment"
          FOREIGN KEY ("receiptAttachmentId") REFERENCES "CommissionAttachment"("id") NOT VALID;
      END IF;
    END $$`);
    await q.query(
      `ALTER TABLE "CommissionPaymentEvidence" VALIDATE CONSTRAINT "FK_CommissionPaymentEvidence_receiptAttachment"`,
    );
    await q.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='FK_CommissionPaymentEvidence_attempt') THEN
        ALTER TABLE "CommissionPaymentEvidence" ADD CONSTRAINT "FK_CommissionPaymentEvidence_attempt"
          FOREIGN KEY ("paymentAttemptId") REFERENCES "CommissionPaymentAttempt"("id") NOT VALID;
      END IF;
    END $$`);
    await q.query(
      `ALTER TABLE "CommissionPaymentEvidence" VALIDATE CONSTRAINT "FK_CommissionPaymentEvidence_attempt"`,
    );
    await q.query(`
      CREATE TABLE IF NOT EXISTS "CommissionFinancialEvent" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(), "commissionId" text NOT NULL,
        "eventType" text NOT NULL CHECK ("eventType" IN ('payment_verified','refund_completed','adjustment')),
        "kind" text NOT NULL CHECK ("kind" IN ('deposit','balance','adjustment')),
        "amountToman" integer NOT NULL CHECK ("amountToman" > 0), "idempotencyKey" text NOT NULL,
        "providerReference" text, "attemptId" uuid, "evidenceId" uuid, "refundId" uuid,
        "actorKey" text NOT NULL, "reason" text, "details" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_CommissionFinancialEvent" PRIMARY KEY ("id"),
        CONSTRAINT "FK_CommissionFinancialEvent_commission" FOREIGN KEY ("commissionId") REFERENCES "Commission"("id"),
        CONSTRAINT "FK_CommissionFinancialEvent_attempt" FOREIGN KEY ("attemptId") REFERENCES "CommissionPaymentAttempt"("id"),
        CONSTRAINT "FK_CommissionFinancialEvent_evidence" FOREIGN KEY ("evidenceId") REFERENCES "CommissionPaymentEvidence"("id"),
        CONSTRAINT "UQ_CommissionFinancialEvent_idempotency" UNIQUE ("idempotencyKey"),
        CONSTRAINT "UQ_CommissionFinancialEvent_providerReference" UNIQUE ("providerReference")
      )`);
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_CommissionFinancialEvent_commission" ON "CommissionFinancialEvent" ("commissionId","createdAt")`,
    );
    await q.query(`
      CREATE TABLE IF NOT EXISTS "CommissionRefund" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(), "commissionId" text NOT NULL,
        "operationId" uuid NOT NULL, "requestHash" text NOT NULL,
        "paymentEventId" uuid NOT NULL, "amountToman" integer NOT NULL CHECK ("amountToman" > 0),
        "reason" text NOT NULL, "requestedBy" text NOT NULL,
        "status" text NOT NULL CHECK ("status" IN ('pending','completed','rejected')),
        "reviewedBy" text, "providerReference" text, "completionEvidence" text, "reviewReason" text,
        "audit" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_CommissionRefund" PRIMARY KEY ("id"),
        CONSTRAINT "FK_CommissionRefund_commission" FOREIGN KEY ("commissionId") REFERENCES "Commission"("id"),
        CONSTRAINT "FK_CommissionRefund_paymentEvent" FOREIGN KEY ("paymentEventId") REFERENCES "CommissionFinancialEvent"("id")
      )`);
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_CommissionRefund_status" ON "CommissionRefund" ("status","createdAt")`,
    );
    await q.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_CommissionRefund_commission_operation" ON "CommissionRefund" ("commissionId","operationId")`,
    );
  }

  async down(q: QueryRunner): Promise<void> {
    const [{ attempts, events, refunds, receipts, attachments }] =
      await q.query(`SELECT
      (SELECT count(*)::int FROM "CommissionPaymentAttempt") attempts,
      (SELECT count(*)::int FROM "CommissionFinancialEvent") events,
      (SELECT count(*)::int FROM "CommissionRefund") refunds,
      (SELECT count(*)::int FROM "CommissionPaymentEvidence" WHERE "submittedAmountToman" IS NOT NULL OR "bankReference" IS NOT NULL OR "transferDate" IS NOT NULL OR "receiptAttachmentId" IS NOT NULL) receipts,
      (SELECT count(*)::int FROM "CommissionAttachment" WHERE "purpose" <> 'conversation' OR "contentHash" IS NOT NULL) attachments`);
    if (
      Number(attempts) ||
      Number(events) ||
      Number(refunds) ||
      Number(receipts) ||
      Number(attachments)
    )
      throw new Error(
        "Refusing to remove commission payment or refund history; use a forward recovery migration.",
      );
    await q.query(`DROP INDEX IF EXISTS "IDX_CommissionRefund_status"`);
    await q.query(
      `DROP INDEX IF EXISTS "UQ_CommissionRefund_commission_operation"`,
    );
    await q.query(`DROP TABLE IF EXISTS "CommissionRefund"`);
    await q.query(
      `DROP INDEX IF EXISTS "IDX_CommissionFinancialEvent_commission"`,
    );
    await q.query(`DROP TABLE IF EXISTS "CommissionFinancialEvent"`);
    await q.query(
      `ALTER TABLE "CommissionPaymentEvidence" DROP CONSTRAINT IF EXISTS "FK_CommissionPaymentEvidence_attempt"`,
    );
    await q.query(
      `ALTER TABLE "CommissionPaymentEvidence" DROP CONSTRAINT IF EXISTS "FK_CommissionPaymentEvidence_receiptAttachment"`,
    );
    await q.query(`DROP INDEX IF EXISTS "IDX_CommissionPaymentAttempt_queue"`);
    await q.query(`DROP TABLE IF EXISTS "CommissionPaymentAttempt"`);
    await q.query(
      `DROP INDEX IF EXISTS "UQ_CommissionPaymentEvidence_bankReference"`,
    );
    await q.query(
      `ALTER TABLE "CommissionPaymentEvidence" DROP COLUMN IF EXISTS "receiptAttachmentId", DROP COLUMN IF EXISTS "paymentAttemptId", DROP COLUMN IF EXISTS "transferDate", DROP COLUMN IF EXISTS "bankReference", DROP COLUMN IF EXISTS "submittedAmountToman"`,
    );
    await q.query(
      `DROP INDEX IF EXISTS "IDX_CommissionAttachment_purpose_commission"`,
    );
    await q.query(
      `ALTER TABLE "CommissionAttachment" DROP COLUMN IF EXISTS "contentHash", DROP COLUMN IF EXISTS "purpose"`,
    );
  }
}
