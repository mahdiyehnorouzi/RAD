import type { MakingCommission } from "@/components/making/type";
import { workshopBucket } from "@/lib/making";

export function groupWorkshopCommissions(commissions: MakingCommission[]) {
  const needs: MakingCommission[] = [];
  const waiting: MakingCommission[] = [];
  const payment: MakingCommission[] = [];
  const rest: MakingCommission[] = [];
  const archive: MakingCommission[] = [];
  for (const item of commissions) {
    const phase = item.lifecycle?.phase;
    const bucket = workshopBucket(item);
    if (
      phase === "delivered" ||
      phase === "declined" ||
      phase === "cancelled" ||
      (!phase && bucket === "archive")
    ) {
      archive.push(item);
    } else if (
      phase === "deposit" &&
      item.lifecycle?.depositStatus !== "verified"
    ) {
      payment.push(item);
    } else if (
      phase === "balance" &&
      item.lifecycle?.balanceStatus !== "verified"
    ) {
      payment.push(item);
    } else if (
      phase === "making" ||
      phase === "fulfillment" ||
      (phase === "deposit" && item.lifecycle?.depositStatus === "verified")
    ) {
      rest.push(item);
    } else if (bucket === "needs_artist") {
      needs.push(item);
    } else if (bucket === "waiting_customer") {
      waiting.push(item);
    } else {
      rest.push(item);
    }
  }
  return { needs, waiting, payment, rest, archive };
}
