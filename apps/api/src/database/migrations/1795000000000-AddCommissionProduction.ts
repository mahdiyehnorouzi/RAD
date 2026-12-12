import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Additive production, amendment, case, and shipment records.
 * Legacy commission payloads and simulated payment flags are not rewritten.
 * Historical shipped rows are not marked delivered or complete.
 */
export class AddCommissionProduction1795000000000 implements MigrationInterface {
  name = "AddCommissionProduction1795000000000";

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS "CommissionProductionTemplate" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "key" text NOT NULL,
        "categoryId" text,
        "name" text NOT NULL,
        "stages" jsonb NOT NULL,
        "active" boolean NOT NULL DEFAULT true,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "UQ_CommissionProductionTemplate_key" UNIQUE ("key")
      )`);
    await q.query(`
      INSERT INTO "CommissionProductionTemplate" ("key","name","stages")
      VALUES
        ('default','General production','[{"id":"preparing","label":{"fa":"آماده‌سازی","en":"Preparing"}},{"id":"making","label":{"fa":"ساخت","en":"Making"}},{"id":"quality_control","label":{"fa":"کنترل کیفیت","en":"Quality control"}},{"id":"artwork_ready","label":{"fa":"اثر آماده است","en":"Artwork ready"}}]'),
        ('ceramic','Ceramic production','[{"id":"materials","label":{"fa":"آماده‌سازی مواد","en":"Preparing materials"}},{"id":"forming","label":{"fa":"شکل‌دهی و ساخت","en":"Forming and sculpting"}},{"id":"drying","label":{"fa":"خشک شدن","en":"Drying"}},{"id":"first_firing","label":{"fa":"پخت اول","en":"First firing"}},{"id":"glazing","label":{"fa":"نقاشی یا لعاب","en":"Painting or glazing"}},{"id":"final_firing","label":{"fa":"پخت نهایی","en":"Final firing"}},{"id":"quality_control","label":{"fa":"کنترل کیفیت","en":"Quality control"}},{"id":"artwork_ready","label":{"fa":"اثر آماده است","en":"Artwork ready"}}]')
      ON CONFLICT ("key") DO NOTHING`);
    await q.query(`
      CREATE TABLE IF NOT EXISTS "CommissionProductionState" (
        "commissionId" text PRIMARY KEY REFERENCES "Commission"("id"),
        "templateKey" text NOT NULL,
        "categoryId" text,
        "stages" jsonb NOT NULL,
        "status" text NOT NULL,
        "stageIndex" integer NOT NULL,
        "completedStageIds" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "startedAt" timestamptz NOT NULL,
        "startedBy" text NOT NULL,
        "artistId" text NOT NULL,
        "acceptedQuoteRevision" integer NOT NULL,
        "productionDays" integer,
        "deliveryWindow" text,
        "originalCompletionAt" timestamptz,
        "currentCompletionAt" timestamptz,
        "shippingAmountToman" integer,
        "shippingTerms" text,
        "qc" jsonb,
        "feedbackHoldEventId" text,
        "packagingStatus" text NOT NULL DEFAULT 'none',
        "packaging" jsonb,
        "addressSnapshot" jsonb,
        "shipment" jsonb,
        "delivery" jsonb,
        "completedAt" timestamptz,
        "updatedAt" timestamptz NOT NULL DEFAULT now()
      )`);
    await q.query(`
      CREATE TABLE IF NOT EXISTS "CommissionProductionEvent" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "commissionId" text NOT NULL REFERENCES "Commission"("id"),
        "kind" text NOT NULL,
        "authorKey" text NOT NULL,
        "visibility" text NOT NULL,
        "payload" jsonb NOT NULL,
        "lifecycleRevision" integer NOT NULL,
        "createdAt" timestamptz NOT NULL DEFAULT now()
      )`);
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_CommissionProductionEvent_commission" ON "CommissionProductionEvent" ("commissionId","createdAt")`,
    );
    await q.query(`
      CREATE TABLE IF NOT EXISTS "CommissionAmendment" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "commissionId" text NOT NULL REFERENCES "Commission"("id"),
        "status" text NOT NULL,
        "summary" text NOT NULL,
        "specificationFields" jsonb,
        "originalTotalToman" integer NOT NULL,
        "proposedTotalToman" integer,
        "differenceToman" integer,
        "blocking" boolean NOT NULL DEFAULT false,
        "authorKey" text NOT NULL,
        "decidedBy" text,
        "decidedAt" timestamptz,
        "createdAt" timestamptz NOT NULL DEFAULT now()
      )`);
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_CommissionAmendment_commission" ON "CommissionAmendment" ("commissionId","createdAt")`,
    );
    await q.query(`
      CREATE TABLE IF NOT EXISTS "CommissionCase" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "commissionId" text NOT NULL REFERENCES "Commission"("id"),
        "kind" text NOT NULL,
        "status" text NOT NULL,
        "blocking" boolean NOT NULL DEFAULT true,
        "reason" text NOT NULL,
        "description" text NOT NULL,
        "resolution" text,
        "managerKey" text,
        "authorKey" text NOT NULL,
        "evidence" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "damageReportId" text,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now()
      )`);
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_CommissionCase_commission" ON "CommissionCase" ("commissionId","createdAt")`,
    );
    await q.query(`DO $$ BEGIN
      IF to_regclass('public."DamageReport"') IS NOT NULL THEN
        ALTER TABLE "DamageReport" ALTER COLUMN "orderId" DROP NOT NULL;
        ALTER TABLE "DamageReport" ADD COLUMN IF NOT EXISTS "commissionId" text;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CHK_DamageReport_subject') THEN
          ALTER TABLE "DamageReport" ADD CONSTRAINT "CHK_DamageReport_subject"
            CHECK ("orderId" IS NOT NULL OR "commissionId" IS NOT NULL);
        END IF;
      END IF;
    END $$`);
  }

  async down(q: QueryRunner): Promise<void> {
    const counts = await q.query(`SELECT
      (SELECT count(*)::int FROM "CommissionProductionState") states,
      (SELECT count(*)::int FROM "CommissionProductionEvent") events,
      (SELECT count(*)::int FROM "CommissionAmendment") amendments,
      (SELECT count(*)::int FROM "CommissionCase") cases`);
    const row = counts[0] ?? {};
    if (
      Number(row.states) ||
      Number(row.events) ||
      Number(row.amendments) ||
      Number(row.cases)
    ) {
      throw new Error(
        "Refusing to remove commission production history; use a forward recovery migration.",
      );
    }
    await q.query(`DO $$ BEGIN
      IF to_regclass('public."DamageReport"') IS NOT NULL THEN
        ALTER TABLE "DamageReport" DROP CONSTRAINT IF EXISTS "CHK_DamageReport_subject";
        ALTER TABLE "DamageReport" DROP COLUMN IF EXISTS "commissionId";
        ALTER TABLE "DamageReport" ALTER COLUMN "orderId" SET NOT NULL;
      END IF;
    END $$`);
    await q.query(`DROP TABLE IF EXISTS "CommissionCase"`);
    await q.query(`DROP TABLE IF EXISTS "CommissionAmendment"`);
    await q.query(`DROP TABLE IF EXISTS "CommissionProductionEvent"`);
    await q.query(`DROP TABLE IF EXISTS "CommissionProductionState"`);
    await q.query(`DROP TABLE IF EXISTS "CommissionProductionTemplate"`);
  }
}
