import { api } from "./api";

type SignedAttachment = {
  attachmentId: string;
  url: string;
  fields: Record<string, string>;
};

/** Use the API-issued one-use intent, then require server byte-signature verification. */
export async function uploadCommissionConversationFile(
  commissionId: string,
  file: File,
  onProgress: (progress: number) => void,
  signal?: AbortSignal,
  purpose:
    | "conversation"
    | "payment_receipt"
    | "refund_evidence"
    | "production_media"
    | "dispute_evidence" = "conversation",
) {
  const signed = await api<SignedAttachment>(
    `/commissions/${commissionId}/attachments/sign`,
    {
      method: "POST",
      body: JSON.stringify({
        fileName: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        purpose,
      }),
    },
  );
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const data = new FormData();
    Object.entries(signed.fields).forEach(([name, value]) =>
      data.append(name, value),
    );
    // Older API deployments signed the MIME constraint without returning
    // its form field. Keep the rollout compatible without duplicating it.
    if (!data.has("Content-Type")) data.append("Content-Type", file.type);
    data.append("file", file);
    xhr.open("POST", signed.url);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable)
        onProgress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300
        ? resolve()
        : reject(new Error("بارگذاری فایل ناموفق بود. دوباره تلاش کنید."));
    xhr.onerror = () =>
      reject(new Error("ارتباط با فضای بارگذاری برقرار نشد."));
    xhr.onabort = () =>
      reject(new DOMException("Upload canceled", "AbortError"));
    signal?.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(data);
  });
  const verified = await api<{ id: string }>(
    `/commissions/${commissionId}/attachments/verify`,
    {
      method: "POST",
      body: JSON.stringify({ attachmentId: signed.attachmentId }),
    },
  );
  return verified.id;
}
