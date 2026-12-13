import { afterAll, afterEach, describe, expect, it } from "vitest";
import { claimSocialFollow, getLatestPostSubmission, submitPost } from "./social";
import { cleanupUsers, db, newUser } from "./test-utils";

afterEach(cleanupUsers);
afterAll(() => db.$disconnect());

describe("claimSocialFollow", () => {
  it("creates a pending claim, then answers already_claimed for that platform only", async () => {
    const user = await newUser();

    const first = await claimSocialFollow(user.id, "instagram", "@fan", db);
    expect(first.status).toBe("created");
    expect(first.status === "created" && first.claim).toMatchObject({ userId: user.id, platform: "instagram", username: "@fan", status: "pending" });

    expect(await claimSocialFollow(user.id, "instagram", "@other", db)).toEqual({ status: "already_claimed", claimStatus: "pending" });
    expect((await claimSocialFollow(user.id, "tiktok", "@fan", db)).status).toBe("created");
  });

  it("reports the existing claim's status", async () => {
    const user = await newUser();
    await db.socialFollowClaim.create({ data: { userId: user.id, platform: "youtube", username: "x", status: "rejected" } });
    expect(await claimSocialFollow(user.id, "youtube", "y", db)).toEqual({ status: "already_claimed", claimStatus: "rejected" });
  });

  it("parallel claims: one created, the rest already_claimed, no error", async () => {
    const user = await newUser();
    const results = await Promise.all(Array.from({ length: 5 }, () => claimSocialFollow(user.id, "twitter", "@fan", db)));
    expect(results.filter((r) => r.status === "created")).toHaveLength(1);
    expect(results.filter((r) => r.status === "already_claimed")).toHaveLength(4);
    expect(await db.socialFollowClaim.count({ where: { userId: user.id } })).toBe(1);
  });
});

describe("submitPost and getLatestPostSubmission", () => {
  const urls = { instagramUrl: "https://instagram.com/p/1" };

  it("returns null before any submission, then the latest one", async () => {
    const user = await newUser();
    expect(await getLatestPostSubmission(user.id, db)).toBeNull();

    const result = await submitPost(user.id, urls, db);
    expect(result.status).toBe("created");
    expect(await getLatestPostSubmission(user.id, db)).toMatchObject({ ...urls, status: "pending", tiktokUrl: null });
  });

  it("refuses a new one while one is pending or approved; allows one after a rejection", async () => {
    const user = await newUser();
    const first = await submitPost(user.id, urls, db);
    if (first.status !== "created") throw new Error("expected created");

    expect(await submitPost(user.id, urls, db)).toMatchObject({ status: "exists", existingStatus: "pending", submission: { id: first.submission.id } });

    await db.userPostSubmission.update({ where: { id: first.submission.id }, data: { status: "approved" } });
    expect(await submitPost(user.id, urls, db)).toMatchObject({ status: "exists", existingStatus: "approved" });

    await db.userPostSubmission.update({ where: { id: first.submission.id }, data: { status: "rejected" } });
    const again = await submitPost(user.id, { tiktokUrl: "https://tiktok.com/v/2" }, db);
    expect(again.status).toBe("created");
    expect(await getLatestPostSubmission(user.id, db)).toMatchObject({ tiktokUrl: "https://tiktok.com/v/2", status: "pending" });
  });

  it("parallel submissions create exactly one", async () => {
    const user = await newUser();
    const results = await Promise.all(Array.from({ length: 5 }, () => submitPost(user.id, urls, db)));
    expect(results.filter((r) => r.status === "created")).toHaveLength(1);
    expect(await db.userPostSubmission.count({ where: { userId: user.id } })).toBe(1);
  });
});
