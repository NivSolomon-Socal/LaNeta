import { afterEach, describe, expect, it } from "vitest";
import { prisma } from "@laneta/db";
import { userUpsert } from "../../src/middleware/userUpsert";
import { cleanupTestUsers } from "../helpers";

afterEach(cleanupTestUsers);

const TID = 900_000_010;

describe("userUpsert", () => {
  it("creates the user, then marks them as returning and refreshes their profile", async () => {
    await prisma.telegramUser.deleteMany({ where: { telegramId: BigInt(TID) } });
    try {
      const first: any = { from: { id: TID, first_name: "T", username: "tt", language_code: "es" }, state: {} };
      let nexts = 0;
      await userUpsert(first, async () => void nexts++);
      expect(first.state.isNewUser).toBe(true);
      expect(first.state.user).toMatchObject({ firstName: "T", username: "tt", languageCode: "es", isBlocked: false });

      const second: any = { from: { id: TID, first_name: "T2", language_code: "en" }, state: {} };
      await userUpsert(second, async () => void nexts++);
      expect(second.state.isNewUser).toBe(false);
      expect(second.state.user).toMatchObject({ id: first.state.user.id, firstName: "T2", username: null, languageCode: "en" });
      expect(nexts).toBe(2);
    } finally {
      await prisma.telegramUser.deleteMany({ where: { telegramId: BigInt(TID) } });
    }
  });

  it("passes through an update without a sender", async () => {
    let nexts = 0;
    await userUpsert({ state: {} } as any, async () => void nexts++);
    expect(nexts).toBe(1);
  });
});
