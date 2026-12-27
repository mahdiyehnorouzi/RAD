import { Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  configuredPatterns,
  smsPattern,
  validOrderCode,
} from "./const/live-patterns";

const BASE_SERVICE_NUMBER_URL =
  "https://rest.payamak-panel.com/api/SendSMS/BaseServiceNumber";
const REQUEST_TIMEOUT_MS = 20_000;

export type SmsSendResult =
  | { outcome: "submitted"; reference: string }
  | { outcome: "transient"; category: string }
  | { outcome: "permanent"; category: string }
  | { outcome: "ambiguous"; category: string };

export interface CommissionSmsGateway {
  send(input: {
    to: string;
    templateKey: string;
    recipientRole: string;
    variables: string[];
    financial: boolean;
  }): Promise<SmsSendResult>;
}

type MemoryCall = { to: string; templateKey: string; variables: string[] };

/** Deterministic gateway for tests and isolated QA. It never calls the network. */
export class MemoryCommissionSmsGateway implements CommissionSmsGateway {
  readonly calls: MemoryCall[] = [];
  result: SmsSendResult = { outcome: "submitted", reference: "test-receipt" };

  async send(input: {
    to: string;
    templateKey: string;
    recipientRole: string;
    variables: string[];
    financial: boolean;
  }): Promise<SmsSendResult> {
    this.calls.push({
      to: input.to,
      templateKey: input.templateKey,
      variables: [...input.variables],
    });
    return this.result;
  }
}

/**
 * Pattern SMS for commissions. OTP stays on MelipayamakService.sendOtp.
 * If the provider accepts the request and the response is lost, the result
 * is ambiguous: Melipayamak's pattern API has no idempotency key here.
 */
export class MelipayamakCommissionSmsGateway implements CommissionSmsGateway {
  private readonly logger = new Logger(MelipayamakCommissionSmsGateway.name);

  constructor(private readonly config: ConfigService) {}

  private credentials() {
    const username = this.config.get<string>("MELIPAYAMAK_USERNAME")?.trim();
    const password = (
      this.config.get<string>("RAD_COMMISSION_SMS_API_KEY") ||
      this.config.get<string>("MELIPAYAMAK_PASSWORD")
    )?.trim();
    return username && password ? { username, password } : null;
  }

  /** REST documentation: Value=1 means delivered to handset. A pending
   * or unknown status is not delivery; explicit failure requires review.
   */
  async deliveryStatus(
    reference: string,
  ): Promise<"delivered" | "failed" | "pending"> {
    const credentials = this.credentials();
    if (!credentials || !/^\d{16,40}$/.test(reference)) return "pending";
    try {
      const response = await fetch(
        "https://rest.payamak-panel.com/api/SendSMS/GetDeliveries2",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...credentials, recID: reference }),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        },
      );
      if (!response.ok) return "pending";
      const payload = (await response.json()) as Record<string, unknown>;
      if (String(payload.RetStatus) !== "1") return "pending";
      const status = String(payload.Value);
      if (status === "1") return "delivered";
      if (["2", "3", "16", "35", "300", "500"].includes(status))
        return "failed";
      return "pending";
    } catch {
      return "pending";
    }
  }

  async send(input: {
    to: string;
    templateKey: string;
    recipientRole: string;
    variables: string[];
    financial: boolean;
  }): Promise<SmsSendResult> {
    const pattern = smsPattern(input.templateKey, input.recipientRole);
    if (!pattern) return { outcome: "permanent", category: "template_unknown" };
    const bodyId = configuredPatterns(
      this.config.get<string>("RAD_COMMISSION_SMS_TEMPLATES"),
    )?.[pattern];
    if (!bodyId)
      return { outcome: "permanent", category: "template_unconfigured" };
    const credentials = this.credentials();
    if (!credentials)
      return { outcome: "permanent", category: "provider_unconfigured" };
    if (input.variables.length !== 1 || !validOrderCode(input.variables[0]))
      return { outcome: "permanent", category: "invalid_order_code" };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(BASE_SERVICE_NUMBER_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...credentials,
          to: input.to,
          bodyId: Number(bodyId),
          text: input.variables[0],
        }),
        signal: controller.signal,
      });
      const payload = (await response.json().catch(() => null)) as Record<
        string,
        unknown
      > | null;
      if (!response.ok) {
        return {
          outcome: response.status >= 500 ? "ambiguous" : "permanent",
          category: response.status >= 500 ? "http_5xx" : "provider_rejected",
        };
      }
      const ret = String(payload?.RetStatus ?? payload?.retStatus ?? "");
      const receipt = payload?.Value ?? payload?.value;
      // The provider defines a successful receipt as more than 15 digits.
      // Keep it as a string to avoid losing precision in JavaScript.
      if (
        ret === "1" &&
        typeof receipt === "string" &&
        /^\d{16,40}$/.test(receipt)
      )
        return { outcome: "submitted", reference: receipt };
      if (
        !payload ||
        !ret ||
        (ret === "1" &&
          typeof receipt === "number" &&
          !Number.isSafeInteger(receipt))
      )
        return { outcome: "ambiguous", category: "invalid_provider_response" };
      return { outcome: "permanent", category: "provider_rejected" };
    } catch (error) {
      const aborted = error instanceof Error && error.name === "AbortError";
      this.logger.warn(
        `Commission SMS request did not finish (${aborted ? "timeout" : "network"})`,
      );
      return {
        outcome: "ambiguous",
        category: aborted ? "timeout" : "network",
      };
    } finally {
      clearTimeout(timer);
    }
  }
}
