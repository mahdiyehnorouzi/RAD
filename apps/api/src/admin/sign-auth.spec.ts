import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ConfigService } from "@nestjs/config";
import { BadRequestException, ForbiddenException } from "@nestjs/common";
import { AdminService } from "./admin.service";
import { canAdmin } from "./permissions";
import { SeaweedfsStorageService } from "../storage/seaweedfs-storage.service";

/**
 * Pure, no-DB coverage for the sign-upload endpoint's auth/validation
 * layer:
 * - `product.write` permission gating (same `assert` every other admin
 *   write endpoint uses, enforced ahead of `AdminController`'s AdminGuard).
 * - mime allowlist rejection, which runs before anything
 *   SeaweedFS/DB-related, so it needs no real SeaweedFS credentials or
 *   embedded-postgres.
 *
 * `AdminService` is instantiated with `null` repositories: none of the
 * methods under test touch them.
 */
function adminServiceForUnitTests() {
  const nullRepo = null as never;
  return new AdminService(
    null as never,
    nullRepo,
    nullRepo,
    nullRepo,
    nullRepo,
    nullRepo,
    nullRepo,
    nullRepo,
    nullRepo,
    nullRepo,
    nullRepo,
    null as never,
    null as never,
    null as never,
    null as never,
    new SeaweedfsStorageService(new ConfigService({})),
    () => new SeaweedfsStorageService(new ConfigService({})),
    null as never,
    null as never,
    null as never,
  );
}

describe("admin sign-upload endpoint authorization", () => {
  test("viewer role lacks product.write (unauthorized)", () => {
    assert.equal(canAdmin("viewer", "product.write"), false);
  });

  test("editor/manager/owner roles have product.write (same gate as other product writes)", () => {
    assert.equal(canAdmin("editor", "product.write"), true);
    assert.equal(canAdmin("manager", "product.write"), true);
    assert.equal(canAdmin("owner", "product.write"), true);
  });

  test("undefined/unknown role is rejected (unauthenticated-shaped request)", () => {
    assert.equal(canAdmin(undefined, "product.write"), false);
    assert.equal(canAdmin("not-a-role", "product.write"), false);
    assert.equal(canAdmin("toString", "product.write"), false);
  });

  test("commission access is separated from order writes and financial review", () => {
    const permissions = [
      "commission.read",
      "commission.write",
      "commission.assign",
      "commission.artist.manage",
      "commission.finance.review",
    ] as const;
    const expected: Record<string, readonly boolean[]> = {
      owner: [true, true, true, true, true],
      manager: [true, true, true, true, false],
      editor: [false, false, false, false, false],
      viewer: [false, false, false, false, false],
      finance: [true, false, false, false, true],
    };
    for (const [role, matrix] of Object.entries(expected)) {
      assert.deepEqual(
        permissions.map((permission) => canAdmin(role, permission)),
        matrix,
        `${role} commission permission matrix`,
      );
    }
    assert.equal(canAdmin("finance", "product.write"), false);
    assert.equal(canAdmin("editor", "order.write"), true);
  });

  test("AdminService.assert throws ForbiddenException for a role without product.write", () => {
    const admin = adminServiceForUnitTests();
    assert.throws(
      () => admin.assert("viewer", "product.write"),
      ForbiddenException,
    );
    assert.throws(
      () => admin.assert(undefined, "product.write"),
      ForbiddenException,
    );
  });
});

describe("admin sign-upload endpoint mime validation", () => {
  test("rejects a disallowed mime type before ever touching SeaweedFS", async () => {
    const admin = adminServiceForUnitTests();
    await assert.rejects(
      () => admin.signProductImageUpload("moon-vase", "application/pdf"),
      BadRequestException,
    );
    await assert.rejects(
      () => admin.signProductImageUpload("moon-vase", "image/gif"),
      BadRequestException,
    );
  });
});
