import "reflect-metadata";
import { resolve } from "node:path";
import { Logger, Module } from "@nestjs/common";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { NestFactory } from "@nestjs/core";
import { TypeOrmModule } from "@nestjs/typeorm";
import { DataSource } from "typeorm";
import { typeOrmOptions, cleanDatabaseUrl } from "./database/data-source";
import { CommissionNotificationsService } from "./commission-notifications/commission-notifications.service";

/** The worker needs only config, the database and the outbox service.
 * Do not bootstrap AppModule: its inventory/catalog startup work belongs
 * to the HTTP API, not a second background process.
 */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: [
        resolve(__dirname, "../.env.local"),
        resolve(__dirname, "../.env"),
      ],
    }),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const url = config.get<string>("DATABASE_URL");
        if (!url?.trim()) throw new Error("Worker requires DATABASE_URL");
        return typeOrmOptions({
          url: cleanDatabaseUrl(url),
          synchronize: false,
        });
      },
    }),
  ],
  providers: [CommissionNotificationsService],
})
class CommissionNotificationWorkerModule {}

async function main() {
  const logger = new Logger("CommissionNotificationWorker");
  const intervalMs = Number(
    process.env.RAD_COMMISSION_SMS_WORKER_INTERVAL_MS ?? 15000,
  );
  if (!Number.isSafeInteger(intervalMs) || intervalMs <= 0)
    throw new Error("Invalid RAD_COMMISSION_SMS_WORKER_INTERVAL_MS");

  const app = await NestFactory.createApplicationContext(
    CommissionNotificationWorkerModule,
    { logger: ["error", "warn", "log"] },
  );
  let stopped = false;
  const stop = () => {
    stopped = true;
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    const notifications = app.get(CommissionNotificationsService);
    // Resolves the actual compiled DI graph and checks migration readiness
    // without evaluating SLAs, claiming outbox rows, or calling a provider.
    await app
      .get(DataSource)
      .query('SELECT 1 FROM "CommissionNotification" LIMIT 0');
    logger.log(`Outbox ready; mode=${notifications.mode()}`);
    if (
      notifications.mode() === "live" &&
      !(await notifications.checkLiveStaff())
    )
      throw new Error("Live SMS configuration incomplete");
    if (process.argv.includes("--check")) return;
    while (!stopped) {
      await notifications.evaluateSlas();
      await notifications.processBatch();
      await notifications.pollDeliveryStatuses();
      const started = Date.now();
      while (!stopped && Date.now() - started < intervalMs) {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    await app.close();
  }
}

void main().catch(() => {
  // Avoid printing credentials or customer information from a connection error.
  new Logger("CommissionNotificationWorker").error(
    "Worker stopped with an error",
  );
  process.exitCode = 1;
});
