import { afterAll, afterEach, describe, expect, it } from "vitest";
import { getTasksForUser } from "./tasks";
import { formatTask } from "./format";
import { addEarned, cleanupUsers, db, newUser } from "./test-utils";

afterEach(cleanupUsers);
afterAll(() => db.$disconnect());

describe("getTasksForUser", () => {
  it("lists every seeded task by sort order, inactive ones included", async () => {
    const user = await newUser();
    const tasks = (await getTasksForUser(user.id, db)).map(formatTask);

    const seeded = tasks.filter((t) => ["referral", "email_reply", "feedback", "upload_post"].includes(t.type));
    expect(seeded.map((t) => [t.type, t.points, t.isActive])).toEqual([
      ["referral", 1, false],
      ["email_reply", 0.5, false], // turned off: nothing awards it (inbound email dropped)
      ["feedback", 0.1, true],
      ["upload_post", 50, true],
    ]);
  });

  it("counts the user's earned completions and flags a reached maximum", async () => {
    const user = await newUser();
    await addEarned(user.id, "feedback");
    await addEarned(user.id, "comment");
    await addEarned(user.id, "comment");

    const byType = new Map((await getTasksForUser(user.id, db)).map((t) => [t.type, t]));
    expect(byType.get("feedback")).toMatchObject({ completedCount: 1, isMaxed: true });
    expect(byType.get("comment")).toMatchObject({ completedCount: 2, isMaxed: false });
    expect(byType.get("social_follow")).toMatchObject({ completedCount: 0, isMaxed: false });
  });
});
