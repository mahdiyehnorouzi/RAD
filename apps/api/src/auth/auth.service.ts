import {
  Injectable,
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { InjectRepository } from "@nestjs/typeorm";
import { createHash, randomBytes, randomInt } from "node:crypto";
import { hash, compare } from "bcryptjs";
import { MoreThan, Repository } from "typeorm";
import {
  CartItem,
  Commission,
  Favorite,
  Notice,
  Order,
  PasswordResetToken,
  User,
} from "../database/entities";
import { MailService } from "../mail/mail.service";
import { normalizeIranianMobile } from "../sms/phone";
import { InventoryService } from "../inventory/inventory.service";
import { toAuthUser, type Actor, type AuthUser } from "../common/identity";
import { isUniqueViolation } from "./profile.service";

const SESSION_MAX_AGE_MS = 1000 * 60 * 60 * 24 * 7;
const REMEMBER_MAX_AGE_MS = 1000 * 60 * 60 * 24 * 30;
const RESET_MAX_AGE_MS = 1000 * 60 * 15;

@Injectable()
export class AuthService {
  constructor(
    @InjectRepository(User)
    private readonly users: Repository<User>,
    @InjectRepository(Notice)
    private readonly notices: Repository<Notice>,
    @InjectRepository(PasswordResetToken)
    private readonly resetTokens: Repository<PasswordResetToken>,
    @InjectRepository(CartItem)
    private readonly cartItems: Repository<CartItem>,
    @InjectRepository(Favorite)
    private readonly favorites: Repository<Favorite>,
    @InjectRepository(Order)
    private readonly orders: Repository<Order>,
    @InjectRepository(Commission)
    private readonly commissions: Repository<Commission>,
    private readonly jwt: JwtService,
    private readonly mail: MailService,
    private readonly inventory: InventoryService,
  ) {}

  sessionMaxAge(rememberMe?: boolean) {
    return rememberMe ? REMEMBER_MAX_AGE_MS : SESSION_MAX_AGE_MS;
  }

  async signIn(
    input: { email: string; password: string; rememberMe?: boolean },
    actor: Actor,
  ) {
    const email = input.email.trim().toLowerCase();
    const existing = await this.users.findOne({ where: { email } });
    if (!existing) {
      throw new UnauthorizedException({
        message: "حسابی با این ایمیل وجود ندارد.",
        code: "account_missing",
      });
    }
    if (existing.status === "invited") {
      throw new UnauthorizedException({
        message: "این حساب هنوز فعال نشده است.",
        code: "account_inactive",
      });
    }
    // existing.passwordHash is null for a password-less (Google-only)
    // account - including on an older artifact that predates that feature,
    // if it's ever rolled back to after the column already allows null.
    // Same rejection as a wrong password: telling an unauthenticated caller
    // "this account uses Google" would leak which emails are registered.
    const matches = existing.passwordHash
      ? await compare(input.password, existing.passwordHash)
      : false;
    if (!matches) {
      throw new UnauthorizedException({
        message: "ایمیل یا رمز عبور نادرست است.",
        code: "bad_credentials",
      });
    }
    return this.openSession(toAuthUser(existing), actor, input.rememberMe);
  }

  async register(
    input: { name: string; email: string; password: string },
    actor: Actor,
  ) {
    const email = input.email.trim().toLowerCase();
    const name = input.name.trim();
    const existing = await this.users.findOne({ where: { email } });
    if (existing) {
      throw new ConflictException({
        message: "این ایمیل قبلاً ثبت شده است. وارد شوید.",
        code: "account_exists",
      });
    }
    const created = await this.users.save(
      this.users.create({
        name,
        email,
        passwordHash: await hash(input.password, 12),
        role: "customer",
        status: "active",
      }),
    );
    await this.notices.save(
      this.notices.create({ ownerKey: `user:${created.id}`, kind: "welcome" }),
    );
    return this.openSession(toAuthUser(created), actor);
  }

  /**
   * Opens a session for a phone the caller has already proven ownership of
   * (via `OtpService.verifyCode` — this method trusts its caller on that,
   * it never re-checks the code). Looks up and sets `User.verifiedPhone`
   * only — never the self-reported, unverified `User.phone` contact field
   * (`ProfileService.update`), since that would let whoever later proves
   * ownership of a number a victim once typed into their own contact
   * field sign into that victim's account with no password. Account-
   * linking policy: auto-link only when an existing account already has
   * this *exact* number as its `verifiedPhone` — never by guessing at an
   * email/password account, and never via the unverified `phone` column.
   * A first-time OTP sign-in for a number with no `verifiedPhone` match
   * always creates a brand-new, password-less, email-less account; a
   * returning OTP user is found by their own stored `verifiedPhone`.
   * Attaching a verified phone to an existing email/password account is
   * out of scope here — that needs its own authenticated flow, not an
   * implicit side effect of signing in.
   */
  async signInWithPhone(phone: string, actor: Actor) {
    const existing = await this.users.findOne({
      where: { verifiedPhone: phone },
    });
    if (existing) {
      if (existing.status === "invited") {
        throw new UnauthorizedException({
          message: "این حساب هنوز فعال نشده است.",
          code: "account_inactive",
        });
      }
      await this.backfillContactPhone(existing, phone);
      return this.openSession(toAuthUser(existing), actor);
    }

    const created = await this.users.save(
      this.users.create({
        name: "مشتری رَد",
        email: null,
        verifiedPhone: phone,
        // Unusable: nobody knows this value, so email/password sign-in on
        // a phone-only account can never succeed by chance. Keeps
        // `passwordHash` required at the DB level (see the
        // AddUserVerifiedPhone migration's docstring for why this isn't a
        // nullable column).
        passwordHash: await hash(randomBytes(32).toString("hex"), 12),
        role: "customer",
        status: "active",
      }),
    );
    await this.notices.save(
      this.notices.create({ ownerKey: `user:${created.id}`, kind: "welcome" }),
    );
    await this.backfillContactPhone(created, phone);
    return this.openSession(toAuthUser(created), actor);
  }

  /**
   * Admin-panel OTP sign-in only: never creates a customer account and never
   * upgrades a storefront customer session. The caller must have already
   * verified an admin-scoped OTP (`OtpService` with `admin` audience).
   */
  async findAdminStaffByPhone(phone: string) {
    return this.users
      .createQueryBuilder("user")
      .where(`"user"."adminRole" IS NOT NULL`)
      .andWhere(
        `("user"."verifiedPhone" = :phone OR "user"."phone" = :phone)`,
        { phone },
      )
      .getOne();
  }

  /**
   * Refuse admin OTP SMS when the number is not on an active staff account,
   * so Melipayamak is not wasted and the UI error appears before the code step.
   */
  async ensureAdminOtpPhoneEligible(rawPhone: string) {
    const phone = normalizeIranianMobile(rawPhone);
    if (!phone) {
      throw new BadRequestException({
        message: "شماره موبایل را به‌صورت صحیح وارد کنید (مثال: ۰۹۱۲۳۴۵۶۷۸۹).",
        code: "phone_invalid",
      });
    }
    const staff = await this.findAdminStaffByPhone(phone);
    if (!staff?.adminRole) {
      throw new UnauthorizedException({
        message: "این شماره به حساب مدیریتی فعال متصل نیست.",
        code: "admin_phone_unauthorized",
      });
    }
    if (staff.status !== "active") {
      throw new UnauthorizedException({
        message: "این حساب فعال نیست.",
        code: "account_inactive",
      });
    }
    return phone;
  }

  async signInWithPhoneForAdmin(phone: string, actor: Actor) {
    const staff = await this.findAdminStaffByPhone(phone);
    if (!staff?.adminRole) {
      throw new UnauthorizedException({
        message: "این شماره به حساب مدیریتی فعال متصل نیست.",
        code: "admin_phone_unauthorized",
      });
    }
    if (staff.status === "invited") {
      throw new UnauthorizedException({
        message: "این حساب هنوز فعال نشده است.",
        code: "account_inactive",
      });
    }
    if (staff.status !== "active") {
      throw new UnauthorizedException({
        message: "این حساب فعال نیست.",
        code: "account_inactive",
      });
    }
    if (!staff.verifiedPhone) {
      try {
        await this.users.update(
          { id: staff.id },
          { verifiedPhone: phone, phone: staff.phone ?? phone },
        );
        staff.verifiedPhone = phone;
        if (!staff.phone) staff.phone = phone;
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
      }
    }
    return this.openSession(toAuthUser(staff), actor);
  }

  /**
   * Defaults the self-reported contact `User.phone` to the number just
   * proven via OTP, the first time it is still unset — so the profile
   * page shows a number instead of staying blank forever on an
   * OTP-only account (see `ProfileService`/`account-info.tsx`). This
   * writes the row `signInWithPhone` already found-or-created by
   * `verifiedPhone`, never looks anything up *by* `phone` — it does not
   * touch the lookup/auto-link policy documented on `signInWithPhone`.
   * Never overwrites an existing contact value (`user.phone` already
   * set, however it got there, is left alone). `phone` keeps its own
   * unique index, so a collision with some other account's unrelated,
   * never-verified `phone` value is swallowed rather than failing the
   * sign-in — this account simply keeps a blank contact field, same as
   * before this method existed.
   */
  private async backfillContactPhone(user: User, phone: string) {
    if (user.phone) return;
    try {
      await this.users.update({ id: user.id }, { phone });
      user.phone = phone;
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
    }
  }

  async me(actor: Actor) {
    return { user: actor.user };
  }

  /**
   * Called after the Google OAuth authorization-code exchange has already
   * verified `googleId`/`email` server-side (`GoogleAuthService`) — never
   * trusts a client-asserted identity. Matches an existing account by
   * `googleId` first (repeat sign-in), then by verified email (first
   * Google sign-in on an account that already has a password — Google has
   * already proven ownership of that email, so this links rather than
   * creating a duplicate identity), then creates a new, password-less
   * account. `emailVerified` must be true or this refuses to match/create
   * by email at all, since an unverified email proves nothing.
   *
   * Everything that can mutate a row — linking, creating — happens inside
   * one transaction, behind a Postgres advisory lock keyed on this exact
   * `googleId` (same pattern as `OtpService.requestCode`'s phone-keyed
   * lock) plus a `pessimistic_write` row lock on whatever existing row is
   * found (same pattern as `OtpService.verifyCode`). Two overlapping
   * callbacks for the same Google identity — e.g. two tabs finishing the
   * same linking flow — are fully serialized by that pair of locks, so
   * the second one always sees the first's committed result rather than
   * racing it: it can never create a duplicate account, and it can never
   * read a stale (not-yet-linked) `googleId` and overwrite a linking
   * decision the first one already made.
   *
   * Every rejection below (invited account, already linked to a
   * *different* Google identity, unverified email) happens strictly
   * before any `save`/`update` call in this method — an account this
   * refuses to sign into is never mutated first and rejected after.
   */
  async signInWithGoogle(
    profile: {
      googleId: string;
      email: string;
      emailVerified: boolean;
      name: string;
    },
    actor: Actor,
  ) {
    const email = profile.email.trim().toLowerCase();

    const user = await this.users.manager.transaction(async (manager) => {
      const users = manager.getRepository(User);

      await manager.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
        `google-auth:${profile.googleId}`,
      ]);

      let existing = await users.findOne({
        where: { googleId: profile.googleId },
        lock: { mode: "pessimistic_write" },
      });

      if (!existing && profile.emailVerified) {
        const byEmail = await users.findOne({
          where: { email },
          lock: { mode: "pessimistic_write" },
        });
        if (byEmail) {
          if (byEmail.status === "invited") {
            throw new UnauthorizedException({
              message: "این حساب هنوز فعال نشده است.",
              code: "account_inactive",
            });
          }
          // A different Google identity than whatever is already linked
          // here must never silently take over this account — that would
          // let anyone who controls a Google account sharing this exact
          // verified email hijack future Google sign-ins to it. Refuse
          // outright rather than guessing which identity should win.
          if (byEmail.googleId && byEmail.googleId !== profile.googleId) {
            throw new UnauthorizedException({
              message: "این ایمیل قبلاً به یک حساب گوگل دیگر متصل شده است.",
              code: "google_account_mismatch",
            });
          }
          if (!byEmail.googleId) {
            await users.update(
              { id: byEmail.id },
              { googleId: profile.googleId },
            );
            byEmail.googleId = profile.googleId;
          }
          existing = byEmail;
        }
      }

      if (!existing) {
        if (!profile.emailVerified) {
          throw new UnauthorizedException({
            message: "ایمیل گوگل تأیید نشده است.",
            code: "google_email_unverified",
          });
        }
        existing = await users.save(
          users.create({
            name: profile.name.trim() || email,
            email,
            passwordHash: null,
            googleId: profile.googleId,
            role: "customer",
            status: "active",
          }),
        );
        await manager.getRepository(Notice).save(
          manager.getRepository(Notice).create({
            ownerKey: `user:${existing.id}`,
            kind: "welcome",
          }),
        );
      }

      if (existing.status === "invited") {
        throw new UnauthorizedException({
          message: "این حساب هنوز فعال نشده است.",
          code: "account_inactive",
        });
      }

      return existing;
    });

    return this.openSession(toAuthUser(user), actor);
  }

  async changePassword(
    actor: Actor,
    input: { currentPassword: string; newPassword: string },
  ) {
    if (!actor.user) {
      throw new UnauthorizedException({
        message: "ابتدا وارد حساب شوید.",
        code: "unauthenticated",
      });
    }
    const user = await this.users.findOne({ where: { id: actor.user.id } });
    if (!user) {
      throw new UnauthorizedException({
        message: "ابتدا وارد حساب شوید.",
        code: "unauthenticated",
      });
    }
    if (user.status === "invited") {
      throw new UnauthorizedException({
        message: "این حساب هنوز فعال نشده است.",
        code: "account_inactive",
      });
    }
    // A password-less account has nothing to verify. The caller is already
    // authenticated, so this does not reveal the account to a stranger.
    if (!user.passwordHash) {
      throw new UnauthorizedException({
        message: "این حساب رمز عبور ندارد.",
        code: "password_unset",
      });
    }
    const currentMatches = await compare(
      input.currentPassword,
      user.passwordHash,
    );
    if (!currentMatches) {
      throw new UnauthorizedException({
        message: "رمز عبور فعلی نادرست است.",
        code: "password_incorrect",
      });
    }
    const reused = await compare(input.newPassword, user.passwordHash);
    if (reused) {
      throw new BadRequestException({
        message: "رمز عبور جدید باید با رمز فعلی متفاوت باشد.",
        code: "password_reused",
      });
    }
    if (input.newPassword.length < 8) {
      throw new BadRequestException({
        message: "رمز عبور باید حداقل ۸ نویسه باشد.",
        code: "password_invalid",
      });
    }
    const passwordHash = await hash(input.newPassword, 12);
    // Hash first so bcrypt does not hold a database transaction open.
    // Both writes commit together: if deleting reset codes fails, TypeORM
    // rolls the new hash back and the previous password stays in force.
    // Sessions are stateless JWTs. There is no session table and no
    // password-generation column, so cookies already issued stay valid
    // until they expire. This does not issue a new token.
    await this.users.manager.transaction(async (manager) => {
      await manager.update(User, { id: user.id }, { passwordHash });
      await manager.delete(PasswordResetToken, { userId: user.id });
    });
    return { ok: true };
  }

  async requestPasswordReset(email: string) {
    const normalized = email.trim().toLowerCase();
    const user = await this.users.findOne({ where: { email: normalized } });
    if (!user || user.status === "invited") {
      return {
        message: "اگر این ایمیل ثبت شده باشد، کد بازیابی به آن ارسال می‌شود.",
      };
    }

    const code = String(randomInt(100000, 1_000_000));
    const tokenHash = createHash("sha256").update(code).digest("hex");
    await this.resetTokens.delete({ userId: user.id });
    await this.resetTokens.save(
      this.resetTokens.create({
        userId: user.id,
        tokenHash,
        expiresAt: new Date(Date.now() + RESET_MAX_AGE_MS),
      }),
    );

    // `normalized`, not `user.email`: both are the same string (this row
    // was found by exactly this email), but `user.email` is typed nullable
    // now (phone-only accounts) while `normalized` is known non-null here.
    await this.mail.sendPasswordResetCode(normalized, code);
    return {
      message:
        "کد بازیابی به ایمیل شما ارسال شد. صندوق ورودی و پوشهٔ اسپم را بررسی کنید.",
    };
  }

  async resetPassword(input: {
    email?: string;
    phone?: string;
    code: string;
    password: string;
  }) {
    const email = input.email?.trim().toLowerCase() || null;
    const phoneRaw = input.phone?.trim() || null;
    const phone = phoneRaw ? normalizeIranianMobile(phoneRaw) : null;
    if (!email && !phone) {
      throw new BadRequestException("ایمیل یا شماره موبایل را وارد کنید.");
    }
    const code = input.code.trim();
    const tokenHash = createHash("sha256").update(code).digest("hex");
    const user = email
      ? await this.users.findOne({ where: { email } })
      : await this.users.findOne({
          where: [{ phone: phone! }, { verifiedPhone: phone! }],
        });
    if (!user) {
      throw new NotFoundException("کد بازیابی نامعتبر یا منقضی شده است.");
    }

    const record = await this.resetTokens.findOne({
      where: {
        userId: user.id,
        tokenHash,
        expiresAt: MoreThan(new Date()),
      },
    });
    if (!record) {
      throw new NotFoundException("کد بازیابی نامعتبر یا منقضی شده است.");
    }

    await this.users.update(
      { id: user.id },
      {
        passwordHash: await hash(input.password, 12),
        status: "active",
        ...(phone && !user.verifiedPhone ? { verifiedPhone: phone } : {}),
      },
    );
    await this.resetTokens.delete({ userId: user.id });

    return { ok: true };
  }

  private async openSession(
    user: AuthUser,
    actor: Actor,
    rememberMe?: boolean,
  ) {
    await this.mergeGuestState(actor.guestId, user.id);
    const sessionToken = await this.jwt.signAsync({
      sub: user.id,
      role: user.role,
      adminRole: user.adminRole ?? null,
    });
    return { user, sessionToken, maxAgeMs: this.sessionMaxAge(rememberMe) };
  }

  private async mergeGuestState(guestId: string, userId: string) {
    const from = `guest:${guestId}`;
    const to = `user:${userId}`;
    if (from === to) return;

    await this.moveRows(this.cartItems, from, to);
    await this.inventory.transferHolds(from, to);
    await this.moveRows(this.favorites, from, to);
    await this.notices.update({ ownerKey: from }, { ownerKey: to });
    await this.orders.update({ ownerKey: from }, { ownerKey: to, userId });
    await this.commissions.update({ ownerKey: from }, { ownerKey: to });
  }

  private async moveRows(
    repo: Repository<CartItem> | Repository<Favorite>,
    from: string,
    to: string,
  ) {
    const rows = await repo.find({ where: { ownerKey: from } });
    for (const row of rows) {
      const duplicate = await repo.findOne({
        where: { ownerKey: to, productSlug: row.productSlug },
      });
      if (duplicate) await repo.delete({ id: row.id });
      else await repo.update({ id: row.id }, { ownerKey: to });
    }
  }
}
