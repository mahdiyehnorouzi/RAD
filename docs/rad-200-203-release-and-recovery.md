# RAD-200–203 release and recovery notes

This procedure applies to the Phase 3 stack after review and merge into the
Phase 1/2 parent branch. It does not authorize a production release.

## Release order

1. Keep PR #232 based on `feat/rad-194-commission-lifecycle`; merge it only
   after Phase 3 CI and combined Phase 1/2/3 verification pass.
2. Verify an offsite database backup and restore rehearsal before authorizing
   the production merge. Never run the migration against production as part of
   this QA.
3. Configure `COMMISSION_MEDIA_BUCKET` as a private S3-compatible bucket that
   is distinct from `SEAWEEDFS_BUCKET`. The API refuses upload signing if the
   private bucket is absent or aliases the public catalog bucket. Configure
   the bucket credentials and endpoint before releasing the API.
4. The additive `1794800000000-AddCommissionAttachments` migration creates
   attachment ownership metadata. Existing commission JSON, legacy messages,
   and simulated payment records are not rewritten or promoted. The API stores
   attachment message snapshots alongside their private-object metadata so
   subsequent payload updates cannot orphan a linked conversation entry.
5. Follow the signed migration and release workflow already used by the
   Phase 1/2 stack. Keep the Phase 2 commission-write compatibility guard in
   place; do not route new-version writes to an older commission API.
6. After API health checks pass, verify a disposable customer/artist message,
   private image/audio upload, authorized file read, and a versioned quote
   review before releasing dependent Storefront and Admin artifacts.

## Failure and rollback

- If the private bucket is unavailable, customer orders and text conversation
  remain available; attachment signing fails with an actionable service error.
  Correct the bucket configuration and retry the same attachment intent.
- If migration or API release fails, stop release promotion and keep the
  compatible API version serving commission writes. Restore the verified
  offsite backup only under the existing production recovery approval and
  reconciliation process.
- Rollback preserves the attachment table whenever it contains rows. This
  avoids deleting historical file ownership records and links. After attachment
  use, prefer a forward-compatible API fix; a database restore to a pre-Phase 3
  backup can lose subsequent messages and attachments and requires explicit
  reconciliation.
- Never make the private attachment bucket public as a rollback workaround.
  Do not remove private objects until database references and the retention
  window have been reviewed.

## Verification scope

The Phase 3 test harness starts disposable PostgreSQL, the API, Storefront,
Admin, and a local private S3-compatible mock. It exercises commission-specific
registration, messaging, attachment ownership, authorized streaming, and
responsive pages. Production backups, object-store policy and restore readiness
must be verified by the release owner; no production writes or migrations are
part of this change.
