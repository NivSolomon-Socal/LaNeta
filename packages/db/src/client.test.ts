import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { createPrismaClient } from "./index";
import { testDatabaseUrl } from "./test/test-db-url";

// globalSetup has already applied the migrations to this database.
const db = createPrismaClient(testDatabaseUrl());

afterAll(async () => {
  await db.$disconnect();
});

describe("@laneta/db", () => {
  it("connects to Postgres", async () => {
    const rows = await db.$queryRaw<{ ok: number }[]>`SELECT 1 AS ok`;
    expect(rows[0]?.ok).toBe(1);
  });

  it("creates, reads and deletes a User", async () => {
    const clerkId = `test_${randomUUID()}`;
    const email = `${clerkId}@example.com`;

    const created = await db.user.create({ data: { clerkId, email } });
    try {
      expect(created.id).toBeTruthy();
      expect(created.role).toBe("user");
      expect(created.signupMethod).toBe("email");

      const found = await db.user.findUnique({ where: { clerkId } });
      expect(found?.email).toBe(email);
    } finally {
      await db.user.delete({ where: { id: created.id } });
    }

    expect(await db.user.findUnique({ where: { clerkId } })).toBeNull();
  });
});
