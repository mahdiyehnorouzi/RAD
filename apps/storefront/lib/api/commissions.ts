import type {
  CommissionCommandInput,
  CommissionCommandResult,
  CommissionNegotiationCommand,
  PolicyVersions,
} from "@rad/types";
import type { MakingBrief, MakingCommission } from "@/components/making/type";
import type { LocaleCopy } from "@/types/locale";
import { api } from "./client";

/** A message append, always via the lock-protected endpoint - never the whole-payload save. */
type CommissionMessageInput = {
  body: LocaleCopy;
  internal?: boolean;
  operationId?: string;
};

/** Sketch plus the studio's four reference photos, each pre-compressed under the slim limit. */
export const COMMISSION_UPLOAD_IMAGES = 5;

/** Drop heavy data-URLs so commission POSTs finish before the API timeout. */
export function slimCommissionBrief(
  brief: MakingBrief,
  maxImages = 2,
): MakingBrief {
  const slimImage = (value?: string) =>
    value && value.startsWith("data:") && value.length > 120_000
      ? undefined
      : value;
  const images = (brief.images ?? [])
    .map(slimImage)
    .filter((item): item is string => Boolean(item))
    .slice(0, maxImages);
  return {
    ...brief,
    image: slimImage(brief.image) ?? images[0],
    images,
    sketch: slimImage(brief.sketch),
  };
}

export async function fetchMyCommissions() {
  return api<MakingCommission[]>("/commissions", {
    timeoutMs: 12_000,
    cache: "no-store",
  });
}

export async function fetchWorkshopCommissions() {
  return api<MakingCommission[]>("/commissions/workshop", {
    timeoutMs: 12_000,
    cache: "no-store",
  });
}

export async function fetchWorkshopCommission(id: string) {
  return api<MakingCommission>(`/commissions/workshop/${id}`, {
    cache: "no-store",
  });
}

export async function fetchCommission(id: string) {
  return api<MakingCommission>(`/commissions/${id}`, { cache: "no-store" });
}

export async function executeCommissionCommand(
  id: string,
  input: {
    operationId: string;
    expectedRevision: number;
    command: CommissionCommandInput;
  },
) {
  return api<CommissionCommandResult>(`/commissions/${id}/commands`, {
    method: "POST",
    body: JSON.stringify({
      operationId: input.operationId,
      expectedRevision: input.expectedRevision,
      type: input.command.type,
      data: Object.fromEntries(
        Object.entries(input.command).filter(([key]) => key !== "type"),
      ),
    }),
  });
}

