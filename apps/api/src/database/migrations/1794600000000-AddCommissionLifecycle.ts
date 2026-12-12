import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Adds normalized lifecycle state and durable command idempotency receipts.
 * Existing Commission.payload JSON is never rewritten. Each legacy row is
 * mapped to a blocked lifecycle with unverified payments/assignment so no
 * legacy flag can authorize work, settlement, shipment, or delivery.
 *
 * `down` drops only the new state/receipt structures. The original payload,
 * message history, media references, and identifiers remain untouched and
 * can be classified again if this migration is re-applied.
 */
export class AddCommissionLifecycle1794600000000 implements MigrationInterface {
  name = "AddCommissionLifecycle1794600000000";

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "Commission" ADD "lifecycle" jsonb`);
    await queryRunner.query(`
      UPDATE "Commission"
      SET "lifecycle" = jsonb_build_object(
        'version', 1,
        'phase', CASE COALESCE("payload"->>'stage', '')
          WHEN 'design_submitted' THEN 'submitted'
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
        'reconciliation', to_jsonb(array_remove(ARRAY[
          'assignment_unverified',
          CASE WHEN COALESCE("payload"->>'stage', '') NOT IN (
            'design_submitted', 'feasibility', 'quote', 'approval_deposit',
            'making', 'pre_kiln', 'firing', 'reveal', 'shipping', 'complete', 'declined'
          ) THEN 'unknown_legacy_stage' END,
          CASE WHEN "payload"->>'stage' = 'approval_deposit'
            THEN 'quote_acceptance_unverified' END,
          CASE WHEN "payload"->>'stage' IN (
            'making', 'pre_kiln', 'firing', 'reveal', 'shipping', 'complete'
          ) THEN 'payment_evidence_required' END,
          CASE WHEN "payload"->>'stage' IN ('shipping', 'complete')
            THEN 'shipment_evidence_required' END,
          CASE WHEN "payload"->>'stage' = 'complete'
            THEN 'delivery_evidence_required' END,
          CASE WHEN CASE
            WHEN jsonb_typeof("payload"->'payments') = 'array'
              THEN jsonb_array_length("payload"->'payments') > 0
            ELSE false
          END THEN 'legacy_payments_require_reconciliation' END
        ], NULL))
      )
    `);
    await queryRunner.query(`
      CREATE TABLE "CommissionCommandReceipt" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "commissionId" text NOT NULL,
        "operationId" uuid NOT NULL,
        "actorKey" text NOT NULL,
        "requestHash" text NOT NULL,
        "command" jsonb NOT NULL,
        "result" jsonb NOT NULL,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_CommissionCommandReceipt" PRIMARY KEY ("id"),
        CONSTRAINT "FK_CommissionCommandReceipt_commission"
          FOREIGN KEY ("commissionId") REFERENCES "Commission"("id") ON DELETE CASCADE,
        CONSTRAINT "UQ_CommissionCommandReceipt_commission_operation"
          UNIQUE ("commissionId", "operationId")
      )
    `);
    await queryRunner.query(`
      CREATE TABLE "CommissionPaymentEvidence" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "commissionId" text NOT NULL,
        "operationId" uuid NOT NULL,
        "submittedBy" text NOT NULL,
        "requestHash" text NOT NULL,
        "kind" text NOT NULL CHECK ("kind" IN ('deposit', 'balance')),
        "amountToman" integer NOT NULL CHECK ("amountToman" > 0),
        "quoteRevision" integer NOT NULL CHECK ("quoteRevision" > 0),
        "receiptImage" text NOT NULL,
        "receiptHash" text NOT NULL,
        "status" text NOT NULL DEFAULT 'pending_review'
          CHECK ("status" IN ('pending_review', 'verified', 'rejected')),
        "audit" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "reviewedBy" text,
        "reviewedAt" timestamptz,
        "rejectionReason" jsonb,
        "submittedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_CommissionPaymentEvidence" PRIMARY KEY ("id"),
        CONSTRAINT "FK_CommissionPaymentEvidence_commission"
          FOREIGN KEY ("commissionId") REFERENCES "Commission"("id") ON DELETE CASCADE,
        CONSTRAINT "UQ_CommissionPaymentEvidence_commission_operation"
          UNIQUE ("commissionId", "operationId"),
        CONSTRAINT "UQ_CommissionPaymentEvidence_receipt_hash"
          UNIQUE ("receiptHash")
      )
    `);
    // During migration-first deployment, the previous API may still be
    // serving traffic. Freeze writes to normalized rows, and classify any
    // old-version inserts made after the backfill immediately. This closes
    // the race where a newly-created legacy commission would otherwise sit
    // at lifecycle=NULL until a new API read or mutation.
    await queryRunner.query(`
      CREATE FUNCTION rad_guard_legacy_commission_payload_write()
      RETURNS trigger LANGUAGE plpgsql AS $$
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
      $$
    `);
    await queryRunner.query(`
      CREATE TRIGGER "TR_Commission_legacy_payload_write_guard"
      BEFORE INSERT OR UPDATE ON "Commission"
      FOR EACH ROW EXECUTE FUNCTION rad_guard_legacy_commission_payload_write()
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const [state] = (await queryRunner.query(`
      SELECT
        EXISTS (SELECT 1 FROM "CommissionCommandReceipt") AS "hasCommands",
        EXISTS (SELECT 1 FROM "CommissionPaymentEvidence") AS "hasEvidence"
    `)) as Array<{ hasCommands: boolean; hasEvidence: boolean }>;
    if (state?.hasCommands || state?.hasEvidence) {
      throw new Error(
        "Commission lifecycle rollback refused: command or financial audit records exist; restore the pre-migration backup instead.",
      );
    }
    await queryRunner.query(
      `DROP TRIGGER "TR_Commission_legacy_payload_write_guard" ON "Commission"`,
    );
    await queryRunner.query(
      `DROP FUNCTION rad_guard_legacy_commission_payload_write()`,
    );
    await queryRunner.query(`DROP TABLE "CommissionPaymentEvidence"`);
    await queryRunner.query(`DROP TABLE "CommissionCommandReceipt"`);
    await queryRunner.query(`ALTER TABLE "Commission" DROP COLUMN "lifecycle"`);
  }
}
