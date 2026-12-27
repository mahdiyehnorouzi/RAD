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
      templateVersion: number;
      variables: Record<string, string>;
    }>(
      `SELECT "recipientRole", "dedupKey", status, "templateVersion", variables FROM "CommissionNotification" WHERE "commissionId"=$1 AND "templateKey"=$2`,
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
  for (const row of matched) {
    expect(row.templateVersion).toBe(2);
    expect(row.variables).toEqual({ orderCode: commissionId });
  }
  expect(new Set(matched.map((row) => row.dedupKey)).size).toBe(matched.length);
}

export async function expectNoNotification(
  databaseUrl: string,
  commissionId: string,
  templateKey: string,
  role?: string,
) {
  const rows = await notificationTemplates(
    databaseUrl,
    commissionId,
    templateKey,
  );
  expect(
    role ? rows.filter((row) => row.recipientRole === role) : rows,
  ).toEqual([]);
}
