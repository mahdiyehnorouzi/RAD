import { createServer, type Server } from "node:http";

/** Local S3-compatible test double for the dedicated private commission bucket. */
export class MockCommissionMediaStore {
  private server?: Server;
  private readonly objects = new Map<string, { bytes: Buffer; mime: string }>();
  port = 0;
  get baseUrl() {
    return `http://127.0.0.1:${this.port}`;
  }
  async start() {
    this.server = createServer((request, response) => {
      response.setHeader("Access-Control-Allow-Origin", "*");
      response.setHeader(
        "Access-Control-Allow-Methods",
        "POST, GET, HEAD, DELETE, OPTIONS",
      );
      response.setHeader("Access-Control-Allow-Headers", "*");
      if (request.method === "OPTIONS") {
        response.writeHead(204).end();
        return;
      }
      void this.handle(request, response).catch((error) => {
        response.writeHead(500).end(String(error));
      });
    });
    await new Promise<void>((resolve) =>
      this.server!.listen(0, "127.0.0.1", resolve),
    );
    const address = this.server.address();
    this.port = typeof address === "object" && address ? address.port : 0;
  }
  async stop() {
    await new Promise<void>(
      (resolve, reject) =>
        this.server?.close((error) => (error ? reject(error) : resolve())) ??
        resolve(),
    );
  }
  private async handle(
    request: import("node:http").IncomingMessage,
    response: import("node:http").ServerResponse,
  ) {
    const url = new URL(request.url ?? "/", this.baseUrl);
    const parts = url.pathname
      .split("/")
      .filter(Boolean)
      .map(decodeURIComponent);
    if (!parts.length) {
      response.writeHead(404).end();
      return;
    }
    if (request.method === "POST") {
      const body = await readBody(request, 30 * 1024 * 1024);
      const boundary = /boundary=(?:"([^"]+)"|([^;]+))/
        .exec(request.headers["content-type"] ?? "")
        ?.slice(1)
        .find(Boolean)
        ?.trim();
      if (!boundary) {
        response.writeHead(400).end();
        return;
      }
      const fields = parseMultipart(body, boundary);
      const key = fields.get("key")?.toString("utf8");
      // SeaweedFS checks the policy form field, not the file part header.
      const mime = fields.get("Content-Type")?.toString("utf8");
      const fileMime = fields.get("__file-mime")?.toString("utf8");
      if (!mime || mime !== fileMime) {
        response.writeHead(403).end("private upload MIME policy mismatch");
        return;
      }
      const file = fields.get("file");
      if (!key?.startsWith("commission-private/") || !mime || !file) {
        response.writeHead(400).end("invalid private upload form");
        return;
      }
      this.objects.set(`${parts[0]}:${key}`, { bytes: file, mime });
      response.writeHead(204).end();
      return;
    }
    const key = parts.slice(1).join("/");
    const objectKey = `${parts[0]}:${key}`;
    const object = this.objects.get(objectKey);
    if (request.method === "DELETE") {
      this.objects.delete(objectKey);
      response.writeHead(204).end();
      return;
    }
    if (!object) {
      response.writeHead(404).end();
      return;
    }
    response.setHeader("Content-Length", object.bytes.length);
    response.setHeader("Content-Type", object.mime);
    response.setHeader("ETag", '"e2e-private-media"');
    response.setHeader("Last-Modified", new Date().toUTCString());
    if (request.method === "HEAD") {
      response.writeHead(200).end();
      return;
    }
    if (request.method === "GET") {
      response.writeHead(200).end(object.bytes);
      return;
    }
    response.writeHead(405).end();
  }
}

async function readBody(
  request: import("node:http").IncomingMessage,
  maximum: number,
) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > maximum) throw new Error("mock storage upload too large");
    chunks.push(bytes);
  }
  return Buffer.concat(chunks);
}

function parseMultipart(body: Buffer, boundary: string) {
  const fields = new Map<string, Buffer>();
  const marker = Buffer.from(`--${boundary}`);
  let offset = body.indexOf(marker);
  while (offset >= 0) {
    const start = offset + marker.length + 2;
    const next = body.indexOf(marker, start);
    if (next < 0) break;
    let part = body.subarray(start, next);
    if (part.subarray(-2).toString() === "\r\n") part = part.subarray(0, -2);
    const separator = part.indexOf(Buffer.from("\r\n\r\n"));
    if (separator >= 0) {
      const headers = part.subarray(0, separator).toString("utf8");
      const name = /content-disposition:[^\r\n]*\bname="([^"]+)"/i.exec(
        headers,
      )?.[1];
      if (name) {
        fields.set(name, part.subarray(separator + 4));
        if (name === "file") {
          const mime = /^content-type:\s*([^\r\n]+)/im.exec(headers)?.[1];
          if (mime) fields.set("__file-mime", Buffer.from(mime.trim()));
        }
      }
    }
    offset = next;
  }
  return fields;
}
