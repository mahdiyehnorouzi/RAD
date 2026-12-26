import { MigrationInterface, QueryRunner } from "typeorm";

/** Additive private media metadata; existing JSON messages and legacy media are untouched. */
export class AddCommissionAttachments1794800000000 implements MigrationInterface {
  name = "AddCommissionAttachments1794800000000";
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "CommissionAttachment" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "commissionId" text NOT NULL,
      "ownerKey" text NOT NULL,
      "objectKey" text NOT NULL,
      "fileName" text NOT NULL,
      "mimeType" text NOT NULL,
      "sizeBytes" integer NOT NULL CHECK ("sizeBytes" > 0),
      "mediaKind" text NOT NULL CHECK ("mediaKind" IN ('image','audio','document')),
      "status" text NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending','ready','linked','deleting')),
      "messageId" text,
      "messageSnapshot" jsonb,
      "expiresAt" timestamptz NOT NULL,
      "createdAt" timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT "PK_CommissionAttachment" PRIMARY KEY ("id"),
      CONSTRAINT "FK_CommissionAttachment_commission" FOREIGN KEY ("commissionId") REFERENCES "Commission"("id") ON DELETE CASCADE,
      CONSTRAINT "UQ_CommissionAttachment_objectKey" UNIQUE ("objectKey")
    )`);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_CommissionAttachment_commission" ON "CommissionAttachment" ("commissionId", "createdAt")`,
    );
  }
  async down(queryRunner: QueryRunner): Promise<void> {
    // Keep metadata and private object references if the feature has ever
    // accepted uploads. A rolled-back API safely ignores this additive table;
    // a later forward migration reuses it with IF NOT EXISTS. Drop it only
    // when it is empty, so rollback never silently destroys conversation data.
    const [{ count }] = await queryRunner.query(
      `SELECT count(*)::int AS count FROM "CommissionAttachment"`,
    );
    if (Number(count) > 0) return;
    await queryRunner.query(`DROP INDEX "IDX_CommissionAttachment_commission"`);
    await queryRunner.query(`DROP TABLE "CommissionAttachment"`);
  }
}
