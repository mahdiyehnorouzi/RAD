import { Client } from "pg";
import { expect } from "@playwright/test";

export async function notificationTemplates(
  databaseUrl: string,
  commissionId: string,
  templateKey: string,
) {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const result = await client.query<{
      recipientRole: string;
      dedupKey: string;
      status: string;
    }>(
      `SELECT "recipientRole", "dedupKey", status FROM "CommissionNotification" WHERE "commissionId"=$1 AND "templateKey"=$2`,
      [commissionId, templateKey],
    );
    return result.rows;
  } finally {
    await client.end();
  }
}

export async function expectNotification(
  databaseUrl: string,
  commissionId: string,
  templateKey: string,
  role: string,
) {
  const rows = await notificationTemplates(
    databaseUrl,
    commissionId,
    templateKey,
  );
  const matched = rows.filter((row) => row.recipientRole === role);
  expect(matched.length).toBeGreaterThan(0);
  expect(new Set(matched.map((row) => row.dedupKey)).size).toBe(matched.length);
}

export async function expectNoNotification(
  databaseUrl: string,
  commissionId: string,
  templateKey: string,
) {
  const rows = await notificationTemplates(
    databaseUrl,
    commissionId,
    templateKey,
  );
  expect(rows).toEqual([]);
}
