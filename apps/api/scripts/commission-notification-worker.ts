import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "../src/app.module";
import { CommissionNotificationsService } from "../src/commission-notifications/commission-notifications.service";

/**
 * Separate process from the API web server. SIGINT and SIGTERM finish the
 * current batch and close the application context. RAD_COMMISSION_SMS_MODE=off
 * leaves persisted rows pending and does not call the provider.
 */
const intervalMs = Number(
  process.env.RAD_COMMISSION_SMS_WORKER_INTERVAL_MS ?? 15000,
);

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ["error", "warn", "log"],
  });
  const notifications = app.get(CommissionNotificationsService);
  let stopped = false;
  const stop = () => {
    stopped = true;
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  while (!stopped) {
    await notifications.evaluateSlas();
    await notifications.processBatch();
    const started = Date.now();
    while (!stopped && Date.now() - started < intervalMs) {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  await app.close();
}

void main();
