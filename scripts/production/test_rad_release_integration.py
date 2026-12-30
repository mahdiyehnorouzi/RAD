"""Integration tests against a REAL, ephemeral PostgreSQL 16 instance.

Starts a throwaway `postgres:16-alpine` Docker container, points a
production-shaped extract of `apps/api` (the tree `package-api.sh` ships)
at it, and exercises the broker's
migration functions (migration_show, backup_database, run_pending_migrations,
reconcile_migrations) with nothing mocked except the three Postgres
client-binary paths (PG_DUMP/PG_RESTORE/PSQL), which this module redirects
into the same container via `docker exec` (it ships its own pg_dump/
pg_restore/psql — the host running this test may not; `npm`/`node` run
natively on the host either way, same as a real VPS release). Skips
cleanly — never fails — when Docker or this repository's own installed
Node dependencies aren't available, so it never blocks an environment that
genuinely can't run it.

Never touches any real/shared database: the container is created fresh
under a unique name, used only by this process, and force-removed in
tearDownClass (and via --rm if the process is killed before that runs).
"""
import hashlib
import importlib.util
import json
import os
import shutil
import subprocess
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location("rad_release", Path(__file__).with_name("rad_release.py"))
broker = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(broker)

REPO_ROOT = Path(__file__).resolve().parents[2]
API_DIR = REPO_ROOT / "apps" / "api"
MIGRATIONS_DIR = API_DIR / "src" / "database" / "migrations"
# Same selection `scripts/production/make-manifest.py` signs into release.json.
# The broker refuses when migration:show's count differs from that signed
# list, so this test must hash the staged artifact's files with that glob
# rather than a hand-maintained subset.
PHONE_MIGRATION = "1793510000000-AddUserContactPhone.ts"
ADDRESS_BOOK_MIGRATION = "1793600000000-AddCustomerAddressBook.ts"
# Phase 2, PR 2: `User.verifiedPhone` (nullable, unique) + dropping NOT
# NULL on `User.email`, for phone-only (SMS OTP) accounts. A separate
# column from PHONE_MIGRATION's unverified contact `phone` — see that
# migration file's own header for why they must never be merged. Chronologically
# the newest migration as of this PR, so it is the one `migration:revert`
# below actually reverts.
VERIFIED_PHONE_MIGRATION = "1793700000000-AddUserVerifiedPhone.ts"
# Google Sign-In: `User.googleId` (nullable, unique) + dropping NOT NULL on
# `User.passwordHash` (a Google-only account never gets one). Additive/
# loosening only on top of the baseline "User" stand-in below, same
# reasoning as VERIFIED_PHONE_MIGRATION. Chronologically the newest
# migration as of this PR, so it is the one `migration:revert` reverts
# first below.
GOOGLE_AUTH_MIGRATION = "1793800000000-AddUserGoogleAuth.ts"
# "Message to RAD": `Order.message` (nullable text), the optional note a
# buyer can leave at checkout, shown only in admin order review (RAD-060).
# Purely additive, no constraint to loosen or tighten.
ORDER_MESSAGE_MIGRATION = "1793900000000-AddOrderMessage.ts"
# Permanent RAD identity registry. Additive tables, a sequence, and two
# triggers on Product.
RAD_IDENTITY_MIGRATION = "1794000000000-AddRadIdentity.ts"
# Express Post fee and the chosen method, stored on the order. Additive
# columns only. Chronologically the newest migration, so it is the one
# `migration:revert` reverts first below.
ORDER_SHIPPING_MIGRATION = "1794100000000-AddOrderShipping.ts"
ORDER_GIFT_DELIVERY_MIGRATION = "1794200000000-AddOrderGiftDelivery.ts"
# Data-only backfill of the self-reported contact `User.phone` from the
# OTP-proven `User.verifiedPhone`, the first time `phone` is still unset
# (see `AuthService.backfillContactPhone`). No column/index change, and a
# no-op for both seed users below (neither has a `verifiedPhone` set), so
# it adds no new forward-state assertions here.
BACKFILL_CONTACT_PHONE_MIGRATION = (
    "1794300000000-BackfillContactPhoneFromVerifiedPhone.ts"
)
# `Notice.messageId` (nullable text), linking a `commission_message`
# notice to the specific `StageMessage.id` it was created for (BUG-03).
# Purely additive, no constraint to loosen or tighten.
ADD_NOTICE_MESSAGE_ID_MIGRATION = "1794400000000-AddNoticeMessageId.ts"
# Parent category rows plus nullable Product.subcategoryId.
CATEGORIES_MIGRATION = "1794500000000-AddCategories.ts"
# Normalized commission lifecycle and durable command receipts. Chronologically
# the newest migration as of this PR, so it is the one `migration:revert`
# reverts first below.
COMMISSION_LIFECYCLE_MIGRATION = "1794600000000-AddCommissionLifecycle.ts"
ARTIST_ASSIGNMENT_MIGRATION = "1794700000000-AddArtistAssignment.ts"
COMMISSION_ATTACHMENTS_MIGRATION = "1794800000000-AddCommissionAttachments.ts"
COMMISSION_FINANCIAL_LEDGER_MIGRATION = (
    "1794900000000-AddCommissionFinancialLedger.ts"
)
COMMISSION_PRODUCTION_MIGRATION = "1795000000000-AddCommissionProduction.ts"
COMMISSION_NOTIFICATION_MIGRATION = "1795100000000-AddCommissionNotificationOutbox.ts"
ADMIN_LOGIN_PHONE_MIGRATION = "1795200000000-AddAdminLoginPhone.ts"
CLI_DATA_SOURCE = API_DIR / "src" / "database" / "cli-data-source.ts"

DOCKER = shutil.which("docker")
NPM = shutil.which("npm")
NODE = shutil.which("node")


def _docker_daemon_reachable():
    if not DOCKER:
        return False
    try:
        subprocess.run([DOCKER, "version", "--format", "{{.Server.Version}}"],
                       capture_output=True, timeout=10, check=True)
        return True
    except (OSError, subprocess.SubprocessError):
        return False


def _prerequisites_met():
    return bool(
        DOCKER and NPM and NODE and (MIGRATIONS_DIR / PHONE_MIGRATION).exists()
        and CLI_DATA_SOURCE.exists()
        and (REPO_ROOT / "node_modules" / "typeorm" / "cli.js").exists()
        and _docker_daemon_reachable()
    )


def file_sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


@unittest.skipUnless(_prerequisites_met(),
                     "Requires Docker (daemon reachable) and this repo's own installed Node "
                     "dependencies (npm ci) — skipped, not failed, when either is unavailable.")
