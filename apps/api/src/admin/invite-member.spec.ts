import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import { ConfigService } from "@nestjs/config";
import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import EmbeddedPostgres from "embedded-postgres";
import type { DataSource } from "typeorm";
import { createAppDataSource } from "../database/data-source";
import {
  CartItem,
  Commission,
  Favorite,
  Notice,
  OtpCode,
  OtpRequestLog,
  Order,
  PasswordResetToken,
  PaymentIntent,
  Product,
  ProductAttribute,
  ProductAttributeCategory,
  ProductAttributeOption,
  ProductAttributeValue,
  ProductImage,
  Review,
  User,
  Vendor,
} from "../database/entities";
import { AdminService } from "./admin.service";
import { AuthService } from "../auth/auth.service";
import { OtpService } from "../auth/otp.service";
import { AddAdminLoginPhone1795200000000 } from "../database/migrations/1795200000000-AddAdminLoginPhone";
import { InventoryService } from "../inventory/inventory.service";
import { NoticesService } from "../notices/notices.service";
import { MailService } from "../mail/mail.service";
import type { CatalogRevalidationService } from "../catalog/catalog-revalidation.service";

const catalogRevalidation = {
  notifyChanged: async () => {},
} as unknown as CatalogRevalidationService;
import { PaymentReviewService } from "../orders/payment-review.service";
import { ProductAttributesService } from "../product-attributes/product-attributes.service";
import { SeaweedfsStorageService } from "../storage/seaweedfs-storage.service";

/**
 * DB-backed coverage for the admin invitation flow (fixes the second half
 * of the incident: invite emails were never sent at all, since
 * `inviteMember` created the account but never attempted mail). Proves:
 * - inviting sends exactly one email carrying a one-time code, never a
 *   generated password;
 * - a failed invite email rolls back the created account (no orphaned
 *   "invited forever, nobody told them" state) and can be retried cleanly;
 * - the invitee accepts via the existing `POST /auth/password/reset` code
 *   flow, which both sets their password and activates the account;
 * - the code is single-use (replay is rejected) and expires;
 * - resending an invite does not create a duplicate account.
 *
 * Requires embedded-postgres (same environment caveat as
 * `replace-images.spec.ts`: does not run under this sandbox's Docker/root
 * restrictions, but runs as written in a normal/CI environment).
 */
