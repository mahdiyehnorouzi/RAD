import {
  Injectable,
  ServiceUnavailableException,
  BadRequestException,
  Logger,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { randomBytes } from "node:crypto";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  NotFound,
  S3Client,
} from "@aws-sdk/client-s3";
import { createPresignedPost } from "@aws-sdk/s3-presigned-post";
import { mediaLimits, validateMediaSize } from "./media-policy";
import { looksLikeMp4, looksLikeWebm, sniffImage } from "./media-signature";
import type { MediaStorageService } from "./media-storage.interface";

const UPLOAD_EXPIRES_SECONDS = 5 * 60;

/**
 * Bound for how much of a video is read to check its container structure
 * — never the whole (up to `PRODUCT_VIDEO_MAX_MB`) object, to keep memory
 * use flat regardless of file size.
 */
const VIDEO_PROBE_BYTES = 256 * 1024;

/**
 * S3-compatible adapter for the existing SeaweedFS media bucket. This is
 * the sole provider for new and existing remote media.
 *
 * All secrets/config come from environment variables:
 *  - `SEAWEEDFS_ENDPOINT` — base URL of the S3 gateway (e.g. http://seaweedfs:8333)
 *  - `SEAWEEDFS_BUCKET` — bucket product media is stored under
 *  - `SEAWEEDFS_ACCESS_KEY` / `SEAWEEDFS_SECRET_KEY` — S3 credentials
 *  - `SEAWEEDFS_REGION` — optional, defaults to "us-east-1" (SeaweedFS
 *    ignores region but the SDK requires one)
 *  - `SEAWEEDFS_PUBLIC_URL` — optional base URL product.mapper.ts builds
 *    delivery URLs from (e.g. a CDN/reverse proxy in front of the gateway);
 *    falls back to `${SEAWEEDFS_ENDPOINT}/${SEAWEEDFS_BUCKET}` when unset.
 *  - `SEAWEEDFS_PUBLIC_UPLOAD_URL` — optional base URL the *browser* POSTs
 *    signed uploads to, when it differs from `SEAWEEDFS_ENDPOINT`.
 *    `SEAWEEDFS_ENDPOINT` is what the API server itself talks to (e.g.
 *    `http://127.0.0.1:8333` on the same VPS as the gateway) and is what
 *    every signature is computed against — SigV4 POST-policy signatures
 *    only cover the policy document (bucket/key/size/content-type
 *    conditions), not the request host or path prefix, so the `url` field
 *    returned to the browser can safely point somewhere else without
 *    invalidating the signature. Set this to the public HTTPS origin in
 *    front of the gateway whenever the gateway itself is bound to a
 *    loopback/internal address the browser can't reach directly — this
 *    can be a dedicated host (`https://media.example.com`) or a path
 *    prefix on an existing one reused via a reverse proxy (e.g.
 *    `https://api.example.com/storage`, reverse-proxied to the gateway
 *    with that prefix stripped); both forms just get the signed URL's own
 *    `/<bucket>` path appended. Falls back to `SEAWEEDFS_ENDPOINT` when
 *    unset (same-host deployments only).
 *
 * Operational requirement this adapter cannot configure itself: the
 * reverse proxy (or bucket, if it terminates TLS itself) in front of the
 * gateway must allow `POST` (and the `Content-Type`/form-field headers it
 * sends, plus the `OPTIONS` preflight) from the admin app's origin, or the
 * browser's direct upload in `createSignedUpload`'s flow will be blocked
 * by CORS before it ever reaches the storage gateway.
 *
 * The S3 protocol has no asset-inspection API, so
 * `verifyMedia` can't ask the provider "is this really an image/video" —
 * it has to decode that itself from the actual stored bytes. It never
 * trusts the client-supplied `Content-Type` field alone (that's only a
 * POST-policy upload condition, trivially spoofable — a client can label
 * arbitrary bytes `image/png`): it re-derives the real format from
 * magic-byte signatures (`media-signature.ts` — dependency-free PNG/
 * JPEG/WebP header parsing and MP4/WebM container-structure checks,
 * the same approach used for the equivalent S3 adapter prototype this
 * was audited against). Reads are bounded (a full image, capped at
 * `mediaLimits().image`; only small head/tail slices of a video, never
 * the whole object) to keep memory flat on a small VPS regardless of
 * file size.
 */
