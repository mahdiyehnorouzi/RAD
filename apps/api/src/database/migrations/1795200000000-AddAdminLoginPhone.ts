import { MigrationInterface, QueryRunner } from "typeorm";

/** Keep storefront identities and order ownership intact when staff use the same mobile. */
export class AddAdminLoginPhone1795200000000 implements MigrationInterface {
  name = "AddAdminLoginPhone1795200000000";

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "User"
        ADD COLUMN "adminPhone" text,
        ADD COLUMN "adminPhoneVersion" integer NOT NULL DEFAULT 0
    `);
    await queryRunner.query(
      'CREATE UNIQUE INDEX "UQ_User_adminPhone" ON "User" ("adminPhone")',
    );
    // Existing staff had either of these fields as an admin login identifier.
    // Prefer a verified number, otherwise the existing staff contact number.
    // The unique constraint fails closed if legacy staff assignments conflict.
    await queryRunner.query(`
      UPDATE "User"
      SET "adminPhone" = COALESCE("verifiedPhone", "phone"),
          "adminPhoneVersion" = 1
      WHERE "adminRole" IS NOT NULL
        AND COALESCE("verifiedPhone", "phone") ~ '^09[0-9]{9}$'
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX "UQ_User_adminPhone"');
    await queryRunner.query(`
      ALTER TABLE "User"
        DROP COLUMN "adminPhoneVersion",
        DROP COLUMN "adminPhone"
    `);
  }
}
