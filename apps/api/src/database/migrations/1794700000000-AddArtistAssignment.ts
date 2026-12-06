import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Adds artist availability/specialties, allocation cursor and durable assignment
 * history. Existing commissions and their lifecycle/payment evidence are never
 * rewritten. Existing artists receive conservative defaults and no invented
 * specialties; they can be configured by an authorized manager.
 */
export class AddArtistAssignment1794700000000 implements MigrationInterface {
  name = "AddArtistAssignment1794700000000";

  async up(queryRunner: QueryRunner): Promise<void> {
    // Install the compatibility barrier first. The Phase 1 API writes the
    // legacy marker `v1`; after this migration it must fail explicitly until
    // the Phase 2 API (`v2`) is serving writes, rather than create commissions
    // without category assignment, cursor advancement, or retry receipts.
    await queryRunner.query(`
      CREATE FUNCTION rad_require_phase2_commission_writer() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF current_setting('rad.commission_lifecycle_writer', true) = 'v1' THEN
          RAISE EXCEPTION 'Phase 1 commission writes are quiesced until the artist-assignment API is active'
            USING ERRCODE = '55000';
        END IF;
        RETURN NEW;
      END;
      $$
    `);
    await queryRunner.query(`
      CREATE TRIGGER "TR_Commission_phase2_writer_guard"
      BEFORE INSERT OR UPDATE ON "Commission"
      FOR EACH ROW EXECUTE FUNCTION rad_require_phase2_commission_writer()
    `);
    // The Phase 1 lifecycle guard rejected every payload update except a
    // transaction explicitly marked v1. Keep that legacy behavior quiesced
    // here, while allowing this API's v2 transaction marker through both
    // guards. The phase2 guard above still rejects v1 writes fail-closed.
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION rad_guard_legacy_commission_payload_write()
      RETURNS trigger LANGUAGE plpgsql AS $rad$
      BEGIN
        IF TG_OP = 'INSERT' THEN
          IF NEW."lifecycle" IS NULL THEN
            NEW."lifecycle" := jsonb_build_object(
              'version', 1,
              'phase', CASE COALESCE(NEW."payload"->>'stage', '')
                WHEN 'feasibility' THEN 'review'
                WHEN 'quote' THEN 'quote'
                WHEN 'approval_deposit' THEN 'quote'
                WHEN 'making' THEN 'making'
                WHEN 'pre_kiln' THEN 'making'
                WHEN 'firing' THEN 'making'
                WHEN 'reveal' THEN 'balance'
                WHEN 'shipping' THEN 'balance'
                WHEN 'complete' THEN 'fulfillment'
                WHEN 'declined' THEN 'declined'
                ELSE 'submitted'
              END,
              'assignedArtistId', NULL,
              'specificationRevision', 0,
              'acceptedSpecificationRevision', NULL,
              'quoteRevision', 0,
              'acceptedQuoteRevision', NULL,
              'depositStatus', 'pending',
              'balanceStatus', 'pending',
              'shipmentStatus', 'not_ready',
              'blocked', true,
              'revision', 0,
              'reconciliation', jsonb_build_array('assignment_unverified', 'new_legacy_commission_requires_reconciliation')
            );
          END IF;
          RETURN NEW;
        END IF;

        IF OLD."lifecycle" IS NOT NULL
          AND NEW."payload" IS DISTINCT FROM OLD."payload"
          AND COALESCE(current_setting('rad.commission_lifecycle_writer', true), '') NOT IN ('v1', 'v2')
        THEN
          RAISE EXCEPTION 'legacy commission payload writes are quiesced during lifecycle rollout'
            USING ERRCODE = '55000';
        END IF;
        RETURN NEW;
      END;
      $rad$
    `);
    await queryRunner.query(`
      CREATE TABLE "ArtistProfile" (
        "artistId" text NOT NULL,
        "available" boolean NOT NULL DEFAULT true,
        "unavailableUntil" timestamptz,
        "capacity" integer NOT NULL DEFAULT 3 CHECK ("capacity" BETWEEN 1 AND 100),
        "autoAssignEnabled" boolean NOT NULL DEFAULT true,
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_ArtistProfile" PRIMARY KEY ("artistId"),
        CONSTRAINT "FK_ArtistProfile_user" FOREIGN KEY ("artistId")
          REFERENCES "User"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`
      INSERT INTO "ArtistProfile" ("artistId")
      SELECT "id" FROM "User" WHERE "role" = 'artist'
      ON CONFLICT ("artistId") DO NOTHING
    `);
    await queryRunner.query(`
      CREATE FUNCTION rad_create_artist_profile() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW."role" = 'artist' THEN
          INSERT INTO "ArtistProfile" ("artistId") VALUES (NEW."id") ON CONFLICT ("artistId") DO NOTHING;
        END IF;
        RETURN NEW;
      END;
      $$
    `);
    await queryRunner.query(
      `CREATE TRIGGER "TR_User_artist_profile" AFTER INSERT OR UPDATE OF "role" ON "User" FOR EACH ROW EXECUTE FUNCTION rad_create_artist_profile()`,
    );
    await queryRunner.query(`
      CREATE TABLE "ArtistSpecialty" (
        "artistId" text NOT NULL,
        "categoryId" text NOT NULL,
        CONSTRAINT "PK_ArtistSpecialty" PRIMARY KEY ("artistId", "categoryId"),
        CONSTRAINT "FK_ArtistSpecialty_profile" FOREIGN KEY ("artistId")
          REFERENCES "ArtistProfile"("artistId") ON DELETE CASCADE,
        CONSTRAINT "FK_ArtistSpecialty_category" FOREIGN KEY ("categoryId")
          REFERENCES "Category"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_ArtistSpecialty_categoryId" ON "ArtistSpecialty" ("categoryId")`,
    );
    await queryRunner.query(`
      CREATE TABLE "CommissionAssignmentCursor" (
        "categoryId" text NOT NULL,
        "nextIndex" bigint NOT NULL DEFAULT 0 CHECK ("nextIndex" >= 0),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_CommissionAssignmentCursor" PRIMARY KEY ("categoryId"),
        CONSTRAINT "FK_CommissionAssignmentCursor_category" FOREIGN KEY ("categoryId")
          REFERENCES "Category"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `ALTER TABLE "Commission" ADD COLUMN IF NOT EXISTS "categoryId" text`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_Commission_categoryId" ON "Commission" ("categoryId")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_Commission_lifecycle_artist_phase" ON "Commission" ((lifecycle->>'assignedArtistId'), (lifecycle->>'phase')) WHERE lifecycle IS NOT NULL`,
    );
    await queryRunner.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'FK_Commission_categoryId') THEN
        ALTER TABLE "Commission" ADD CONSTRAINT "FK_Commission_categoryId"
          FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE SET NULL;
      END IF;
    END $$`);
    await queryRunner.query(`
      CREATE TABLE "CommissionAssignment" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "commissionId" text NOT NULL,
        "previousArtistId" text,
        "artistId" text,
        "actorKey" text NOT NULL,
        "source" text NOT NULL CHECK ("source" IN ('automatic', 'manual', 'unassigned')),
        "reason" text,
        "operationId" uuid NOT NULL,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_CommissionAssignment" PRIMARY KEY ("id"),
        CONSTRAINT "FK_CommissionAssignment_commission" FOREIGN KEY ("commissionId")
          REFERENCES "Commission"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_CommissionAssignment_artist" FOREIGN KEY ("artistId")
          REFERENCES "User"("id") ON DELETE SET NULL,
        CONSTRAINT "FK_CommissionAssignment_previousArtist" FOREIGN KEY ("previousArtistId")
          REFERENCES "User"("id") ON DELETE SET NULL,
        CONSTRAINT "UQ_CommissionAssignment_operation" UNIQUE ("commissionId", "operationId")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_CommissionAssignment_artist_created" ON "CommissionAssignment" ("artistId", "createdAt" DESC)`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_CommissionAssignment_commission_created" ON "CommissionAssignment" ("commissionId", "createdAt" DESC)`,
    );
    await queryRunner.query(`
      CREATE TABLE "CommissionRegistrationReceipt" (
        "ownerKey" text NOT NULL,
        "operationId" uuid NOT NULL,
        "requestHash" text NOT NULL,
        "commissionId" text NOT NULL,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_CommissionRegistrationReceipt" PRIMARY KEY ("ownerKey", "operationId"),
        CONSTRAINT "UQ_CommissionRegistrationReceipt_commission" UNIQUE ("commissionId"),
        CONSTRAINT "FK_CommissionRegistrationReceipt_commission" FOREIGN KEY ("commissionId")
          REFERENCES "Commission"("id") ON DELETE CASCADE
      )
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const [state] = (await queryRunner.query(`
      SELECT EXISTS (SELECT 1 FROM "CommissionAssignment") AS "hasHistory",
             EXISTS (SELECT 1 FROM "ArtistSpecialty") AS "hasSpecialties",
             EXISTS (SELECT 1 FROM "ArtistProfile" WHERE "capacity" <> 3 OR NOT "available" OR NOT "autoAssignEnabled" OR "unavailableUntil" IS NOT NULL) AS "hasConfiguration",
             EXISTS (SELECT 1 FROM "Commission" WHERE "categoryId" IS NOT NULL) AS "hasCategory"
             , EXISTS (SELECT 1 FROM "CommissionRegistrationReceipt") AS "hasRegistrations",
             EXISTS (SELECT 1 FROM "CommissionAssignmentCursor") AS "hasCursor"
    `)) as Array<{
      hasHistory: boolean;
      hasSpecialties: boolean;
      hasConfiguration: boolean;
      hasCategory: boolean;
      hasRegistrations: boolean;
      hasCursor: boolean;
    }>;
    if (
      state?.hasHistory ||
      state?.hasSpecialties ||
      state?.hasConfiguration ||
      state?.hasCategory ||
      state?.hasRegistrations ||
      state?.hasCursor
    ) {
      throw new Error(
        "Artist assignment data exists; restore from backup before reverting this migration.",
      );
    }
    // Restore the Phase 1 compatibility function before removing the
    // Phase 2 write barrier. This makes rollback return the old migration
    // semantics exactly; the deployment must stop the Phase 2 API first.
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION rad_guard_legacy_commission_payload_write()
      RETURNS trigger LANGUAGE plpgsql AS $rad$
      BEGIN
        IF TG_OP = 'INSERT' THEN
          IF NEW."lifecycle" IS NULL THEN
            NEW."lifecycle" := jsonb_build_object(
              'version', 1,
              'phase', CASE COALESCE(NEW."payload"->>'stage', '')
                WHEN 'feasibility' THEN 'review'
                WHEN 'quote' THEN 'quote'
                WHEN 'approval_deposit' THEN 'quote'
                WHEN 'making' THEN 'making'
                WHEN 'pre_kiln' THEN 'making'
                WHEN 'firing' THEN 'making'
                WHEN 'reveal' THEN 'balance'
                WHEN 'shipping' THEN 'balance'
                WHEN 'complete' THEN 'fulfillment'
                WHEN 'declined' THEN 'declined'
                ELSE 'submitted'
              END,
              'assignedArtistId', NULL,
              'specificationRevision', 0,
              'acceptedSpecificationRevision', NULL,
              'quoteRevision', 0,
              'acceptedQuoteRevision', NULL,
              'depositStatus', 'pending',
              'balanceStatus', 'pending',
              'shipmentStatus', 'not_ready',
              'blocked', true,
              'revision', 0,
              'reconciliation', jsonb_build_array('assignment_unverified', 'new_legacy_commission_requires_reconciliation')
            );
          END IF;
          RETURN NEW;
        END IF;

