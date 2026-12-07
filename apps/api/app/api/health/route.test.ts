import { beforeEach, describe, expect, it, vi } from "vitest";

const checkDatabase = vi.fn();
const checkRedis = vi.fn();
vi.mock("@/lib/db-health", () => ({ checkDatabase }));
vi.mock("@/lib/redis-health", () => ({ checkRedis }));

const { GET } = await import("./route");

describe("GET /api/health", () => {
  beforeEach(() => {
    checkDatabase.mockReset();
    checkRedis.mockReset().mockResolvedValue("ok");
  });

  it("returns 200 with status ok when the database is up", async () => {
    checkDatabase.mockResolvedValue("ok");

    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");

    const body = await res.json();
    expect(body).toMatchObject({ status: "ok", db: "ok", redis: "ok" });
  });

  it("returns 503 with status degraded when the database is down", async () => {
    checkDatabase.mockResolvedValue("error");

    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ status: "degraded", db: "error" });
  });

  it("returns a valid ISO timestamp", async () => {
    checkDatabase.mockResolvedValue("ok");

    const body = await (await GET()).json();
    expect(new Date(body.timestamp).toISOString()).toBe(body.timestamp);
  });

  it.each(["down", "disabled"])("stays 200 when Redis is %s (the API works without it)", async (redis) => {
    checkDatabase.mockResolvedValue("ok");
    checkRedis.mockResolvedValue(redis);

    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "ok", db: "ok", redis });
  });
});
