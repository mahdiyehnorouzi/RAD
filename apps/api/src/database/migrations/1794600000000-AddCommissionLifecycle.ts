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
    await queryRunner.query(
      `ALTER TABLE "Commission" ADD "lifecycle" jsonb`,
    );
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
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "CommissionCommandReceipt"`);
    await queryRunner.query(
      `ALTER TABLE "Commission" DROP COLUMN "lifecycle"`,
    );
  }
}