class RealPostgresMigrationTests(unittest.TestCase):
    """No broker function under test here is mocked — only the three
    Postgres client binary PATHS are redirected into the container, and
    SAFE_ENV's PATH is widened so the real local npm/node this test invokes
    can resolve their own dependencies on this machine."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(prefix="rad-migrate-it-")
        cls.backup_dir = Path(cls.tmp.name) / "backups"
        cls.backup_dir.mkdir(mode=0o700)
        cls.container = f"rad-migrate-it-{os.getpid()}-{int(time.time())}"
        cls.verify_container = f"{cls.container}-restore"
        cls.network = f"{cls.container}-net"
        subprocess.run([DOCKER, "rm", "-f", cls.container], capture_output=True)  # best-effort, stale name
        subprocess.run([DOCKER, "rm", "-f", cls.verify_container], capture_output=True)
        subprocess.run([DOCKER, "network", "rm", cls.network], capture_output=True)
        subprocess.run([DOCKER, "network", "create", cls.network],
                       check=True, capture_output=True, text=True, timeout=15)
        subprocess.run([
            DOCKER, "run", "-d", "--rm", "--name", cls.container,
            "-v", f"{cls.backup_dir}:{cls.backup_dir}",
            "-e", "POSTGRES_PASSWORD=postgres", "-e", "POSTGRES_DB=rad_migrate_it",
            "-p", "127.0.0.1::5432",
            "postgres:16-alpine",
        ], check=True, capture_output=True, text=True, timeout=60)
        try:
            cls.port = cls._published_port()
            cls._wait_ready()
            subprocess.run([DOCKER, "network", "connect", cls.network, cls.container],
                           check=True, capture_output=True, text=True, timeout=15)
            subprocess.run([
                DOCKER, "run", "-d", "--rm", "--name", cls.verify_container,
                "--network", cls.network, "--network-alias", "rad-migrate-verify",
                "-e", "POSTGRES_PASSWORD=postgres",
                "-e", "POSTGRES_DB=rad_restore_verify",
                "postgres:16-alpine",
            ], check=True, capture_output=True, text=True, timeout=60)
            cls._wait_ready_for(cls.verify_container)
            cls.verify_database_url = (
                "postgresql://postgres:postgres@rad-migrate-verify:5432/rad_restore_verify"
            )
            cls._stage_production_artifact()
            cls._create_baseline_schema()
        except Exception:
            subprocess.run([DOCKER, "rm", "-f", cls.container], capture_output=True)
            subprocess.run([DOCKER, "rm", "-f", cls.verify_container], capture_output=True)
            subprocess.run([DOCKER, "network", "rm", cls.network], capture_output=True)
            raise
        cls.database_url = f"postgresql://postgres:postgres@127.0.0.1:{cls.port}/rad_migrate_it"

    @classmethod
    def _wait_ready_for(cls, container, attempts=40):
        last_error = None
        for _ in range(attempts):
            result = subprocess.run(
                [DOCKER, "exec", container, "psql",
                 "postgresql://postgres:postgres@127.0.0.1:5432/postgres",
                 "-tAc", "SELECT 1;"],
                capture_output=True, text=True, timeout=10)
            if result.returncode == 0 and result.stdout.strip() == "1":
                return
            last_error = result.stderr.strip()
            time.sleep(0.5)
        raise RuntimeError(f"Postgres test container did not become ready in time: {last_error}")

    @classmethod
    def _stage_production_artifact(cls):
        """Exercise the actual production archive and broker extractor, not
        symlinks back into the full checkout's development dependencies."""
        subprocess.run([NPM, "run", "build", "--workspace", "@rad/api"],
                       cwd=REPO_ROOT, check=True, timeout=300)
        subprocess.run(["bash", "scripts/production/package-api.sh"],
                       cwd=REPO_ROOT, check=True, timeout=600)
        root = Path(cls.tmp.name) / "artifact"
        root.mkdir()
        archive = REPO_ROOT / "api-release.tar.gz"
        try:
            broker.unpack_api(archive, root)
        finally:
            archive.unlink()
        api = root / "apps" / "api"
        assert (root / "node_modules" / "typeorm" / "cli.js").is_file()
        assert not (root / "node_modules" / "next").exists()
        # Resolve the compiled API module graph without opening a listener or
        # touching any database, then resolve the TS seed registry. The test
        # below uses this same extracted tree for real Postgres migrations.
        subprocess.run([NODE, "-e", "require('./dist/app.module.js')"],
                       cwd=api, check=True, timeout=30,
                       env={**os.environ, "NODE_ENV": "test"})
        subprocess.run([str(root / "node_modules" / ".bin" / "tsx"), "-e",
                        "import { artworkRecords } from '@rad/artworks'; if (!artworkRecords.length) process.exit(1)"],
                       cwd=api, check=True, timeout=30)
        cls.api_dir = api

    @classmethod
    def _create_baseline_schema(cls):
        # The real production database already has every OTHER table by
        # the time this migration ever runs there (see
        # docs/db-migration-runbook-product-attributes.md: "generated by
        # diffing the entities against a database that already had every
        # other table"). This fresh container has none of them. The
        # migration's up() only actually references "Product" (its
        # ProductAttributeValue.productId foreign key). The identity
        # migration also reads Product.radNumber and Product.createdAt.
        # A minimal, schema-accurate stand-in for that one dependency is enough to
        # exercise the real migration for real, without reimplementing this
        # repo's full entity set here. The second migration (gateway
        # columns) likewise only needs a bare "PaymentIntent" table to
        # ALTER — same reasoning, same minimal stand-in. The fourth
        # migration (AddUserPhone) ALTERs "User" (adds "phone", drops the
        # NOT NULL on "email") — same reasoning again: a bare "User" table
        # with a NOT NULL "email" column is enough to exercise that ALTER
        # for real, including the "was NOT NULL, now isn't" part. This
        # PR's migration (AddNoticeMessageId) ALTERs "Notice" — same
        # reasoning, a bare "Notice" table with just a primary key is
        # enough to exercise that ALTER ADD COLUMN for real.
        subprocess.run(
            [DOCKER, "exec", cls.container, "psql",
             "postgresql://postgres:postgres@127.0.0.1:5432/rad_migrate_it", "-c",
             'CREATE TABLE IF NOT EXISTS "Product" ('
             '  id text PRIMARY KEY,'
             '  "radNumber" integer,'
             '  "createdAt" timestamptz,'
             # AddCategories seeds from distinct Product.category values.
             # Nullable and empty here: the seed inserts known parents only
             # and does not write product rows.
             '  category text'
             ');'
             'CREATE TABLE IF NOT EXISTS "PaymentIntent" (id text PRIMARY KEY);'
             'CREATE TABLE IF NOT EXISTS "User" ('
             '  id text PRIMARY KEY,'
             '  name text NOT NULL,'
             '  email text NOT NULL UNIQUE,'
             '  role text NOT NULL DEFAULT \'customer\', '
             # These staff identity columns predate the migration manifest
             # and already exist on the production User table.
             '  "adminRole" text,'
             '  status text NOT NULL DEFAULT \'active\','
             '  "passwordHash" text NOT NULL'
             ');'
             """INSERT INTO "User" (id, name, email, "passwordHash") VALUES
                ('u1', 'سارا', 'sara@example.com', 'hash-1'),
                ('u2', 'نسترن', 'nastaran@example.com', 'hash-2');"""
             'CREATE TABLE IF NOT EXISTS "Order" ('
             '  id text PRIMARY KEY,'
             '  name text NOT NULL,'
             '  city text NOT NULL,'
             '  phone text NOT NULL,'
             '  address text NOT NULL'
             ');'
             """INSERT INTO "Order" (id, name, city, phone, address) VALUES
                ('o1', 'سارا', 'تهران، تهران', '09121234567', 'خیابان ولیعصر، پلاک ۱۲');"""
             'CREATE TABLE IF NOT EXISTS "Notice" (id text PRIMARY KEY);'
             'CREATE TABLE IF NOT EXISTS "Commission" ('
             '  id text PRIMARY KEY, payload jsonb NOT NULL'
             ');'
             "INSERT INTO \"Commission\" (id, payload) VALUES "
             "('c1', '{\"stage\":\"complete\",\"payments\":[{\"amount\":10}]}');"],
            check=True, capture_output=True, text=True, timeout=15)

    @classmethod
    def _published_port(cls):
        out = subprocess.run([DOCKER, "port", cls.container, "5432/tcp"],
                             check=True, capture_output=True, text=True, timeout=15).stdout.strip()
        return out.rsplit(":", 1)[-1]

    @classmethod
    def _wait_ready(cls, attempts=40):
        # The official postgres image's entrypoint starts the server once
        # briefly during first-time initdb, shuts it down, then starts it
        # again for real — `pg_isready` can report ready during that first,
        # temporary startup. Only trust an actual successful SQL round trip
        # (via TCP, the same path every real command in this test uses),
        # polled repeatedly, not a single `pg_isready` pass.
        last_error = None
        for _ in range(attempts):
            result = subprocess.run(
                [DOCKER, "exec", cls.container, "psql",
                 "postgresql://postgres:postgres@127.0.0.1:5432/postgres", "-tAc", "SELECT 1;"],
                capture_output=True, text=True, timeout=10)
            if result.returncode == 0 and result.stdout.strip() == "1":
                return
            last_error = result.stderr.strip()
            time.sleep(0.5)
        raise RuntimeError(f"Postgres test container did not become ready in time: {last_error}")

    @classmethod
    def tearDownClass(cls):
        subprocess.run([DOCKER, "rm", "-f", cls.container], capture_output=True)
        subprocess.run([DOCKER, "rm", "-f", cls.verify_container], capture_output=True)
        subprocess.run([DOCKER, "network", "rm", cls.network], capture_output=True)
        cls.tmp.cleanup()

    def setUp(self):
        patch.object(broker, "BASE", Path(self.tmp.name)).start()
        patch.object(broker, "BACKUP_DIR", self.backup_dir).start()
        # protected() requires root ownership (the real production
        # invariant) — this test runs as the invoking developer/CI user, not
        # root, same as every other test in this suite that exercises a
        # function calling protected().
        patch.object(broker, "protected", lambda _path: None).start()
        # backup_database() now requires a verified offsite copy via the
        # separate OFFSITE_BACKUP_UPLOAD helper (see rad_backup_offsite.py /
        # docs/automated-migrations.md). That helper's own rclone/S3 upload
        # and verification logic is already exercised in isolation by
        # test_rad_release.py's OffsiteBackupUploadTests - this real-Postgres
        # lifecycle test has nothing to do with offsite storage, so it
        # stands in a trivial, always-succeeding helper here rather than
        # requiring a production-installed executable or real S3 access.
        self.offsite_helper = Path(self.tmp.name) / "fake-offsite-upload.py"
        self.offsite_helper.write_text("#!/usr/bin/env python3\nprint('fake offsite upload ok')\n")
        self.offsite_helper.chmod(0o700)
        patch.object(broker, "OFFSITE_BACKUP_UPLOAD", self.offsite_helper).start()
        self.env_file = Path(self.tmp.name) / "api.env"
        self.env_file.write_text("NODE_ENV=production\nTYPEORM_SYNCHRONIZE=false\n")
        patch.object(broker, "ENV_FILE", self.env_file).start()
        # The widened PATH is for the real local npm/node this test invokes
        # directly; it is never used for the PG_DUMP/PG_RESTORE/PSQL calls
        # below, which this test redirects into the container regardless of
        # host PATH.
        patch.object(broker, "SAFE_ENV", {**broker.SAFE_ENV, "PATH": os.environ.get("PATH", broker.SAFE_ENV["PATH"])}).start()
        real_run = broker.run
        container = self.container
        # The published host port (self.database_url) is only reachable from
        # the HOST — `npm run migration:show`/`migration:run` use it as-is.
        # A command run with `docker exec` is already INSIDE the container,
        # where Postgres listens on its own internal 5432 regardless of
        # which host port it's published as — so any PG client call this
        # test redirects into the container also needs its DATABASE_URL
        # argument rewritten to that internal address.
        internal_url = "postgresql://postgres:postgres@127.0.0.1:5432/rad_migrate_it"
        published_url = self.database_url
        mapping = {broker.PG_DUMP: "pg_dump", broker.PG_RESTORE: "pg_restore", broker.PSQL: "psql"}
        def dockerized_run(*args, **kwargs):
            args = list(args)
            if args and args[0] in mapping:
                binary = mapping[args[0]]
                rewritten = [a.replace(published_url, internal_url) if isinstance(a, str) else a for a in args[1:]]
                # Run as the HOST's own uid:gid, not the container's default
                # (postgres-alpine's "postgres" user) — on native Linux (real
                # CI, unlike Docker Desktop's bind-mount uid translation) a
                # file this writes to the bind-mounted backup_dir would
                # otherwise be owned by a uid the test process can't chmod.
                args = [DOCKER, "exec", "-u", f"{os.getuid()}:{os.getgid()}", container, binary, *rewritten]
                # The `docker` CLI itself (not the thing it execs INTO the
                # container) needs the real host environment to find the
                # Docker Desktop socket/context — SAFE_ENV's production
                # HOME=/root has no Docker config under it on this machine.
                # DATABASE_URL/etc. are irrelevant here regardless, since
                # the connection string is already in argv.
                kwargs = {**kwargs, "env": dict(os.environ)}
            return real_run(*args, **kwargs)
        patch.object(broker, "run", dockerized_run).start()
        self.addCleanup(patch.stopall)

    def manifest_for(self, *paths):
        return {"migrations": [{"name": path.name, "sha256": file_sha256(path)} for path in paths]}

    def table_names(self):
        result = broker.run(broker.PSQL, self.database_url, "-tAc",
                            "SELECT tablename FROM pg_tables WHERE schemaname='public';")
        return {line.strip() for line in result.stdout.splitlines() if line.strip()}

    def payment_intent_columns(self):
        result = broker.run(broker.PSQL, self.database_url, "-tAc",
                            "SELECT column_name FROM information_schema.columns "
                            "WHERE table_name = 'PaymentIntent';")
        return {line.strip() for line in result.stdout.splitlines() if line.strip()}

    def signed_manifest(self):
        """Hash the migrations inside the staged artifact, matching make-manifest.py."""
        migrations_dir = self.api_dir / "src" / "database" / "migrations"
        files = sorted(p for p in migrations_dir.glob("*.ts") if not p.name.endswith(".spec.ts"))
        names = [path.name for path in files]
        self.assertIn(PHONE_MIGRATION, names)
        self.assertIn(ADDRESS_BOOK_MIGRATION, names)
        self.assertIn(VERIFIED_PHONE_MIGRATION, names)
        self.assertIn(GOOGLE_AUTH_MIGRATION, names)
        self.assertIn(ORDER_MESSAGE_MIGRATION, names)
        self.assertIn(RAD_IDENTITY_MIGRATION, names)
        self.assertIn(ORDER_SHIPPING_MIGRATION, names)
        self.assertIn(ORDER_GIFT_DELIVERY_MIGRATION, names)
        self.assertIn(ADD_NOTICE_MESSAGE_ID_MIGRATION, names)
        self.assertIn(CATEGORIES_MIGRATION, names)
        self.assertIn(COMMISSION_LIFECYCLE_MIGRATION, names)
        self.assertIn(ARTIST_ASSIGNMENT_MIGRATION, names)
        self.assertIn(COMMISSION_ATTACHMENTS_MIGRATION, names)
        self.assertIn(COMMISSION_FINANCIAL_LEDGER_MIGRATION, names)
        self.assertIn(COMMISSION_PRODUCTION_MIGRATION, names)
        self.assertIn(COMMISSION_NOTIFICATION_MIGRATION, names)
        self.assertIn(ADMIN_LOGIN_PHONE_MIGRATION, names)
        self.assertEqual(
            names[-11:],
            [
                ORDER_GIFT_DELIVERY_MIGRATION,
                BACKFILL_CONTACT_PHONE_MIGRATION,
                ADD_NOTICE_MESSAGE_ID_MIGRATION,
                CATEGORIES_MIGRATION,
                COMMISSION_LIFECYCLE_MIGRATION,
                ARTIST_ASSIGNMENT_MIGRATION,
                COMMISSION_ATTACHMENTS_MIGRATION,
                COMMISSION_FINANCIAL_LEDGER_MIGRATION,
                COMMISSION_PRODUCTION_MIGRATION,
                COMMISSION_NOTIFICATION_MIGRATION,
                ADMIN_LOGIN_PHONE_MIGRATION,
            ],
        )
        return self.manifest_for(*files)

    def user_rows(self):
        result = broker.run(
            broker.PSQL, self.database_url, "-tAc",
            'SELECT id || \'|\' || name || \'|\' || email || \'|\' || "passwordHash" '
            'FROM "User" ORDER BY id;')
        return [line.strip() for line in result.stdout.splitlines() if line.strip()]

    def order_rows(self):
        result = broker.run(
            broker.PSQL, self.database_url, "-tAc",
            "SELECT id || '|' || name || '|' || city || '|' || phone || '|' || address "
            'FROM "Order" ORDER BY id;')
        return [line.strip() for line in result.stdout.splitlines() if line.strip()]

    def commission_rows(self):
        result = broker.run(
            broker.PSQL, self.database_url, "-tAc",
            'SELECT id || \'|\' || payload::text FROM "Commission" ORDER BY id;')
        return [line.strip() for line in result.stdout.splitlines() if line.strip()]

    def commission_lifecycle(self):
        present = broker.run(
            broker.PSQL, self.database_url, "-tAc",
            "SELECT count(*) FROM information_schema.columns "
            "WHERE table_name = 'Commission' AND column_name = 'lifecycle';",
        ).stdout.strip()
        if present == "0":
            return ""
        return broker.run(
            broker.PSQL, self.database_url, "-tAc",
            'SELECT "lifecycle"::text FROM "Commission" WHERE id = \'c1\';',
        ).stdout.strip()

    def product_subcategory_nullable(self):
        return broker.run(
            broker.PSQL, self.database_url, "-tAc",
            "SELECT is_nullable FROM information_schema.columns "
            "WHERE table_name = 'Product' AND column_name = 'subcategoryId';",
        ).stdout.strip()

    def order_shipping_columns(self):
        result = broker.run(
            broker.PSQL, self.database_url, "-tAc",
            "SELECT column_name FROM information_schema.columns "
            "WHERE table_name = 'Order' AND column_name IN "
            "('shippingMethod', 'shippingFee') ORDER BY column_name;")
        return [line.strip() for line in result.stdout.splitlines() if line.strip()]

    def order_message_facts(self):
        nullable = broker.run(
            broker.PSQL, self.database_url, "-tAc",
            "SELECT is_nullable FROM information_schema.columns "
            "WHERE table_name = 'Order' AND column_name = 'message';"
        ).stdout.strip()
        return nullable

    def notice_message_id_facts(self):
        nullable = broker.run(
            broker.PSQL, self.database_url, "-tAc",
            "SELECT is_nullable FROM information_schema.columns "
            "WHERE table_name = 'Notice' AND column_name = 'messageId';"
        ).stdout.strip()
        return nullable

    def phone_facts(self):
        result = broker.run(
            broker.PSQL, self.database_url, "-tAc",
            "SELECT is_nullable FROM information_schema.columns "
            "WHERE table_name = 'User' AND column_name = 'phone';")
        nullable = result.stdout.strip()
        index = broker.run(
            broker.PSQL, self.database_url, "-tAc",
            "SELECT indexdef FROM pg_indexes "
            "WHERE schemaname = 'public' AND indexname = 'UQ_User_phone';")
        return nullable, index.stdout.strip()

    def verified_phone_facts(self):
        result = broker.run(
            broker.PSQL, self.database_url, "-tAc",
            "SELECT is_nullable FROM information_schema.columns "
            "WHERE table_name = 'User' AND column_name = 'verifiedPhone';")
        nullable = result.stdout.strip()
        constraint = broker.run(
            broker.PSQL, self.database_url, "-tAc",
            "SELECT conname FROM pg_constraint "
            "WHERE conrelid = '\"User\"'::regclass AND contype = 'u' "
            "AND conname LIKE '%verifiedPhone%' OR pg_get_constraintdef(oid) LIKE '%verifiedPhone%';")
        return nullable, constraint.stdout.strip()

    def google_auth_facts(self):
        password_hash_nullable = broker.run(
            broker.PSQL, self.database_url, "-tAc",
            "SELECT is_nullable FROM information_schema.columns "
            "WHERE table_name = 'User' AND column_name = 'passwordHash';"
        ).stdout.strip()
        google_id_column = broker.run(
            broker.PSQL, self.database_url, "-tAc",
            "SELECT is_nullable FROM information_schema.columns "
            "WHERE table_name = 'User' AND column_name = 'googleId';"
        ).stdout.strip()
        google_id_constraint = broker.run(
            broker.PSQL, self.database_url, "-tAc",
            "SELECT conname FROM pg_constraint "
            "WHERE conrelid = '\"User\"'::regclass AND contype = 'u' "
            "AND pg_get_constraintdef(oid) LIKE '%googleId%';"
        ).stdout.strip()
        return password_hash_nullable, google_id_column, google_id_constraint

    def email_nullable(self):
        result = broker.run(
            broker.PSQL, self.database_url, "-tAc",
            "SELECT is_nullable FROM information_schema.columns "
            "WHERE table_name = 'User' AND column_name = 'email';")
        return result.stdout.strip()

    def previous_api_user_read(self):
        """The previous API release's User entity has no phone column."""
        result = broker.run(
            broker.PSQL, self.database_url, "-tAc",
            'SELECT id, name, email, "passwordHash" FROM "User" ORDER BY id;')
        return result.stdout.strip()

    def test_full_migration_lifecycle_against_real_postgres(self):
        manifest = self.signed_manifest()
        before = self.user_rows()
        orders_before = self.order_rows()
        commissions_before = self.commission_rows()
        self.assertEqual(orders_before, [
            "o1|سارا|تهران، تهران|09121234567|خیابان ولیعصر، پلاک ۱۲",
        ])
        self.assertEqual(before, [
            "u1|سارا|sara@example.com|hash-1",
            "u2|نسترن|nastaran@example.com|hash-2",
        ])

        # 1. Initial state: nothing applied yet, correctly detected as pending.
        shown = broker.migration_show(NPM, self.api_dir, self.database_url, "127.0.0.1")
        pending = broker.reconcile_migrations(manifest, shown)
        self.assertEqual(
            {m["name"] for m in pending},
            {entry["name"] for entry in manifest["migrations"]},
        )
        self.assertEqual(
            self.table_names()
            & {"ProductAttribute", "ProductAttributeValue", "CustomerAddress"},
            set(),
        )
        self.assertEqual(self.payment_intent_columns() & {"gatewayAuthority", "gatewayRefId", "verifiedAt"}, set())
        self.assertEqual(self.phone_facts()[0], "")
        self.assertEqual(self.verified_phone_facts()[0], "")
        self.assertEqual(self.email_nullable(), "NO")

        # The exact read-only lifecycle reconciliation CLI is exercised
        # against this isolated, populated database before any migration.
        # Its report must classify existing simulated payment data without
        # changing a single commission payload.
        dry_run = broker.run(
            NODE, "--import", "tsx", str(API_DIR / "scripts" / "commission-lifecycle-dry-run.ts"),
            env={**broker.SAFE_ENV, "PATH": os.environ.get("PATH", ""),
                 "DATABASE_URL": self.database_url,
                 "RAD_ALLOW_REMOTE_DB_WRITE": "127.0.0.1",
                 "TSX_TSCONFIG_PATH": str(API_DIR / "tsconfig.json")},
            cwd=API_DIR, timeout=1800)
        report = json.loads(dry_run.stdout)
        self.assertEqual(report["mode"], "dry-run")
        self.assertEqual(report["total"], 1)
        self.assertEqual(report["blockedCount"], 1)
        self.assertEqual(self.commission_rows(), commissions_before)

        # 2. A real backup, with a real, non-empty, structurally-valid dump.
        dump = broker.backup_database(self.database_url, "it")
        self.assertTrue(dump.exists())
        self.assertGreater(dump.stat().st_size, 0)

        # 3. A real `npm run migration:run` against the staged artifact.
        try:
            broker.run_pending_migrations(NPM, self.api_dir, self.database_url, "127.0.0.1")
        except subprocess.CalledProcessError as error:
            # Keep CI useful when the CLI captures database errors inside the
            # migration subprocess. Never echo connection credentials into
            # the Actions log.
            diagnostic = "\n".join(
                part.strip()
                for part in (error.stdout or "", error.stderr or "")
                if part.strip()
            ).replace(self.database_url, "<isolated database URL redacted>")
            self.fail(f"migration:run failed in isolated PostgreSQL rehearsal:\n{diagnostic[-6000:]}")

        tables = self.table_names()
        for table in ("ProductAttribute", "ProductAttributeOption",
                      "ProductAttributeCategory", "ProductAttributeValue",
                      "CustomerAddress"):
            self.assertIn(table, tables)
        for column in ("gatewayAuthority", "gatewayRefId", "verifiedAt"):
            self.assertIn(column, self.payment_intent_columns())
        self.assertEqual(self.user_rows(), before)
        self.assertEqual(self.order_rows(), orders_before)
        self.assertIn('"blocked": true', self.commission_lifecycle())
        self.assertIn('"assignedArtistId": null', self.commission_lifecycle())
        self.assertEqual(self.commission_rows(), commissions_before)
        # During the migration-to-release window the previous API may still
        # serve reads, but its payload writes to migrated rows must fail
        # closed. A new row created by that process is classified by the
        # database trigger and its simulated `paid` value is not promoted.
        with self.assertRaises(subprocess.CalledProcessError):
            broker.run(
                broker.PSQL, self.database_url, "-c",
                "UPDATE \"Commission\" SET payload = jsonb_set(payload, '{stage}', '\"making\"') WHERE id = 'c1';",
            )
        self.assertEqual(self.commission_rows(), commissions_before)
        broker.run(
            broker.PSQL, self.database_url, "-c",
            "INSERT INTO \"Commission\" (id, payload) VALUES ('cutover-new', '{\"stage\":\"design_submitted\",\"payments\":[{\"status\":\"paid\"}]}');",
        )
        with self.assertRaises(subprocess.CalledProcessError):
            broker.run(
                broker.PSQL, self.database_url, "-c",
                "UPDATE \"Commission\" SET payload = jsonb_set(payload, '{stage}', '\"making\"') WHERE id = 'cutover-new';",
            )
        cutover_row = broker.run(
            broker.PSQL, self.database_url, "-tAc",
            "SELECT (lifecycle->>'blocked') || '|' || (lifecycle->>'depositStatus') || '|' || (payload->>'stage') || '|' || (payload->'payments'->0->>'status') FROM \"Commission\" WHERE id = 'cutover-new';",
        ).stdout.strip()
        self.assertEqual(cutover_row, "true|pending|design_submitted|paid")
        # The lifecycle-aware API marks a transaction locally, then writes
        # payload and normalized state together. Restoring both leaves the
        # compatibility fixture unchanged for the later rollback assertions.
        broker.run(
            broker.PSQL, self.database_url, "-c",
            "BEGIN; SET LOCAL rad.commission_lifecycle_writer = 'v2'; "
            "UPDATE \"Commission\" SET payload = jsonb_set(payload, '{stage}', '\"making\"'), lifecycle = jsonb_set(lifecycle, '{phase}', '\"making\"') WHERE id = 'c1'; "
            "UPDATE \"Commission\" SET payload = jsonb_set(payload, '{stage}', '\"complete\"'), lifecycle = jsonb_set(lifecycle, '{phase}', '\"fulfillment\"') WHERE id = 'c1'; COMMIT;",
        )
        broker.run(
            broker.PSQL, self.database_url, "-c",
            "DELETE FROM \"Commission\" WHERE id = 'cutover-new';",
        )
        self.assertEqual(self.commission_rows(), commissions_before)
        nullable, indexdef = self.phone_facts()
        self.assertEqual(nullable, "YES")
        self.assertIn("UNIQUE", indexdef)
        self.assertIn("(phone)", indexdef)
        phones = broker.run(
            broker.PSQL, self.database_url, "-tAc",
            'SELECT count(*) FROM "User" WHERE phone IS NULL;')
        self.assertEqual(phones.stdout.strip(), "2")
        broker.run(
            broker.PSQL, self.database_url, "-c",
            """UPDATE "User" SET phone = '09121234567' WHERE id = 'u1';""")
        with self.assertRaises(subprocess.CalledProcessError):
            broker.run(
                broker.PSQL, self.database_url, "-c",
                """UPDATE "User" SET phone = '09121234567' WHERE id = 'u2';""")
        broker.run(
            broker.PSQL, self.database_url, "-c",
            """UPDATE "User" SET phone = NULL WHERE id = 'u1';""")
        self.assertEqual(self.user_rows(), before)
        self.assertIn("u1|سارا|sara@example.com|hash-1", self.previous_api_user_read())

        # verifiedPhone (this PR's migration): nullable, unique, and
        # distinct from the contact `phone` column above — never merged,
        # never copied from one into the other.
        verified_nullable, verified_constraint = self.verified_phone_facts()
        self.assertEqual(verified_nullable, "YES")
        self.assertTrue(verified_constraint, "verifiedPhone must have a unique constraint")
        self.assertEqual(self.email_nullable(), "YES")
        verified_phones = broker.run(
            broker.PSQL, self.database_url, "-tAc",
            'SELECT count(*) FROM "User" WHERE "verifiedPhone" IS NULL;')
        self.assertEqual(verified_phones.stdout.strip(), "2")
        broker.run(
            broker.PSQL, self.database_url, "-c",
            """UPDATE "User" SET "verifiedPhone" = '09121234567' WHERE id = 'u1';""")
        with self.assertRaises(subprocess.CalledProcessError):
            broker.run(
                broker.PSQL, self.database_url, "-c",
                """UPDATE "User" SET "verifiedPhone" = '09121234567' WHERE id = 'u2';""")
        broker.run(
            broker.PSQL, self.database_url, "-c",
            """UPDATE "User" SET "verifiedPhone" = NULL WHERE id = 'u1';""")
        self.assertEqual(self.user_rows(), before)

        # googleId (this PR's migration): nullable, unique, and additive —
        # the pre-existing NOT NULL on passwordHash is loosened, but no
        # existing row's passwordHash value changes, so every
        # email/password account keeps signing in exactly as before.
        password_hash_nullable, google_id_nullable, google_id_constraint = (
            self.google_auth_facts())
        self.assertEqual(password_hash_nullable, "YES")
        self.assertEqual(google_id_nullable, "YES")
        self.assertTrue(google_id_constraint, "googleId must have a unique constraint")
        self.assertEqual(self.user_rows(), before)
        broker.run(
            broker.PSQL, self.database_url, "-c",
            """UPDATE "User" SET "googleId" = 'g-1' WHERE id = 'u1';""")
        with self.assertRaises(subprocess.CalledProcessError):
            broker.run(
                broker.PSQL, self.database_url, "-c",
                """UPDATE "User" SET "googleId" = 'g-1' WHERE id = 'u2';""")
        broker.run(
            broker.PSQL, self.database_url, "-c",
            """UPDATE "User" SET "googleId" = NULL WHERE id = 'u1';""")
        self.assertEqual(self.user_rows(), before)

        # Order.message (this PR's migration): nullable text, additive,
        # no constraint to exercise. `order_rows()` never selects it, so
        # every earlier/later `order_rows()` assertion in this test stays
        # valid regardless of what this column holds.
        self.assertEqual(self.order_message_facts(), "YES")
        self.assertEqual(self.order_rows(), orders_before)
        broker.run(
            broker.PSQL, self.database_url, "-c",
            """UPDATE "Order" SET message = 'لطفاً با دقت بسته‌بندی شود.' WHERE id = 'o1';""")
        message = broker.run(
            broker.PSQL, self.database_url, "-tAc",
            "SELECT message FROM \"Order\" WHERE id = 'o1';")
        self.assertEqual(message.stdout.strip(), "لطفاً با دقت بسته‌بندی شود.")
        broker.run(
            broker.PSQL, self.database_url, "-c",
            """UPDATE "Order" SET message = NULL WHERE id = 'o1';""")
        self.assertEqual(self.order_rows(), orders_before)

        # RadIdentity (this PR's migration): new tables only. Existing
        # product rows are unchanged, and a product with no number gets
        # no identity row.
        self.assertEqual(
            self.table_names()
            & {"RadIdentity", "RadIdentityBatch", "RadIdentityEvent"},
            {"RadIdentity", "RadIdentityBatch", "RadIdentityEvent"},
        )
        identity_rows = broker.run(
            broker.PSQL, self.database_url, "-tAc",
            'SELECT count(*) FROM "RadIdentity";')
        self.assertEqual(identity_rows.stdout.strip(), "0")
        self.assertEqual(
            self.order_shipping_columns(),
            ["shippingFee", "shippingMethod"],
        )

        # Notice.messageId (this PR's migration): nullable text, additive,
        # no constraint to exercise. Existing `Notice` rows (none seeded
        # here) would read it as NULL; nothing in this test selects it
        # otherwise, so no other assertion above is affected.
        self.assertEqual(self.notice_message_id_facts(), "YES")

        # 4. migration:show now reports every signed migration applied.
        shown_after = broker.migration_show(NPM, self.api_dir, self.database_url, "127.0.0.1")
        self.assertEqual(broker.reconcile_migrations(manifest, shown_after), [])
        self.assertEqual(
            self.table_names()
            & {
                "CommissionProductionTemplate",
                "CommissionProductionState",
                "CommissionProductionEvent",
                "CommissionAmendment",
                "CommissionCase",
                "CommissionPaymentAttempt",
                "CommissionFinancialEvent",
                "CommissionRefund",
            },
            {
                "CommissionProductionTemplate",
                "CommissionProductionState",
                "CommissionProductionEvent",
                "CommissionAmendment",
                "CommissionCase",
                "CommissionPaymentAttempt",
                "CommissionFinancialEvent",
                "CommissionRefund",
            },
        )
        self.assertEqual(
            broker.run(
                broker.PSQL, self.database_url, "-tAc",
                'SELECT count(*) FROM "CommissionProductionTemplate";',
            ).stdout.strip(),
            "2",
        )
        self.assertEqual(
            broker.run(
                broker.PSQL, self.database_url, "-tAc",
                'SELECT count(*) FROM "CommissionProductionState";',
            ).stdout.strip(),
            "0",
        )
        self.assertEqual(self.commission_rows(), commissions_before)

        # Revert the independent admin phone schema first; the existing
        # storefront contacts and order history must stay byte-for-byte unchanged.
        def admin_phone_columns():
            return broker.run(
                broker.PSQL, self.database_url, "-tAc",
                "SELECT column_name FROM information_schema.columns "
                "WHERE table_name = 'User' AND column_name IN "
                "('adminPhone', 'adminPhoneVersion') ORDER BY column_name;",
            ).stdout.splitlines()
        self.assertEqual(admin_phone_columns(), ["adminPhone", "adminPhoneVersion"])
        broker.run(
            NPM, "run", "migration:revert",
            env={**broker.SAFE_ENV, "PATH": os.environ.get("PATH", ""),
                 "DATABASE_URL": self.database_url, "RAD_ALLOW_REMOTE_DB_WRITE": "127.0.0.1"},
            cwd=self.api_dir, timeout=1800)
        self.assertEqual(admin_phone_columns(), [])
        self.assertEqual(self.user_rows(), before)
        self.assertEqual(self.order_rows(), orders_before)
        shown_after_admin_phone_revert = broker.migration_show(NPM, self.api_dir, self.database_url, "127.0.0.1")
        self.assertEqual(
            [entry["name"] for entry in broker.reconcile_migrations(manifest, shown_after_admin_phone_revert)],
            [ADMIN_LOGIN_PHONE_MIGRATION],
        )

        # Revert the notification outbox next. This isolated database has no notification rows, so
        # the empty table can roll back. Production tables stay.
        broker.run(
            NPM, "run", "migration:revert",
            env={**broker.SAFE_ENV, "PATH": os.environ.get("PATH", ""),
                 "DATABASE_URL": self.database_url, "RAD_ALLOW_REMOTE_DB_WRITE": "127.0.0.1"},
            cwd=self.api_dir, timeout=1800)
        self.assertNotIn("CommissionNotification", self.table_names())
        self.assertIn("CommissionProductionState", self.table_names())
        shown_after_notification_revert = broker.migration_show(NPM, self.api_dir, self.database_url, "127.0.0.1")
        self.assertEqual(
            [entry["name"] for entry in broker.reconcile_migrations(manifest, shown_after_notification_revert)],
            [COMMISSION_NOTIFICATION_MIGRATION, ADMIN_LOGIN_PHONE_MIGRATION],
        )

        # Revert production next. It is additive and refuses to drop recorded
        # production history. This isolated database has templates only, so
        # the empty history can roll back. Financial rows stay.
        broker.run(
            NPM, "run", "migration:revert",
            env={**broker.SAFE_ENV, "PATH": os.environ.get("PATH", ""),
                 "DATABASE_URL": self.database_url, "RAD_ALLOW_REMOTE_DB_WRITE": "127.0.0.1"},
            cwd=self.api_dir, timeout=1800)
        self.assertNotIn("CommissionProductionState", self.table_names())
        self.assertNotIn("CommissionProductionEvent", self.table_names())
        self.assertNotIn("CommissionAmendment", self.table_names())
        self.assertNotIn("CommissionCase", self.table_names())
        self.assertNotIn("CommissionProductionTemplate", self.table_names())
        self.assertIn("CommissionPaymentAttempt", self.table_names())
        self.assertIn("CommissionFinancialEvent", self.table_names())
        self.assertIn("CommissionRefund", self.table_names())
        self.assertEqual(self.commission_rows(), commissions_before)
        shown_after_production_revert = broker.migration_show(NPM, self.api_dir, self.database_url, "127.0.0.1")
        self.assertEqual(
            [entry["name"] for entry in broker.reconcile_migrations(manifest, shown_after_production_revert)],
            [COMMISSION_PRODUCTION_MIGRATION, COMMISSION_NOTIFICATION_MIGRATION, ADMIN_LOGIN_PHONE_MIGRATION],
        )

        # Revert the financial ledger next. It is additive and refuses to drop
        # recorded payment history; this isolated database has none.
        broker.run(
            NPM, "run", "migration:revert",
            env={**broker.SAFE_ENV, "PATH": os.environ.get("PATH", ""),
                 "DATABASE_URL": self.database_url, "RAD_ALLOW_REMOTE_DB_WRITE": "127.0.0.1"},
            cwd=self.api_dir, timeout=1800)
        self.assertNotIn("CommissionPaymentAttempt", self.table_names())
        self.assertNotIn("CommissionFinancialEvent", self.table_names())
        self.assertNotIn("CommissionRefund", self.table_names())
        shown_after_ledger_revert = broker.migration_show(NPM, self.api_dir, self.database_url, "127.0.0.1")
        self.assertEqual(
            [entry["name"] for entry in broker.reconcile_migrations(manifest, shown_after_ledger_revert)],
            [COMMISSION_FINANCIAL_LEDGER_MIGRATION, COMMISSION_PRODUCTION_MIGRATION, COMMISSION_NOTIFICATION_MIGRATION, ADMIN_LOGIN_PHONE_MIGRATION],
        )

        # Revert private commission attachment metadata next. This is additive;
        # no existing commission JSON or object data is rewritten.
        broker.run(
            NPM, "run", "migration:revert",
            env={**broker.SAFE_ENV, "PATH": os.environ.get("PATH", ""),
                 "DATABASE_URL": self.database_url, "RAD_ALLOW_REMOTE_DB_WRITE": "127.0.0.1"},
            cwd=self.api_dir, timeout=1800)
        self.assertNotIn("CommissionAttachment", self.table_names())
        shown_after_attachment_revert = broker.migration_show(NPM, self.api_dir, self.database_url, "127.0.0.1")
        self.assertEqual(
            [entry["name"] for entry in broker.reconcile_migrations(manifest, shown_after_attachment_revert)],
            [COMMISSION_ATTACHMENTS_MIGRATION, COMMISSION_FINANCIAL_LEDGER_MIGRATION, COMMISSION_PRODUCTION_MIGRATION, COMMISSION_NOTIFICATION_MIGRATION, ADMIN_LOGIN_PHONE_MIGRATION],
        )

        # Revert the Phase 2 artist allocation schema next. The isolated
        # fixture has no configured profiles or assignment history.
        broker.run(
            NPM, "run", "migration:revert",
            env={**broker.SAFE_ENV, "PATH": os.environ.get("PATH", ""),
                 "DATABASE_URL": self.database_url, "RAD_ALLOW_REMOTE_DB_WRITE": "127.0.0.1"},
            cwd=self.api_dir, timeout=1800)
        self.assertNotIn("ArtistProfile", self.table_names())
        shown_after_artist_revert = broker.migration_show(NPM, self.api_dir, self.database_url, "127.0.0.1")
        self.assertEqual(
            [entry["name"] for entry in broker.reconcile_migrations(manifest, shown_after_artist_revert)],
            [ARTIST_ASSIGNMENT_MIGRATION, COMMISSION_ATTACHMENTS_MIGRATION, COMMISSION_FINANCIAL_LEDGER_MIGRATION, COMMISSION_PRODUCTION_MIGRATION, COMMISSION_NOTIFICATION_MIGRATION, ADMIN_LOGIN_PHONE_MIGRATION],
        )

        # 4a. Reverting the commission lifecycle migration drops only the
        #     new normalized state and receipts. The legacy payload remains
        #     byte-for-byte stable as JSONB and can be classified again.
        lifecycle_before_revert = self.commission_rows()
        broker.run(
            broker.PSQL, self.database_url, "-c",
            "INSERT INTO \"CommissionCommandReceipt\" (\"commissionId\", \"operationId\", \"actorKey\", \"requestHash\", command, result) "
            "VALUES ('c1', 'e454045b-056f-4d58-a4c5-62714e4be2cb', 'user:manager', 'hash', '{\"type\":\"assign\"}', '{}');",
        )
        with self.assertRaises(subprocess.CalledProcessError):
            broker.run(
                NPM, "run", "migration:revert",
                env={**broker.SAFE_ENV, "PATH": os.environ.get("PATH", ""),
                     "DATABASE_URL": self.database_url, "RAD_ALLOW_REMOTE_DB_WRITE": "127.0.0.1"},
                cwd=self.api_dir, timeout=1800)
        self.assertIn('"blocked": true', self.commission_lifecycle())
        self.assertEqual(
            broker.run(
                broker.PSQL, self.database_url, "-tAc",
                'SELECT count(*) FROM "CommissionCommandReceipt";',
            ).stdout.strip(),
            "1",
        )
        broker.run(
            broker.PSQL, self.database_url, "-c",
            'DELETE FROM "CommissionCommandReceipt" WHERE "commissionId" = \'c1\';',
        )
        broker.run(
            broker.PSQL, self.database_url, "-c",
            "INSERT INTO \"CommissionPaymentEvidence\" (\"commissionId\", \"operationId\", \"submittedBy\", \"requestHash\", kind, \"amountToman\", \"quoteRevision\", \"receiptImage\", \"receiptHash\") "
            "VALUES ('c1', '6fe12510-bfa2-4c88-bf83-342acd9c2c7d', 'user:customer', 'hash', 'deposit', 500, 1, 'data:image/png;base64,private', 'hash-receipt');",
        )
        with self.assertRaises(subprocess.CalledProcessError):
            broker.run(
                NPM, "run", "migration:revert",
                env={**broker.SAFE_ENV, "PATH": os.environ.get("PATH", ""),
                     "DATABASE_URL": self.database_url, "RAD_ALLOW_REMOTE_DB_WRITE": "127.0.0.1"},
                cwd=self.api_dir, timeout=1800)
        self.assertEqual(
            broker.run(
                broker.PSQL, self.database_url, "-tAc",
                'SELECT count(*) FROM "CommissionPaymentEvidence";',
            ).stdout.strip(),
            "1",
        )
        broker.run(
            broker.PSQL, self.database_url, "-c",
            'DELETE FROM "CommissionPaymentEvidence" WHERE "commissionId" = \'c1\';',
        )
        broker.run(
            NPM, "run", "migration:revert",
            env={**broker.SAFE_ENV, "PATH": os.environ.get("PATH", ""),
                 "DATABASE_URL": self.database_url, "RAD_ALLOW_REMOTE_DB_WRITE": "127.0.0.1"},
            cwd=self.api_dir, timeout=1800)
        self.assertEqual(self.commission_rows(), lifecycle_before_revert)
        self.assertEqual(self.commission_lifecycle(), "")
        self.assertNotIn("CommissionCommandReceipt", self.table_names())
        shown_after_lifecycle_revert = broker.migration_show(
            NPM, self.api_dir, self.database_url, "127.0.0.1")
        self.assertEqual(
            [entry["name"] for entry in broker.reconcile_migrations(manifest, shown_after_lifecycle_revert)],
            [COMMISSION_LIFECYCLE_MIGRATION, ARTIST_ASSIGNMENT_MIGRATION, COMMISSION_ATTACHMENTS_MIGRATION, COMMISSION_FINANCIAL_LEDGER_MIGRATION, COMMISSION_PRODUCTION_MIGRATION, COMMISSION_NOTIFICATION_MIGRATION, ADMIN_LOGIN_PHONE_MIGRATION],
        )

        # 4b. Reverting categories drops only the Category table and
        #     Product.subcategoryId. Users and orders
        #     stay. Notice.messageId and the contact-phone backfill are
        #     still applied.
        self.assertIn("Category", self.table_names())
        self.assertEqual(self.product_subcategory_nullable(), "YES")
        broker.run(
            NPM, "run", "migration:revert",
            env={**broker.SAFE_ENV, "PATH": os.environ.get("PATH", ""),
                 "DATABASE_URL": self.database_url, "RAD_ALLOW_REMOTE_DB_WRITE": "127.0.0.1"},
            cwd=self.api_dir, timeout=1800)
        self.assertNotIn("Category", self.table_names())
        self.assertEqual(self.product_subcategory_nullable(), "")
        self.assertEqual(self.user_rows(), before)
        self.assertEqual(self.order_rows(), orders_before)
        shown_after_categories_revert = broker.migration_show(
            NPM, self.api_dir, self.database_url, "127.0.0.1")
        self.assertEqual(
            [entry["name"] for entry in broker.reconcile_migrations(manifest, shown_after_categories_revert)],
            [CATEGORIES_MIGRATION, COMMISSION_LIFECYCLE_MIGRATION, ARTIST_ASSIGNMENT_MIGRATION, COMMISSION_ATTACHMENTS_MIGRATION, COMMISSION_FINANCIAL_LEDGER_MIGRATION, COMMISSION_PRODUCTION_MIGRATION, COMMISSION_NOTIFICATION_MIGRATION, ADMIN_LOGIN_PHONE_MIGRATION],
        )

        # 4c. Reverting Notice.messageId (now the newest remaining
        #     migration) just drops the column; nothing else reads or
        #     writes it in this test.
        broker.run(
            NPM, "run", "migration:revert",
            env={**broker.SAFE_ENV, "PATH": os.environ.get("PATH", ""),
                 "DATABASE_URL": self.database_url, "RAD_ALLOW_REMOTE_DB_WRITE": "127.0.0.1"},
            cwd=self.api_dir, timeout=1800)
        self.assertEqual(self.notice_message_id_facts(), "")
        self.assertEqual(self.user_rows(), before)
        self.assertEqual(self.order_rows(), orders_before)
        shown_after_notice_revert = broker.migration_show(
            NPM, self.api_dir, self.database_url, "127.0.0.1")
        self.assertEqual(
            [entry["name"] for entry in broker.reconcile_migrations(manifest, shown_after_notice_revert)],
            [ADD_NOTICE_MESSAGE_ID_MIGRATION, CATEGORIES_MIGRATION, COMMISSION_LIFECYCLE_MIGRATION, ARTIST_ASSIGNMENT_MIGRATION, COMMISSION_ATTACHMENTS_MIGRATION, COMMISSION_FINANCIAL_LEDGER_MIGRATION, COMMISSION_PRODUCTION_MIGRATION, COMMISSION_NOTIFICATION_MIGRATION, ADMIN_LOGIN_PHONE_MIGRATION],
        )

        # 4d. Reverting the contact-phone backfill changes nothing for
        #     these two seed users — neither has a `verifiedPhone`, so
        #     `down()` finds no row where `phone` equals `verifiedPhone`
        #     to clear.
        broker.run(
            NPM, "run", "migration:revert",
            env={**broker.SAFE_ENV, "PATH": os.environ.get("PATH", ""),
                 "DATABASE_URL": self.database_url, "RAD_ALLOW_REMOTE_DB_WRITE": "127.0.0.1"},
            cwd=self.api_dir, timeout=1800)
        self.assertEqual(self.user_rows(), before)
        self.assertEqual(self.order_rows(), orders_before)
        shown_after_backfill_revert = broker.migration_show(
            NPM, self.api_dir, self.database_url, "127.0.0.1")
        self.assertEqual(
            [entry["name"] for entry in broker.reconcile_migrations(manifest, shown_after_backfill_revert)],
            [BACKFILL_CONTACT_PHONE_MIGRATION, ADD_NOTICE_MESSAGE_ID_MIGRATION, CATEGORIES_MIGRATION, COMMISSION_LIFECYCLE_MIGRATION, ARTIST_ASSIGNMENT_MIGRATION, COMMISSION_ATTACHMENTS_MIGRATION, COMMISSION_FINANCIAL_LEDGER_MIGRATION, COMMISSION_PRODUCTION_MIGRATION, COMMISSION_NOTIFICATION_MIGRATION, ADMIN_LOGIN_PHONE_MIGRATION],
        )

        def gift_delivery_columns():
            return broker.run(
                broker.PSQL, self.database_url, "-tAc",
                "SELECT column_name || ':' || is_nullable "
                "FROM information_schema.columns WHERE table_name = 'Order' "
                "AND column_name IN ('recipientName', 'recipientPhone', 'giftMessage') "
                "ORDER BY column_name;",
            ).stdout.strip().splitlines()

        self.assertEqual(
            gift_delivery_columns(),
            ["giftMessage:YES", "recipientName:YES", "recipientPhone:YES"],
        )
        gift_values = broker.run(
            broker.PSQL, self.database_url, "-tAc",
            'SELECT count(*) FROM "Order" WHERE "recipientName" IS NULL '
            'AND "recipientPhone" IS NULL AND "giftMessage" IS NULL;',
        )
        self.assertEqual(gift_values.stdout.strip(), str(len(orders_before)))
        broker.run(
            NPM, "run", "migration:revert",
            env={**broker.SAFE_ENV, "PATH": os.environ.get("PATH", ""),
                 "DATABASE_URL": self.database_url, "RAD_ALLOW_REMOTE_DB_WRITE": "127.0.0.1"},
            cwd=self.api_dir, timeout=1800)
        self.assertEqual(gift_delivery_columns(), [])
        self.assertEqual(self.order_shipping_columns(), ["shippingFee", "shippingMethod"])
        self.assertEqual(self.order_rows(), orders_before)
        shown_after_gift_revert = broker.migration_show(
            NPM, self.api_dir, self.database_url, "127.0.0.1")
        self.assertEqual(
            [entry["name"] for entry in broker.reconcile_migrations(manifest, shown_after_gift_revert)],
            [ORDER_GIFT_DELIVERY_MIGRATION, BACKFILL_CONTACT_PHONE_MIGRATION, ADD_NOTICE_MESSAGE_ID_MIGRATION, CATEGORIES_MIGRATION, COMMISSION_LIFECYCLE_MIGRATION, ARTIST_ASSIGNMENT_MIGRATION, COMMISSION_ATTACHMENTS_MIGRATION, COMMISSION_FINANCIAL_LEDGER_MIGRATION, COMMISSION_PRODUCTION_MIGRATION, COMMISSION_NOTIFICATION_MIGRATION, ADMIN_LOGIN_PHONE_MIGRATION],
        )

        # 5. Reverting order shipping drops only those
        #    columns. The identity registry, Order.message, and everything
        #    older stay.
        broker.run(
            NPM, "run", "migration:revert",
            env={**broker.SAFE_ENV, "PATH": os.environ.get("PATH", ""),
                 "DATABASE_URL": self.database_url, "RAD_ALLOW_REMOTE_DB_WRITE": "127.0.0.1"},
            cwd=self.api_dir, timeout=1800)
        self.assertEqual(self.order_shipping_columns(), [])
        self.assertEqual(
            self.table_names()
            & {"RadIdentity", "RadIdentityBatch", "RadIdentityEvent"},
            {"RadIdentity", "RadIdentityBatch", "RadIdentityEvent"},
        )
        self.assertEqual(self.order_message_facts(), "YES")
        self.assertEqual(self.user_rows(), before)
        self.assertEqual(self.order_rows(), orders_before)
        shown_after_shipping_revert = broker.migration_show(
            NPM, self.api_dir, self.database_url, "127.0.0.1")
        pending_after_shipping_revert = broker.reconcile_migrations(
            manifest, shown_after_shipping_revert)
        self.assertEqual(
            [entry["name"] for entry in pending_after_shipping_revert],
            [
                ORDER_SHIPPING_MIGRATION,
                ORDER_GIFT_DELIVERY_MIGRATION,
                BACKFILL_CONTACT_PHONE_MIGRATION,
                ADD_NOTICE_MESSAGE_ID_MIGRATION,
                CATEGORIES_MIGRATION,
                COMMISSION_LIFECYCLE_MIGRATION,
                ARTIST_ASSIGNMENT_MIGRATION,
                COMMISSION_ATTACHMENTS_MIGRATION,
                COMMISSION_FINANCIAL_LEDGER_MIGRATION,
                COMMISSION_PRODUCTION_MIGRATION,
                COMMISSION_NOTIFICATION_MIGRATION,
                ADMIN_LOGIN_PHONE_MIGRATION,
            ],
        )

        # 6. Reverting again now hits RadIdentity. Order.message stays.
        broker.run(
            NPM, "run", "migration:revert",
            env={**broker.SAFE_ENV, "PATH": os.environ.get("PATH", ""),
                 "DATABASE_URL": self.database_url, "RAD_ALLOW_REMOTE_DB_WRITE": "127.0.0.1"},
            cwd=self.api_dir, timeout=1800)
        self.assertIn("CustomerAddress", self.table_names())
        self.assertEqual(
            self.table_names()
            & {"RadIdentity", "RadIdentityBatch", "RadIdentityEvent"},
            set(),
        )
        self.assertEqual(self.order_message_facts(), "YES")
        self.assertEqual(self.user_rows(), before)
        self.assertEqual(self.order_rows(), orders_before)
        shown_after_identity_revert = broker.migration_show(
            NPM, self.api_dir, self.database_url, "127.0.0.1")
        pending_after_identity_revert = broker.reconcile_migrations(
            manifest, shown_after_identity_revert)
        self.assertEqual(
            [entry["name"] for entry in pending_after_identity_revert],
            [
                RAD_IDENTITY_MIGRATION,
                ORDER_SHIPPING_MIGRATION,
                ORDER_GIFT_DELIVERY_MIGRATION,
                BACKFILL_CONTACT_PHONE_MIGRATION,
                ADD_NOTICE_MESSAGE_ID_MIGRATION,
                CATEGORIES_MIGRATION,
                COMMISSION_LIFECYCLE_MIGRATION,
                ARTIST_ASSIGNMENT_MIGRATION,
                COMMISSION_ATTACHMENTS_MIGRATION,
                COMMISSION_FINANCIAL_LEDGER_MIGRATION,
                COMMISSION_PRODUCTION_MIGRATION,
                COMMISSION_NOTIFICATION_MIGRATION,
                ADMIN_LOGIN_PHONE_MIGRATION,
            ],
        )

        # 7. Reverting again now hits Order.message. The address book,
        #    verifiedPhone, googleId, and the contact `phone` column stay.
        broker.run(
            NPM, "run", "migration:revert",
            env={**broker.SAFE_ENV, "PATH": os.environ.get("PATH", ""),
                 "DATABASE_URL": self.database_url, "RAD_ALLOW_REMOTE_DB_WRITE": "127.0.0.1"},
            cwd=self.api_dir, timeout=1800)
        self.assertIn("CustomerAddress", self.table_names())
        self.assertEqual(self.order_message_facts(), "")
        self.assertEqual(self.user_rows(), before)
        self.assertEqual(self.order_rows(), orders_before)
        shown_after_message_revert = broker.migration_show(
            NPM, self.api_dir, self.database_url, "127.0.0.1")
        pending_after_message_revert = broker.reconcile_migrations(
            manifest, shown_after_message_revert)
        self.assertEqual(
            [entry["name"] for entry in pending_after_message_revert],
            [
                ORDER_MESSAGE_MIGRATION,
                RAD_IDENTITY_MIGRATION,
                ORDER_SHIPPING_MIGRATION,
                ORDER_GIFT_DELIVERY_MIGRATION,
                BACKFILL_CONTACT_PHONE_MIGRATION,
                ADD_NOTICE_MESSAGE_ID_MIGRATION,
                CATEGORIES_MIGRATION,
                COMMISSION_LIFECYCLE_MIGRATION,
                ARTIST_ASSIGNMENT_MIGRATION,
                COMMISSION_ATTACHMENTS_MIGRATION,
                COMMISSION_FINANCIAL_LEDGER_MIGRATION,
                COMMISSION_PRODUCTION_MIGRATION,
                COMMISSION_NOTIFICATION_MIGRATION,
                ADMIN_LOGIN_PHONE_MIGRATION,
            ],
        )

        # 8. Reverting again now hits googleId.
        broker.run(
            NPM, "run", "migration:revert",
            env={**broker.SAFE_ENV, "PATH": os.environ.get("PATH", ""),
                 "DATABASE_URL": self.database_url, "RAD_ALLOW_REMOTE_DB_WRITE": "127.0.0.1"},
            cwd=self.api_dir, timeout=1800)
        self.assertIn("CustomerAddress", self.table_names())
        password_hash_nullable, google_id_nullable, _ = self.google_auth_facts()
        self.assertEqual(password_hash_nullable, "NO")
        self.assertEqual(google_id_nullable, "")
        self.assertNotEqual(self.verified_phone_facts()[0], "")
        self.assertEqual(self.user_rows(), before)
        self.assertEqual(self.order_rows(), orders_before)
        shown_after_first_revert = broker.migration_show(
            NPM, self.api_dir, self.database_url, "127.0.0.1")
        pending_after_first_revert = broker.reconcile_migrations(
            manifest, shown_after_first_revert)
        self.assertEqual(
            [entry["name"] for entry in pending_after_first_revert],
            [
                GOOGLE_AUTH_MIGRATION,
                ORDER_MESSAGE_MIGRATION,
                RAD_IDENTITY_MIGRATION,
                ORDER_SHIPPING_MIGRATION,
                ORDER_GIFT_DELIVERY_MIGRATION,
                BACKFILL_CONTACT_PHONE_MIGRATION,
                ADD_NOTICE_MESSAGE_ID_MIGRATION,
                CATEGORIES_MIGRATION,
                COMMISSION_LIFECYCLE_MIGRATION,
                ARTIST_ASSIGNMENT_MIGRATION,
                COMMISSION_ATTACHMENTS_MIGRATION,
                COMMISSION_FINANCIAL_LEDGER_MIGRATION,
                COMMISSION_PRODUCTION_MIGRATION,
                COMMISSION_NOTIFICATION_MIGRATION,
                ADMIN_LOGIN_PHONE_MIGRATION,
            ],
        )

        # 9. Reverting again now hits verifiedPhone.
        broker.run(
            NPM, "run", "migration:revert",
            env={**broker.SAFE_ENV, "PATH": os.environ.get("PATH", ""),
                 "DATABASE_URL": self.database_url, "RAD_ALLOW_REMOTE_DB_WRITE": "127.0.0.1"},
            cwd=self.api_dir, timeout=1800)
        self.assertIn("CustomerAddress", self.table_names())
        self.assertEqual(self.verified_phone_facts()[0], "")
        self.assertEqual(self.email_nullable(), "NO")
        nullable, indexdef = self.phone_facts()
        self.assertEqual(nullable, "YES")
        self.assertIn("UNIQUE", indexdef)
        self.assertEqual(self.user_rows(), before)
        self.assertEqual(self.order_rows(), orders_before)
        self.assertIn("sara@example.com", self.previous_api_user_read())
        shown_reverted = broker.migration_show(NPM, self.api_dir, self.database_url, "127.0.0.1")
        pending_again = broker.reconcile_migrations(manifest, shown_reverted)
        self.assertEqual(
            [entry["name"] for entry in pending_again],
            [
                VERIFIED_PHONE_MIGRATION,
                GOOGLE_AUTH_MIGRATION,
                ORDER_MESSAGE_MIGRATION,
                RAD_IDENTITY_MIGRATION,
                ORDER_SHIPPING_MIGRATION,
                ORDER_GIFT_DELIVERY_MIGRATION,
                BACKFILL_CONTACT_PHONE_MIGRATION,
                ADD_NOTICE_MESSAGE_ID_MIGRATION,
                CATEGORIES_MIGRATION,
                COMMISSION_LIFECYCLE_MIGRATION,
                ARTIST_ASSIGNMENT_MIGRATION,
                COMMISSION_ATTACHMENTS_MIGRATION,
                COMMISSION_FINANCIAL_LEDGER_MIGRATION,
                COMMISSION_PRODUCTION_MIGRATION,
                COMMISSION_NOTIFICATION_MIGRATION,
                ADMIN_LOGIN_PHONE_MIGRATION,
            ],
        )

    def test_z_backup_is_actually_restorable_not_just_structurally_valid(self):
        broker.run_pending_migrations(NPM, self.api_dir, self.database_url, "127.0.0.1")
        verify_url = self.verify_database_url
        self.env_file.write_text(
            self.env_file.read_text() + f"RAD_MIGRATION_BACKUP_VERIFY_DATABASE_URL={verify_url}\n")
        dump = broker.backup_database(self.database_url, "verify-it")
        self.assertTrue(dump.exists())


if __name__ == "__main__":
    unittest.main()
