import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Additive outbox for commission SMS. Existing notices, commissions, and
 * payments are not rewritten, and historical events are not replayed.
 */
export class AddCommissionNotificationOutbox1795100000000 implements MigrationInterface {
  name = "AddCommissionNotificationOutbox1795100000000";

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS "CommissionNotification" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "commissionId" text NOT NULL REFERENCES "Commission"("id"),
        "eventType" text NOT NULL,
        "lifecycleRevision" integer,
        "recipientUserId" text,
        "recipientRole" text NOT NULL,
        "channel" text NOT NULL,
        "templateKey" text NOT NULL,
        "templateVersion" integer NOT NULL,
        "variables" jsonb NOT NULL,
        "dedupKey" text NOT NULL,
        "status" text NOT NULL,
        "attemptCount" integer NOT NULL DEFAULT 0,
        "nextAttemptAt" timestamptz NOT NULL DEFAULT now(),
        "leaseUntil" timestamptz,
        "providerReference" text,
        "errorCategory" text,
        "correlationId" uuid NOT NULL,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "submittedAt" timestamptz,
        "deliveredAt" timestamptz,
        "audit" jsonb NOT NULL DEFAULT '[]'::jsonb,
        CONSTRAINT "UQ_CommissionNotification_dedup" UNIQUE ("dedupKey")
      )`);
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_CommissionNotification_claim" ON "CommissionNotification" ("status", "nextAttemptAt")`,
    );
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_CommissionNotification_commission" ON "CommissionNotification" ("commissionId", "createdAt")`,
    );
  }

  async down(q: QueryRunner): Promise<void> {
    const [row] = (await q.query(
      `SELECT count(*)::int AS count FROM "CommissionNotification"`,
    )) as Array<{ count: number }>;
    if (Number(row?.count)) {
      throw new Error(
        "Refusing to remove commission notification history; use a forward recovery migration.",
      );
    }
    await q.query(`DROP TABLE IF EXISTS "CommissionNotification"`);
  }
}