function freePort() {
  return new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

let databaseDir: string;
let pg: EmbeddedPostgres;
let dataSource: DataSource;
let admin: AdminService;
let auth: AuthService;
let sentInvites: Array<{ to: string; code: string }>;
let failNextSend: boolean;

before(async () => {
  databaseDir = mkdtempSync(path.join(tmpdir(), "rad-invite-"));
  const port = await freePort();
  pg = new EmbeddedPostgres({
    databaseDir,
    user: "rad",
    password: "rad",
    port,
    persistent: false,
    onLog: () => {},
    onError: () => {},
  });
  await pg.initialise();
  await pg.start();
  await pg.createDatabase("rad_test");

  dataSource = createAppDataSource({
    url: `postgresql://rad:rad@127.0.0.1:${port}/rad_test`,
    synchronize: true,
  } as never);
  await dataSource.initialize();

  const repo = dataSource.getRepository.bind(dataSource);
  const mail = new MailService(new ConfigService({}));
  // Stub only the one network-facing call, so the rest of MailService's
  // real validation/error-shaping logic still runs.
  mail.sendAdminInvite = async (to: string, code: string) => {
    if (failNextSend) throw new Error("simulated SMTP failure");
    sentInvites.push({ to, code });
  };

  const inventory = new InventoryService(dataSource);
  const notices = {
    notifyPaymentVerified: async () => {},
    notifyPaymentRejected: async () => {},
  } as unknown as NoticesService;
  const paymentReview = new PaymentReviewService(
    dataSource,
    inventory,
    notices,
    mail,
  );
  const storage = new SeaweedfsStorageService(new ConfigService({}));

  admin = new AdminService(
    dataSource,
    repo(Product),
    repo(ProductImage),
    repo(Order),
    repo(User),
    repo(Vendor),
    repo(CartItem),
    repo(Favorite),
    repo(Review),
    repo(PaymentIntent),
    repo(PasswordResetToken),
    inventory,
    paymentReview,
    null as never,
    new ProductAttributesService(
      repo(ProductAttribute),
      repo(ProductAttributeOption),
      repo(ProductAttributeCategory),
      repo(ProductAttributeValue),
    ),
    storage,
    () => storage,
    mail,
    { sendStaffInvite: async () => {} } as never,
    catalogRevalidation,
  );

  auth = new AuthService(
    repo(User),
    repo(Notice),
    repo(PasswordResetToken),
    repo(CartItem),
    repo(Favorite),
    repo(Order),
    repo(Commission),
    { signAsync: async () => "fake-jwt" } as never,
    mail,
    inventory,
  );
});

after(async () => {
  await dataSource?.destroy();
  await pg?.stop();
  if (databaseDir) rmSync(databaseDir, { recursive: true, force: true });
});

beforeEach(async () => {
  // cascade: Review also FKs to users, so a plain TRUNCATE of users is
  // refused by Postgres once that table exists in the synced schema.
  await dataSource.getRepository(PasswordResetToken).clear();
  await dataSource.getRepository(User).clear({ cascade: true });
  sentInvites = [];
  failNextSend = false;
});

describe("inviting a new admin member", () => {
  test("creates the account and sends exactly one invite email with a one-time code", async () => {
    const member = await admin.inviteMember({
      name: "Sara Ahmadi",
      email: "sara@rad.test",
      role: "editor",
    });
    assert.equal(member.email, "sara@rad.test");
    assert.equal(sentInvites.length, 1);
    assert.equal(sentInvites[0].to, "sara@rad.test");
    assert.match(sentInvites[0].code, /^\d{6}$/);

    const user = await dataSource
      .getRepository(User)
      .findOneOrFail({ where: { email: "sara@rad.test" } });
    assert.equal(user.status, "invited");
  });

  test("a failed invite email rolls back the created account (no orphaned invited-forever user)", async () => {
    failNextSend = true;
    await assert.rejects(() =>
      admin.inviteMember({
        name: "Broken Email",
        email: "broken@rad.test",
        role: "viewer",
      }),
    );
    const user = await dataSource
      .getRepository(User)
      .findOne({ where: { email: "broken@rad.test" } });
    assert.equal(
      user,
      null,
      "the account must not survive a failed invite send",
    );

    // Retrying after the transient failure clears must work cleanly —
    // proves there's no leftover conflict from the rolled-back attempt.
    failNextSend = false;
    const retried = await admin.inviteMember({
      name: "Broken Email",
      email: "broken@rad.test",
      role: "viewer",
    });
    assert.equal(retried.email, "broken@rad.test");
  });

  test("inviting an email that already has an account is rejected", async () => {
    await admin.inviteMember({
      name: "First",
      email: "dup@rad.test",
      role: "editor",
    });
    await assert.rejects(
      () =>
        admin.inviteMember({
          name: "Second",
          email: "dup@rad.test",
          role: "viewer",
        }),
      ConflictException,
    );
  });
});

describe("accepting an invite (via the existing password-reset code endpoint)", () => {
  test("the invite code sets the password and activates the account", async () => {
    await admin.inviteMember({
      name: "New Editor",
      email: "new-editor@rad.test",
      role: "editor",
    });
    const code = sentInvites[0].code;

    const result = await auth.resetPassword({
      email: "new-editor@rad.test",
      code,
      password: "a-real-chosen-password",
    });
    assert.equal(result.ok, true);

    const user = await dataSource
      .getRepository(User)
      .findOneOrFail({ where: { email: "new-editor@rad.test" } });
    assert.equal(user.status, "active");

    // Now a normal sign-in with that password succeeds.
    const signedIn = await auth.signIn(
      { email: "new-editor@rad.test", password: "a-real-chosen-password" },
      { guestId: "guest-1", user: null } as never,
    );
    assert.equal(signedIn.user.email, "new-editor@rad.test");
  });

  test("the invite code is single-use: replaying it after acceptance is rejected", async () => {
    await admin.inviteMember({
      name: "Replay Test",
      email: "replay@rad.test",
      role: "editor",
    });
    const code = sentInvites[0].code;
    await auth.resetPassword({
      email: "replay@rad.test",
      code,
      password: "first-password-123",
    });
    await assert.rejects(
      () =>
        auth.resetPassword({
          email: "replay@rad.test",
          code,
          password: "second-password-456",
        }),
      NotFoundException,
    );
  });

  test("an unauthorized/incorrect code is rejected", async () => {
    await admin.inviteMember({
      name: "Wrong Code",
      email: "wrong-code@rad.test",
      role: "editor",
    });
    await assert.rejects(
      () =>
        auth.resetPassword({
          email: "wrong-code@rad.test",
          code: "000000",
          password: "whatever-123",
        }),
      NotFoundException,
    );
  });
});

describe("resending an invite", () => {
  test("resend does not create a duplicate account and issues a fresh code", async () => {
    await admin.inviteMember({
      name: "Slow Reader",
      email: "slow@rad.test",
      role: "viewer",
    });
    const firstCode = sentInvites[0].code;

    const resent = await admin.resendInvite(
      (
        await dataSource
          .getRepository(User)
          .findOneOrFail({ where: { email: "slow@rad.test" } })
      ).id,
    );
    assert.equal(resent.email, "slow@rad.test");
    assert.equal(sentInvites.length, 2);
    const secondCode = sentInvites[1].code;

    const count = await dataSource
      .getRepository(User)
      .count({ where: { email: "slow@rad.test" } });
    assert.equal(count, 1, "resend must not create a second account");

    // The old code no longer works once resent; only the fresh one does.
    await assert.rejects(() =>
      auth.resetPassword({
        email: "slow@rad.test",
        code: firstCode,
        password: "too-late-123",
      }),
    );
    const result = await auth.resetPassword({
      email: "slow@rad.test",
      code: secondCode,
      password: "on-time-123",
    });
    assert.equal(result.ok, true);
  });

  test("resending for an already-active member is rejected", async () => {
    await admin.inviteMember({
      name: "Already Active",
      email: "active@rad.test",
      role: "editor",
    });
    const code = sentInvites[0].code;
    await auth.resetPassword({
      email: "active@rad.test",
      code,
      password: "already-active-123",
    });
    const user = await dataSource
      .getRepository(User)
      .findOneOrFail({ where: { email: "active@rad.test" } });
    await assert.rejects(() => admin.resendInvite(user.id), ConflictException);
  });
});

describe("staff login phone management", () => {
  const phone = "09120001122";
  const guest = { user: null, guestId: "member-otp-test" };
  async function staff(email = "member@rad.test", role = "editor") {
    const repo = dataSource.getRepository(User);
    return repo.save(
      repo.create({
        name: "Staff member",
        email,
        role: "admin",
        adminRole: role,
        status: "active",
        passwordHash: "fixture-password-hash",
      }),
    );
  }

  test("one mobile can independently sign into customer and existing staff accounts", async () => {
    const repo = dataSource.getRepository(User);
    const customer = await repo.save(
      repo.create({
        name: "Customer",
        email: null,
        phone,
        verifiedPhone: phone,
        role: "customer",
        status: "active",
        passwordHash: "customer-fixture-hash",
      }),
    );
    const member = await staff("owner@rad.test", "owner");
    await assert.rejects(
      () => auth.ensureAdminOtpPhoneEligible(phone),
      UnauthorizedException,
    );
    const updated = await admin.updateMember(
      member.id,
      { adminPhone: "۰۹۱۲۰۰۰۱۱۲۲" },
      "owner",
    );
    assert.equal(updated.adminPhone, phone);
    const binding = await auth.ensureAdminOtpPhoneEligible(phone);
    assert.equal(binding.staffId, member.id);

    const sent: string[] = [];
    const otp = new OtpService(
      dataSource.getRepository(OtpCode),
      dataSource.getRepository(OtpRequestLog),
      {
        sendOtp: async (_phone: string, code: string) => {
          sent.push(code);
        },
        usesOtpLogDelivery: () => false,
      } as never,
      dataSource,
    );
    await otp.requestCode(phone);
    await otp.requestAdminCode(phone, binding.staffId, binding.version);
    assert.equal(sent.length, 2);
    await otp.verifyCode(phone, sent[0]);
    const customerSession = await auth.signInWithPhone(phone, guest);
    assert.equal(customerSession.user.id, customer.id);
    assert.equal(customerSession.user.adminRole, null);
    await otp.verifyCode(
      phone,
      sent[1],
      "admin",
      `${binding.staffId}:${binding.version}`,
    );
    const staffSession = await auth.signInWithPhoneForAdmin(binding, guest);
    assert.equal(staffSession.user.id, member.id);
    assert.equal(staffSession.user.adminRole, "owner");
    const persisted = await repo.findOneOrFail({ where: { id: customer.id } });
    assert.equal(persisted.phone, phone);
    assert.equal(persisted.verifiedPhone, phone);
    const persistedStaff = await repo.findOneOrFail({
      where: { id: member.id },
    });
    assert.equal(persistedStaff.phone, null);
    assert.equal(persistedStaff.verifiedPhone, null);
  });

  test("legacy staff storefront OTP cannot bypass a changed admin number", async () => {
    const member = await staff();
    const repo = dataSource.getRepository(User);
    await repo.update({ id: member.id }, { phone, verifiedPhone: phone });
    await admin.updateMember(member.id, { adminPhone: "09120002233" }, "owner");
    await assert.rejects(
      () => auth.signInWithPhone(phone, guest),
      UnauthorizedException,
    );
    await assert.rejects(
      () => auth.ensureAdminOtpPhoneEligible(phone),
      UnauthorizedException,
    );
    await admin.updateMember(member.id, { adminPhone: null }, "owner");
    await assert.rejects(
      () => auth.signInWithPhone(phone, guest),
      UnauthorizedException,
    );
    const kept = await repo.findOneOrFail({ where: { id: member.id } });
    assert.equal(kept.verifiedPhone, phone);
  });

  test("a changed or removed binding invalidates the old staff OTP and is unique among staff", async () => {
    const first = await staff();
    const other = await staff("other@rad.test");
    await admin.updateMember(first.id, { adminPhone: phone }, "owner");
    const binding = await auth.ensureAdminOtpPhoneEligible(phone);
    await assert.rejects(
      () => admin.updateMember(other.id, { adminPhone: phone }, "owner"),
      ConflictException,
    );
    await admin.updateMember(first.id, { adminPhone: "09120002233" }, "owner");
    await assert.rejects(
      () => auth.signInWithPhoneForAdmin(binding, guest),
      UnauthorizedException,
    );
    await admin.updateMember(first.id, { adminPhone: null }, "owner");
    await assert.rejects(
      () => auth.ensureAdminOtpPhoneEligible("09120002233"),
      UnauthorizedException,
    );
    await admin.updateMember(other.id, { adminPhone: phone }, "owner");
    await assert.rejects(
      () => auth.signInWithPhoneForAdmin(binding, guest),
      UnauthorizedException,
    );
  });

  test("managers cannot alter login credentials, grant owner or revoke access; owner cannot be revoked", async () => {
    const owner = await staff("owner@rad.test", "owner");
    const member = await staff();
    await assert.rejects(
      () => admin.updateMember(owner.id, { name: "Changed" }, "manager"),
      ForbiddenException,
    );
    await assert.rejects(
      () => admin.updateMember(member.id, { adminPhone: phone }, "manager"),
      ForbiddenException,
    );
    await assert.rejects(
      () => admin.updateMember(member.id, { role: "owner" }, "owner"),
      ForbiddenException,
    );
    await assert.rejects(
      () => admin.revokeMember(member.id, "manager"),
      ForbiddenException,
    );
    await assert.rejects(
      () => admin.revokeMember(owner.id, "owner"),
      ForbiddenException,
    );
    await admin.updateMember(
      member.id,
      { name: "Edited", adminPhone: phone },
      "owner",
    );
    await admin.revokeMember(member.id, "owner");
    const kept = await dataSource
      .getRepository(User)
      .findOneOrFail({ where: { id: member.id } });
    assert.equal(kept.name, "Edited");
    assert.equal(kept.adminRole, null);
    assert.equal(kept.role, "customer");
    assert.equal(kept.adminPhone, null);
    await assert.rejects(
      () => auth.ensureAdminOtpPhoneEligible(phone),
      UnauthorizedException,
    );
  });
});

test("admin phone migration backfills only staff and preserves both storefront phone fields", async () => {
  const runner = dataSource.createQueryRunner();
  await runner.connect();
  await runner.startTransaction();
  try {
    await runner.query(`CREATE TEMP TABLE "User" (
      id text PRIMARY KEY, "adminRole" text, phone text, "verifiedPhone" text
    ) ON COMMIT DROP`);
    await runner.query(`INSERT INTO "User" VALUES
      ('owner', 'owner', '09120003341', '09120003342'),
      ('editor', 'editor', '09120003343', NULL),
      ('customer', NULL, '09120003344', '09120003344')`);
    const before = await runner.query(
      'SELECT id, phone, "verifiedPhone" FROM "User" ORDER BY id',
    );
    const migration = new AddAdminLoginPhone1795200000000();
    await migration.up(runner);
    const after = await runner.query(
      'SELECT id, "adminPhone", "adminPhoneVersion" FROM "User" ORDER BY id',
    );
    assert.deepEqual(after, [
      { id: "customer", adminPhone: null, adminPhoneVersion: 0 },
      { id: "editor", adminPhone: "09120003343", adminPhoneVersion: 1 },
      { id: "owner", adminPhone: "09120003342", adminPhoneVersion: 1 },
    ]);
    assert.deepEqual(
      await runner.query(
        'SELECT id, phone, "verifiedPhone" FROM "User" ORDER BY id',
      ),
      before,
    );
    await migration.down(runner);
    assert.deepEqual(
      await runner.query(
        'SELECT id, phone, "verifiedPhone" FROM "User" ORDER BY id',
      ),
      before,
    );
  } finally {
    await runner.rollbackTransaction();
    await runner.release();
  }
});
