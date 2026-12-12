# RAD-198/199 release and recovery notes

This procedure applies after the stacked Phase 2 pull request has been reviewed
and merged into `feat/rad-194-commission-lifecycle`. It does not authorize a
production release.

## Release order

1. Re-run the combined Phase 1/Phase 2 CI on PR #230 and obtain a separate
   production release approval before merging that PR into `main`.
2. The existing API deployment workflow runs the signed migration artifact
   through its `migrate` job before its API `release` job. The deployment broker
   verifies the signed migration manifest, migration approval hash and
   offsite-backup readiness before running pending migrations.
3. Migration `1794700000000-AddArtistAssignment` installs the commission-write
   compatibility trigger first, then adds the artist configuration, specialties,
   category cursor, commission category, assignment history and registration
   idempotency tables. Migration `1794600000000-AddCommissionLifecycle` is its
   required predecessor.
4. The trigger rejects commission inserts and updates from the Phase 1 API
   (`rad.commission_lifecycle_writer = 'v1'`) with SQLSTATE `55000`. Phase 2
   writes set `v2` inside the database transaction. A request blocked during the
   cutover fails explicitly and leaves no partial commission write; it must be
   retried after the Phase 2 API is healthy. Do not route writes back to a Phase 1
   API while this migration is present.
5. Confirm API health and commission registration/assignment before releasing
   the dependent Storefront and Admin artifacts. The existing frontend release
   workflow waits for its checks and API release dependency as configured.

## Failure and rollback

- If migration approval, signed-artifact verification, backup verification or
  migration execution fails, the release workflow fails closed before releasing
  the API artifact. Investigate and retry the same verified Phase 2 artifact
  after correcting the cause; the database trigger keeps Phase 1 writes
  quiesced if the migration committed but the API release did not.
- After any Phase 2 assignment history, specialties, non-default artist
  configuration, category mapping, cursor advancement or registration receipt
  exists, the migration's `down()` intentionally refuses to remove Phase 2
  schema. Prefer a forward fix and redeploy of the compatible Phase 2 API.
- A rollback to Phase 1 after Phase 2 traffic requires restoring the verified
  pre-migration offsite backup and coordinating the matching API artifact. This
  can discard writes made after that backup; reconcile those writes before
  authorizing restore. Never use `down()` to erase live assignment or payment
  history.
- Production backup/restore and reconciliation readiness were not inspected or
  exercised for this change. The release approver must verify them before PR
  #230 is merged into `main`.

## Isolated verification

`apps/api/src/database/artist-assignment-migration.spec.ts` uses disposable
PostgreSQL to verify additive schema, legacy data preservation, Phase 1 writer
rejection, Phase 2 writer acceptance and rollback refusal after configuration
exists. `apps/api/src/commissions/artist-assignment.spec.ts` verifies
transactional capacity reservation across same and different category cursors.
The commission Playwright suite uses a disposable PostgreSQL instance and local
API, Storefront and Admin processes.