@Injectable()
export class SeaweedfsStorageService implements MediaStorageService {
  private client: S3Client | undefined;
  private bucket = "";

  constructor(private readonly config: ConfigService) {}

  private ensureConfigured(): S3Client {
    if (this.client) return this.client;
    const endpoint = this.config.get<string>("SEAWEEDFS_ENDPOINT");
    const bucket = this.config.get<string>("SEAWEEDFS_BUCKET");
    const accessKeyId = this.config.get<string>("SEAWEEDFS_ACCESS_KEY");
    const secretAccessKey = this.config.get<string>("SEAWEEDFS_SECRET_KEY");
    if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
      new Logger(SeaweedfsStorageService.name).error(
        "Media storage configuration missing: set SEAWEEDFS_ENDPOINT, SEAWEEDFS_BUCKET, SEAWEEDFS_ACCESS_KEY and SEAWEEDFS_SECRET_KEY on the API runtime.",
      );
      throw new ServiceUnavailableException({
        code: "media_storage_unavailable",
        message:
          "فضای بارگذاری آماده نیست. با پشتیبانی تماس بگیرید و دوباره تلاش کنید.",
      });
    }
    this.bucket = bucket;
    this.client = new S3Client({
      endpoint,
      region: this.config.get<string>("SEAWEEDFS_REGION") || "us-east-1",
      forcePathStyle: true,
      credentials: { accessKeyId, secretAccessKey },
    });
    return this.client;
  }

  /**
   * Presigned S3 POST policy scoped to `folder`, mirroring the shape of
   * the media storage contract (callers get
   * back everything needed for a direct browser → storage upload). The
   * object key is minted here — not by the browser — since the S3 POST
   * policy must name an exact key (or prefix) up front.
   *
   * S3's POST policy rejects any form field the browser sends that isn't
   * covered by a `Conditions` entry — so the `Content-Type` condition
   * below is unconditional (not gated on `restricted`, unlike provider-specific upload restrictions): the admin client always needs to be able to send
   * the file's real `Content-Type` field for SeaweedFS to store it, and
   * `verifyMedia` below depends on that stored value for its own check.
   * `restricted` has no effect here; it's kept only so the interface
   * matches the media storage interface.
   */
  async createSignedUpload(folder: string, kind: "image" | "video" = "image") {
    const client = this.ensureConfigured();
    const objectKey = `${folder}/${randomBytes(16).toString("hex")}`;
    const limits = mediaLimits();
    // The monorepo's root development dependency can hoist an older S3Client
    // declaration beside this API workspace. At runtime the client remains
    // the same AWS SDK object; narrow the type boundary here so compatible
    // SDK minor versions do not make an otherwise valid presign call fail
    // TypeScript due to duplicate generated service unions.
    const { url, fields } = await createPresignedPost(
      client as unknown as Parameters<typeof createPresignedPost>[0],
      {
        Bucket: this.bucket,
        Key: objectKey,
        Expires: UPLOAD_EXPIRES_SECONDS,
        Conditions: [
          ["content-length-range", 1, limits[kind]],
          ["starts-with", "$Content-Type", `${kind}/`],
        ],
      },
    );
    return {
      provider: "seaweedfs" as const,
      url: this.publicUploadUrl(url),
      fields,
      objectKey,
      resourceType: kind,
      limits,
    };
  }

  /**
   * Rewrites the signed POST's host from the internal endpoint the API
   * server signed against to the public-facing one the browser can
   * actually reach, when `SEAWEEDFS_PUBLIC_UPLOAD_URL` is set. Safe
   * because the signature only covers the policy document, not the
   * request host — see the class doc comment.
   */
  private publicUploadUrl(signedUrl: string): string {
    const publicBase = (
      this.config.get<string>("SEAWEEDFS_PUBLIC_UPLOAD_URL") ?? ""
    ).trim();
    if (!publicBase) return signedUrl;
    const path = new URL(signedUrl).pathname;
    return `${publicBase.replace(/\/$/, "")}${path}`;
  }

  /**
   * Confirms the object exists, is within size limits, and is genuinely
   * decodable media of the claimed `kind` — derived from the real bytes
   * (see the class doc comment), never from the client-supplied
   * `Content-Type`. Deletes the object before rejecting it, so an
   * invalid upload doesn't linger.
   */
  async verifyMedia(objectKey: string, kind: "image" | "video") {
    const client = this.ensureConfigured();
    let head;
    try {
      head = await client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: objectKey }),
      );
    } catch (error) {
      if (error instanceof NotFound) {
        throw new BadRequestException("فایل پیدا نشد. دوباره بارگذاری کنید.");
      }
      throw new ServiceUnavailableException(
        "بررسی فایل ممکن نشد. دوباره تلاش کنید.",
      );
    }
    const size = head.ContentLength ?? 0;
    try {
      validateMediaSize(size, kind);
    } catch (error) {
      await this.destroy(objectKey).catch(() => {});
      throw error;
    }

    if (kind === "image") {
      const bytes = await this.getObjectRange(objectKey, 0, size - 1);
      const signature = sniffImage(bytes);
      if (!signature || signature.width <= 0 || signature.height <= 0) {
        await this.destroy(objectKey).catch(() => {});
        throw new BadRequestException(
          "محتوای فایل معتبر نیست. تصویر JPEG، PNG یا WebP انتخاب کنید.",
        );
      }
    } else {
      const head0 = await this.getObjectRange(
        objectKey,
        0,
        Math.min(size, VIDEO_PROBE_BYTES) - 1,
      );
      let valid = looksLikeWebm(head0);
      if (!valid) {
        if (size > VIDEO_PROBE_BYTES) {
          const tail = await this.getObjectRange(
            objectKey,
            Math.max(0, size - VIDEO_PROBE_BYTES),
            size - 1,
          );
          valid = looksLikeMp4(head0, tail);
        } else {
          valid = looksLikeMp4(head0);
        }
      }
      if (!valid) {
        await this.destroy(objectKey).catch(() => {});
        throw new BadRequestException(
          "محتوای فایل معتبر نیست. ویدیوی MP4 یا WebM انتخاب کنید.",
        );
      }
    }

    return {
      objectKey,
      storage:
        kind === "video"
          ? ("seaweedfs_video" as const)
          : ("seaweedfs" as const),
    };
  }

  /** Delete is naturally idempotent on S3 — a missing key is not an error. */
  async destroy(objectKey: string) {
    const client = this.ensureConfigured();
    await client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: objectKey }),
    );
  }

  /**
   * Reads an inclusive byte range. Does not simply trust that the
   * backend honored the `Range` header — a non-compliant or adversarial
   * response that returns more than requested aborts rather than
   * buffering unboundedly, since the whole point of ranging video reads
   * is to never pull a large file fully into memory.
   */
  private async getObjectRange(objectKey: string, start: number, end: number) {
    const client = this.ensureConfigured();
    const budget = end - start + 1;
    try {
      const result = await client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: objectKey,
          Range: `bytes=${start}-${end}`,
        }),
      );
      const body = result.Body;
      if (!body) throw new Error("empty body");
      const chunks: Buffer[] = [];
      let total = 0;
      for await (const chunk of body as AsyncIterable<Uint8Array>) {
        total += chunk.length;
        if (total > budget) {
          (body as { destroy?: () => void }).destroy?.();
          throw new Error("range response exceeded requested byte budget");
        }
        chunks.push(Buffer.from(chunk));
      }
      return Buffer.concat(chunks);
    } catch {
      throw new ServiceUnavailableException(
        "بررسی فایل ممکن نشد. دوباره تلاش کنید.",
      );
    }
  }
}
