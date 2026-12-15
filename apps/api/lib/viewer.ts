import type { AuthUser } from "@laneta/core/users";
import { optionalUser } from "./auth";

/**
 * For public routes (sports, top events, a shared comment): once the response is ready,
 * finds the signed-in viewer and hands them and the answer's JSON body to `send`, in the
 * background. The response is returned untouched and never waits for it; anonymous
 * requests, the internal API key and error answers send nothing.
 */
export function afterView(req: Request, response: Response, send: (user: AuthUser, body: unknown) => void): Response {
  if (!response.ok || !req.headers.get("authorization")) return response;
  const copy = response.clone();
  void (async () => {
    const user = await optionalUser(req);
    if (!user) return;
    let body: unknown = null;
    try {
      body = await copy.json();
    } catch {
      // Not JSON: send with no body details.
    }
    send(user, body);
  })().catch((error: unknown) => console.warn("[analytics] view tracking failed:", (error as Error).message));
  return response;
}

const EVENT_ID_KEYS = new Set(["ev_id", "eventId", "event_id"]);

/** The distinct event ids in a sports answer (any depth, feed or neutral format), at most `max`. */
export function eventIdsIn(body: unknown, max = 50): string[] {
  const ids = new Set<string>();
  const walk = (value: unknown, depth: number) => {
    if (ids.size >= max || depth > 12 || value === null || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const item of value) walk(item, depth + 1);
      return;
    }
    // Neutral-format events ({ id, name, start_time, … }) carry their id as `id`.
    const record = value as Record<string, unknown>;
    if ("start_time" in record && (typeof record.id === "string" || typeof record.id === "number")) ids.add(String(record.id));
    for (const [key, child] of Object.entries(value)) {
      if (EVENT_ID_KEYS.has(key) && (typeof child === "string" || typeof child === "number")) ids.add(String(child));
      else walk(child, depth + 1);
    }
  };
  walk(body, 0);
  return [...ids].slice(0, max);
}

/** The event's name and sport in an odds-feed answer (data.Sport…SBType.Ev), when present. */
export function feedEventDetails(body: unknown): { event_name: string | null; sport_code: string | null; league_name: string | null } {
  const data = (body as { data?: { Sport?: unknown } } | null)?.data;
  const sport = first(data?.Sport) as { sport_code?: string; SBClass?: unknown } | undefined;
  const type = first((first(sport?.SBClass) as { SBType?: unknown } | undefined)?.SBType) as { name?: string; Ev?: unknown } | undefined;
  const ev = first(type?.Ev) as { name?: string } | undefined;
  return {
    event_name: typeof ev?.name === "string" ? ev.name : null,
    sport_code: typeof sport?.sport_code === "string" ? sport.sport_code : null,
    league_name: typeof type?.name === "string" ? type.name : null,
  };
}

const first = (value: unknown): unknown => (Array.isArray(value) ? value[0] : value);

/** How many items a list answer holds (`data` or the body itself, when an array). */
export function itemCount(body: unknown): number {
  const data = (body as { data?: unknown } | null)?.data ?? body;
  return Array.isArray(data) ? data.length : 0;
}

/** The event's name and sport in a neutral-format answer (data.event), when present. */
export function neutralEventDetails(body: unknown): { event_name: string | null; sport_code: string | null } {
  const event = (body as { data?: { event?: { name?: unknown; sport?: unknown } } } | null)?.data?.event;
  return {
    event_name: typeof event?.name === "string" ? event.name : null,
    sport_code: typeof event?.sport === "string" ? event.sport : null,
  };
}
