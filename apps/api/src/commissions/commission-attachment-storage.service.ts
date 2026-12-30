import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { createPresignedPost } from "@aws-sdk/s3-presigned-post";
import { randomUUID } from "node:crypto";
import { createHash } from "node:crypto";
import { sniffImage } from "../storage/media-signature";

export type CommissionMediaKind = "image" | "audio" | "document";
export const COMMISSION_MEDIA_TYPES: Record<
  CommissionMediaKind,
  Record<string, number>
> = {
  image: {
    "image/jpeg": 10 * 1024 * 1024,
    "image/png": 10 * 1024 * 1024,
    "image/webp": 10 * 1024 * 1024,
  },
  audio: {
    "audio/webm": 25 * 1024 * 1024,
    "audio/wav": 25 * 1024 * 1024,
    "audio/mpeg": 25 * 1024 * 1024,
    "audio/mp4": 25 * 1024 * 1024,
    "audio/ogg": 25 * 1024 * 1024,
  },
  document: {
    "application/pdf": 10 * 1024 * 1024,
    "text/plain": 2 * 1024 * 1024,
  },
};
const MAX_READ = 25 * 1024 * 1024;

/** Private bucket adapter. This deliberately refuses to use the public catalog bucket. */
@Injectable()
export class CommissionAttachmentStorageService {
  private client?: S3Client;
  private bucket = "";
  constructor(private readonly config: ConfigService) {}
  private configured() {
    if (this.client) return this.client;
    const endpoint = this.config.get<string>("SEAWEEDFS_ENDPOINT");
    const bucket = this.config.get<string>("COMMISSION_MEDIA_BUCKET");
    const publicBucket = this.config.get<string>("SEAWEEDFS_BUCKET");
    const accessKeyId = this.config.get<string>("SEAWEEDFS_ACCESS_KEY");
    const secretAccessKey = this.config.get<string>("SEAWEEDFS_SECRET_KEY");
    if (
      !endpoint ||
      !bucket ||
      !accessKeyId ||
      !secretAccessKey ||
      bucket === publicBucket
    ) {
      throw new ServiceUnavailableException(
        "فضای خصوصی فایل‌های سفارش آماده نیست.",
      );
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
  async signUpload(id: string, mimeType: string, sizeBytes: number) {
    const kind = Object.entries(COMMISSION_MEDIA_TYPES).find(
      ([, types]) => mimeType in types,
    )?.[0] as CommissionMediaKind | undefined;
    if (
      !kind ||
      !Number.isSafeInteger(sizeBytes) ||
      sizeBytes < 1 ||
      sizeBytes > COMMISSION_MEDIA_TYPES[kind][mimeType]!
    )
      throw new BadRequestException("نوع یا اندازه فایل مجاز نیست.");
    const key = `commission-private/${id}/${randomUUID()}`;
    const result = await createPresignedPost(this.configured() as never, {
      Bucket: this.bucket,
      Key: key,
      Expires: 300,
      // A multipart file part's MIME is not the POST policy form field.
      // Return the exact signed field so both browser clients include it.
      Fields: { "Content-Type": mimeType },
      Conditions: [
        ["content-length-range", 1, COMMISSION_MEDIA_TYPES[kind][mimeType]!],
        ["eq", "$Content-Type", mimeType],
      ],
    });
    const external = this.config
      .get<string>("COMMISSION_MEDIA_UPLOAD_URL")
      ?.trim();
    const url = external
      ? `${external.replace(/\/$/, "")}${new URL(result.url).pathname}`
      : result.url;
    return { url, fields: result.fields, objectKey: key, kind };
  }
  async verify(key: string, mimeType: string, expectedSize: number) {
    const kind = Object.entries(COMMISSION_MEDIA_TYPES).find(
      ([, types]) => mimeType in types,
    )?.[0] as CommissionMediaKind | undefined;
    if (!kind || !key.startsWith("commission-private/") || key.includes(".."))
      throw new BadRequestException("بارگذاری معتبر نیست.");
    const client = this.configured();
    const head = await client
      .send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }))
      .catch(() => {
        throw new BadRequestException("فایل بارگذاری‌شده پیدا نشد.");
      });
    const size = head.ContentLength ?? 0;
    if (
      !size ||
      size !== expectedSize ||
      size > COMMISSION_MEDIA_TYPES[kind][mimeType]!
    ) {
      await this.delete(key);
      throw new BadRequestException(
        "اندازه فایل با اطلاعات بارگذاری سازگار نیست.",
      );
    }
    const result = await client.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: key }),
    );
    if (!result.Body)
      throw new BadRequestException("محتوای فایل قابل خواندن نیست.");
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of result.Body as AsyncIterable<Uint8Array>) {
      total += chunk.byteLength;
      if (total > MAX_READ) {
        (result.Body as { destroy?: () => void }).destroy?.();
        await this.delete(key);
        throw new BadRequestException("اندازه فایل مجاز نیست.");
      }
      chunks.push(Buffer.from(chunk));
    }
    const bytes = Buffer.concat(chunks);
    const image = kind === "image" ? sniffImage(bytes) : null;
    const valid =
      kind === "image"
        ? image?.format ===
          (
            {
              "image/jpeg": "jpeg",
              "image/png": "png",
              "image/webp": "webp",
            } as const
          )[mimeType as "image/jpeg" | "image/png" | "image/webp"]
        : kind === "document"
          ? mimeType === "application/pdf"
            ? bytes.subarray(0, 5).toString("ascii") === "%PDF-"
            : !bytes.includes(0)
          : this.audioSignature(bytes, mimeType);
    if (!valid) {
      await this.delete(key);
      throw new BadRequestException(
        "محتوای فایل با نوع اعلام‌شده مطابقت ندارد.",
      );
    }
    return {
      size,
      kind,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    };
  }
  private audioSignature(b: Buffer, mime: string) {
    if (mime === "audio/webm")
      return (
        b.length >= 4 &&
        b.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))
      );
    if (mime === "audio/wav")
      return (
        b.length >= 12 &&
        b.toString("ascii", 0, 4) === "RIFF" &&
        b.toString("ascii", 8, 12) === "WAVE"
      );
    if (mime === "audio/mpeg")
      return (
        b.length > 3 &&
        (b.toString("ascii", 0, 3) === "ID3" ||
          (b[0] === 0xff && (b[1]! & 0xe0) === 0xe0))
      );
    if (mime === "audio/mp4")
      return b.length >= 12 && b.toString("ascii", 4, 8) === "ftyp";
    return (
      mime === "audio/ogg" &&
      b.length >= 4 &&
      b.toString("ascii", 0, 4) === "OggS"
    );
  }
  async open(key: string) {
    if (!key.startsWith("commission-private/"))
      throw new BadRequestException("فایل معتبر نیست.");
    const object = await this.configured().send(
      new GetObjectCommand({ Bucket: this.bucket, Key: key }),
    );
    if (!object.Body) throw new BadRequestException("فایل پیدا نشد.");
    return object;
  }
  async delete(key: string) {
    await this.configured().send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
    );
  }
}
