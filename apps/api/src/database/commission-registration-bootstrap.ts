import type { Logger } from "@nestjs/common";
import type { DataSource } from "typeorm";

/**
 * Idempotent ensure for commission registration + assignment history tables
 * introduced in `AddArtistAssignment1794700000000`. `TYPEORM_SYNCHRONIZE` does
 * not create these (no entities) — local DBs that never ran migrations hit 500
 * on `POST /commissions`.
 */
export async function ensureCommissionRegistrationTables(
  dataSource: DataSource,
  logger: Logger,
) {
  await dataSource.query(`
    CREATE TABLE IF NOT EXISTS "ArtistProfile" (
      "artistId" text NOT NULL,
      "available" boolean NOT NULL DEFAULT true,
      "unavailableUntil" timestamptz,
      "capacity" integer NOT NULL DEFAULT 3 CHECK ("capacity" BETWEEN 1 AND 100),
      "autoAssignEnabled" boolean NOT NULL DEFAULT true,
      "updatedAt" timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT "PK_ArtistProfile" PRIMARY KEY ("artistId")
    )
  `);
  await dataSource.query(`
    CREATE TABLE IF NOT EXISTS "ArtistSpecialty" (
      "artistId" text NOT NULL,
      "categoryId" text NOT NULL,
      CONSTRAINT "PK_ArtistSpecialty" PRIMARY KEY ("artistId", "categoryId")
    )
  `);
  await dataSource.query(`
    CREATE TABLE IF NOT EXISTS "CommissionAssignmentCursor" (
      "categoryId" text NOT NULL,
      "nextIndex" bigint NOT NULL DEFAULT 0 CHECK ("nextIndex" >= 0),
      "updatedAt" timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT "PK_CommissionAssignmentCursor" PRIMARY KEY ("categoryId")
    )
  `);
  await dataSource.query(`
    CREATE TABLE IF NOT EXISTS "CommissionAssignment" (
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
      CONSTRAINT "UQ_CommissionAssignment_operation" UNIQUE ("commissionId", "operationId")
    )
  `);
  await dataSource.query(`
    CREATE TABLE IF NOT EXISTS "CommissionRegistrationReceipt" (
      "ownerKey" text NOT NULL,
      "operationId" uuid NOT NULL,
      "requestHash" text NOT NULL,
      "commissionId" text NOT NULL,
      "createdAt" timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT "PK_CommissionRegistrationReceipt" PRIMARY KEY ("ownerKey", "operationId"),
      CONSTRAINT "UQ_CommissionRegistrationReceipt_commission" UNIQUE ("commissionId")
    )
  `);
  await dataSource.query(
    `CREATE INDEX IF NOT EXISTS "IDX_CommissionAssignment_artist_created" ON "CommissionAssignment" ("artistId", "createdAt" DESC)`,
  );
  await dataSource.query(
    `CREATE INDEX IF NOT EXISTS "IDX_CommissionAssignment_commission_created" ON "CommissionAssignment" ("commissionId", "createdAt" DESC)`,
  );
  await dataSource.query(`
    INSERT INTO "ArtistProfile" ("artistId")
    SELECT "id" FROM "User" WHERE "role" = 'artist'
    ON CONFLICT ("artistId") DO NOTHING
  `);
  logger.log("Commission registration/assignment tables ensured.");
}
