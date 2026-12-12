import { Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { templateByKey } from "./const/templates";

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

  private bodyId(templateKey: string) {
    const raw = this.config.get<string>("RAD_COMMISSION_SMS_TEMPLATES");
    if (!raw?.trim()) return undefined;
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const value = parsed[templateKey];
      return typeof value === "string" && /^[1-9]\d{0,17}$/.test(value)
        ? value
        : undefined;
    } catch {
      return undefined;
    }
  }

  async send(input: {
    to: string;
    templateKey: string;
    variables: string[];
    financial: boolean;
  }): Promise<SmsSendResult> {
    const bodyId = this.bodyId(input.templateKey);
    if (!bodyId)
      return { outcome: "permanent", category: "template_unconfigured" };
    const username = this.config.get<string>("MELIPAYAMAK_USERNAME")?.trim();
    const password = this.config.get<string>("MELIPAYAMAK_PASSWORD")?.trim();
    if (!username || !password)
      return { outcome: "permanent", category: "provider_unconfigured" };
    const template = templateByKey(input.templateKey);
    if (!template)
      return { outcome: "permanent", category: "template_unknown" };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(BASE_SERVICE_NUMBER_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username,
          password,
          to: input.to,
          bodyId: Number(bodyId),
          text: input.variables.join(";"),
        }),
        signal: controller.signal,
      });
      const payload = (await response.json().catch(() => null)) as Record<
        string,
        unknown
      > | null;
      if (!response.ok) {
        return {
          outcome: response.status >= 500 ? "transient" : "permanent",
          category: response.status >= 500 ? "http_5xx" : "provider_rejected",
        };
      }
      const ret = Number(payload?.RetStatus ?? payload?.retStatus);
      const receipt = String(payload?.Value ?? payload?.value ?? "").trim();
      if (ret === 1 && /^\d+$/.test(receipt))
        return { outcome: "submitted", reference: receipt };
      return { outcome: "permanent", category: "provider_rejected" };
    } catch (error) {
      const aborted = error instanceof Error && error.name === "AbortError";
      this.logger.warn(
        `Commission SMS request did not finish (${aborted ? "timeout" : "network"})`,
      );
      return {
        outcome: input.financial ? "ambiguous" : "transient",
        category: aborted ? "timeout" : "network",
      };
    } finally {
      clearTimeout(timer);
    }
  }
}