        IF OLD."lifecycle" IS NOT NULL
          AND NEW."payload" IS DISTINCT FROM OLD."payload"
          AND current_setting('rad.commission_lifecycle_writer', true) IS DISTINCT FROM 'v1'
        THEN
          RAISE EXCEPTION 'legacy commission payload writes are quiesced during lifecycle rollout'
            USING ERRCODE = '55000';
        END IF;
        RETURN NEW;
      END;
      $rad$
    `);
    await queryRunner.query(
      `DROP TRIGGER "TR_Commission_phase2_writer_guard" ON "Commission"`,
    );
    await queryRunner.query(
      `DROP FUNCTION rad_require_phase2_commission_writer()`,
    );
    await queryRunner.query(`DROP TABLE "CommissionRegistrationReceipt"`);
    await queryRunner.query(
      `DROP INDEX "IDX_CommissionAssignment_commission_created"`,
    );
    await queryRunner.query(
      `DROP INDEX "IDX_CommissionAssignment_artist_created"`,
    );
    await queryRunner.query(`DROP TABLE "CommissionAssignment"`);
    await queryRunner.query(
      `ALTER TABLE "Commission" DROP CONSTRAINT IF EXISTS "FK_Commission_categoryId"`,
    );
    await queryRunner.query(`DROP INDEX "IDX_Commission_categoryId"`);
    await queryRunner.query(
      `DROP INDEX "IDX_Commission_lifecycle_artist_phase"`,
    );
    await queryRunner.query(
      `ALTER TABLE "Commission" DROP COLUMN IF EXISTS "categoryId"`,
    );
    await queryRunner.query(`DROP TABLE "CommissionAssignmentCursor"`);
    await queryRunner.query(`DROP INDEX "IDX_ArtistSpecialty_categoryId"`);
    await queryRunner.query(`DROP TABLE "ArtistSpecialty"`);
    await queryRunner.query(`DROP TRIGGER "TR_User_artist_profile" ON "User"`);
    await queryRunner.query(`DROP FUNCTION rad_create_artist_profile()`);
    await queryRunner.query(`DROP TABLE "ArtistProfile"`);
  }
}