export async function executeCommissionNegotiation(
  id: string,
  input: {
    operationId: string;
    expectedRevision: number;
    command: CommissionNegotiationCommand;
  },
) {
  return api(`/commissions/${id}/negotiation`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function createCommission(input: {
  operationId?: string;
  customerName: string;
  brief: MakingBrief;
  title?: LocaleCopy;
  acceptedPolicies?: PolicyVersions;
}) {
  return api<MakingCommission>("/commissions", {
    method: "POST",
    timeoutMs: 25_000,
    body: JSON.stringify({
      ...input,
      brief: slimCommissionBrief(input.brief, COMMISSION_UPLOAD_IMAGES),
    }),
  });
}

export type CommissionPaymentSummary = {
  financial: import("@rad/types").CommissionFinancialSummary | null;
  settlementRequested: boolean;
  onlinePaymentEnabled?: boolean;
  receipts: Array<{
    id: string;
    kind: "deposit" | "balance";
    amountToman: number;
    status: "pending_review" | "verified" | "rejected";
    submittedAt: string | number;
    rejectionReason: LocaleCopy | null;
    receipt: string;
  }>;
  attempts: Array<{
    id: string;
    kind: "deposit" | "balance";
    method: "zarinpal" | "card_to_card";
    amountToman: number;
    status: string;
    createdAt: string;
    updatedAt: string;
  }>;
  events: Array<{
    id: string;
    eventType: string;
    kind: string;
    amountToman: number;
    providerReference: string | null;
    createdAt: string;
  }>;
  refunds: Array<{
    id: string;
    amountToman: number;
    reason: string;
    status: string;
    reviewReason?: string | null;
    paymentEventId?: string;
    reviewedBy?: string | null;
    providerReference?: string | null;
    createdAt?: string;
    updatedAt?: string;
  }>;
};

export async function fetchCommissionPaymentSummary(id: string) {
  return api<CommissionPaymentSummary>(`/commissions/${id}/payments`, {
    cache: "no-store",
  });
}

export async function fetchCommissionPaymentInstructions(id: string) {
  return api<{
    cardNumber: string;
    accountHolder: string;
    bankName: string | null;
    instructions: LocaleCopy;
  }>(`/commissions/${id}/payment-instructions`, { cache: "no-store" });
}

export async function startCommissionPayment(
  id: string,
  input: {
    operationId: string;
    expectedRevision: number;
    kind: "deposit" | "balance";
    method: "zarinpal" | "card_to_card";
  },
) {
  return api<{
    attemptId: string;
    status: string;
    amountToman: number;
    redirectUrl?: string;
    message?: string;
    instructions?: {
      cardNumber: string;
      accountHolder: string;
      bankName: string | null;
      instructions: LocaleCopy;
    };
  }>(`/commissions/${id}/payments/start`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function requestCommissionSettlement(
  id: string,
  input: { operationId: string; expectedRevision: number },
) {
  return api(`/commissions/${id}/settlement/request`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function submitCommissionPaymentEvidence(
  id: string,
  input: {
    operationId: string;
    expectedRevision: number;
    kind: "deposit" | "balance";
    paymentAttemptId: string;
    submittedAmountToman: number;
    bankReference: string;
    transferDate: string;
    receiptAttachmentId: string;
  },
) {
  return api(`/commissions/${id}/payment-evidence`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function saveCommission(id: string, payload: MakingCommission) {
  return api<MakingCommission>(`/commissions/${id}`, {
    method: "PUT",
    body: JSON.stringify({ payload }),
  });
}

export async function saveWorkshopCommission(
  id: string,
  payload: MakingCommission,
) {
  return api<MakingCommission>(`/commissions/workshop/${id}`, {
    method: "PUT",
    body: JSON.stringify({ payload }),
  });
}

/**
 * Appends a customer message through the dedicated, lock-protected
 * endpoint - never through `saveCommission`'s whole-payload PUT, which
 * silently drops any `messages` the client sends (by design: a brief save
 * must never let a client write workflow/conversation state).
 */
export async function addCommissionMessage(
  id: string,
  input: CommissionMessageInput,
) {
  return api<MakingCommission>(`/commissions/${id}/messages`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/**
 * Appends an artist/maker message through the dedicated, lock-protected
 * workshop endpoint - never through `saveWorkshopCommission`'s
 * whole-payload PUT, which can overwrite a message someone else added
 * (customer, or the admin dashboard) after this client's local snapshot.
 */
export async function addWorkshopCommissionMessage(
  id: string,
  input: CommissionMessageInput,
) {
  return api<MakingCommission>(`/commissions/workshop/${id}/messages`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

type CommissionAttachmentRef = {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  mediaKind: "image" | "audio" | "document";
  downloadPath: string;
};

type SignedCommissionUpload = {
  attachmentId: string;
  url: string;
  fields: Record<string, string>;
};

/** Upload bytes only to a short-lived, DB-owned private commission intent. */
export async function uploadCommissionAttachment(
  commissionId: string,
  file: File,
  onProgress: (percent: number) => void,
  signal?: AbortSignal,
  purpose:
    | "conversation"
    | "payment_receipt"
    | "refund_evidence"
    | "production_media"
    | "dispute_evidence" = "conversation",
) {
  const signed = await api<SignedCommissionUpload>(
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
    const request = new XMLHttpRequest();
    const form = new FormData();
    for (const [name, value] of Object.entries(signed.fields))
      form.append(name, value);
    // Older API deployments signed the MIME constraint without returning
    // its form field. Keep the rollout compatible without duplicating it.
    if (!form.has("Content-Type")) form.append("Content-Type", file.type);
    form.append("file", file);
    request.open("POST", signed.url);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable)
        onProgress(Math.round((event.loaded / event.total) * 100));
    };
    request.onload = () =>
      request.status >= 200 && request.status < 300
        ? resolve()
        : reject(new Error("بارگذاری فایل ناموفق بود. دوباره تلاش کنید."));
    request.onerror = () =>
      reject(new Error("ارتباط با فضای بارگذاری برقرار نشد."));
    request.onabort = () =>
      reject(new DOMException("Upload canceled", "AbortError"));
    signal?.addEventListener("abort", () => request.abort(), { once: true });
    request.send(form);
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

export async function linkCommissionAttachments(
  commissionId: string,
  messageId: string,
  attachmentIds: string[],
) {
  return api<CommissionAttachmentRef[]>(
    `/commissions/${commissionId}/messages/${encodeURIComponent(messageId)}/attachments`,
    {
      method: "POST",
      body: JSON.stringify({ messageId, attachmentIds }),
    },
  );
}
