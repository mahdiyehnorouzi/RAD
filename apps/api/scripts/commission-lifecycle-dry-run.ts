import "reflect-metadata";
import {
  cleanDatabaseUrl,
  createAppDataSource,
} from "../src/database/data-source";
import { buildLegacyCommissionReconciliationReport } from "../src/commissions/commission-lifecycle";

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl?.trim()) {
    throw new Error(
      "Set DATABASE_URL explicitly; this report never uses a default database.",
    );
  }
  const dataSource = createAppDataSource({
    url: cleanDatabaseUrl(databaseUrl),
    synchronize: false,
    logging: false,
  });
  await dataSource.initialize();
  const runner = dataSource.createQueryRunner();
  await runner.connect();
  try {
    await runner.startTransaction("REPEATABLE READ");
    await runner.query("SET TRANSACTION READ ONLY");
    const rows: Array<{ id: string; payload: unknown }> = await runner.query(
      `SELECT "id", "payload" FROM "Commission" ORDER BY "id"`,
    );
    process.stdout.write(
      `${JSON.stringify(buildLegacyCommissionReconciliationReport(rows), null, 2)}\n`,
    );
    await runner.commitTransaction();
  } catch (error) {
    await runner.rollbackTransaction();
    throw error;
  } finally {
    await runner.release();
    await dataSource.destroy();
  }
}

void main();
