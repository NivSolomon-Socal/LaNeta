import { defaultSleep, isTimeout, isTransientStatus, retryAfterSeconds, retryDelayMs, type RetryOptions } from "../retry";
import type { UpcomingEvent } from "./extract";
import type { HotGame } from "./hot-game";

/**
 * AI ranking of the hottest games (laneta-server aiDecisionForTopEvents.js).
 * The model call is injected (`complete`), so the ranking logic is tested without
 * a network; `createChatCompleter` is the real one.
 */

export interface ChatMessage {
  role: "system" | "user";
  content: string;
}

/** Sends the messages to a model that can search the web and returns its text answer. */
export type Complete = (messages: ChatMessage[]) => Promise<string>;

export const DEFAULT_MAX_SELECTIONS = 5;

function systemPrompt(max: number): string {
  return `You are a sports analyst expert with real-time web search capabilities.
Your task is to SEARCH THE INTERNET for current information about upcoming sports matches and rank them by excitement level.

For each match, you MUST search for and analyze:
1. Recent news articles about the teams and matchup
2. Current injuries, suspensions, or lineup changes
3. Recent form and results (last 5-10 games)
4. League standings and title/playoff implications
5. Historical rivalry significance (derbies, classics)
6. Social media buzz and betting odds
7. Team and player statistics

IMPORTANT: Actively search the web for each match before ranking. Use current data from sports news sites, team pages, and statistics platforms.

PRIORITIZATION RULES (IN ORDER):
1. Men's professional matches are MORE VALUABLE than women's matches
2. Higher priority leagues (based on priority field) should be weighted more heavily
3. Filter out youth teams (U21, U23), reserve teams, or low-tier competitions
4. Top-tier professional leagues (La Liga, Premier League, Bundesliga, Serie A, Liga MX, NFL) are preferred

When comparing matches, always prefer men's professional games over women's games, even if the women's game has other compelling factors.

Return ONLY a valid JSON array with the ${max} MOST COMPELLING matches based on your web research.`;
}

function userPrompt(events: readonly UpcomingEvent[], max: number): string {
  const list = events
    .map(
      (e, i) =>
        `${i + 1}. "${e.name}" (ID: ${e.event_id}, Date: ${e.start_time}, Priority: ${e.priority}, ${e.is_womens ? "⚠️ WOMEN'S" : "MEN'S"} Game, League: ${e.league_name || "N/A"})`,
    )
    .join("\n");
  return `I need you to research and rank these upcoming sports events.

IMPORTANT: You will receive ${events.length} matches below. You must evaluate ALL of them and select only the TOP ${max} most exciting.

STEP 1: For EVERY match below, SEARCH THE WEB for:
- Latest news and team updates
- Current form and standings
- Injuries and suspensions
- Match significance (rivalry, title race, playoffs)
- Fan and media interest

STEP 2: After researching ALL ${events.length} matches, select the TOP ${max} MOST EXCITING matches based on your research.

Here are the upcoming matches:
${list}

STEP 3: Return your analysis as a JSON array with this EXACT structure (no markdown, no extra text):
[
  {
    "event_name": "exact match name from the list above",
    "event_id": "exact event ID from the list above",
    "event_start_time": "exact date from the list above",
    "rank": 1,
    "excitement_score": 95,
    "reason": "Specific reason based on your web research - mention concrete facts like injuries, standings, recent results, or rivalry history (max 150 words)",
    "recommended_bet": "Team or selection name you recommend betting on based on the data (e.g. 'Real Madrid', 'Over 2.5', 'Draw')",
    "bet_reasoning": "One sentence explaining why this bet is recommended (e.g. 'Best form in last 5 games and home advantage')"
  }
]

RULES:
- You MUST evaluate ALL ${events.length} matches provided
- Search the web for information about the most promising matches
- Select exactly ${max} matches from the ENTIRE list (rank 1-${max}, where 1 is most exciting)
- Use EXACT event names and IDs from the list above
- excitement_score: 0-100 based on research findings
- Include SPECIFIC facts from your web research in the reason
- Include a recommended_bet and bet_reasoning for each match based on your analysis
- CRITICAL: Men's games are MORE VALUABLE than women's games - prioritize men's matches
- Consider the Priority field: lower numbers = higher priority leagues
- Prioritize top-tier professional leagues (La Liga, Premier League, Bundesliga, Serie A, Liga MX, NFL, etc.)
- Avoid youth/reserve teams (U21, U23, etc.) unless there are no professional matches
- Avoid women's matches unless there are insufficient men's professional matches
- Return ONLY the JSON array, nothing else`;
}

/** The first `max` events in the order given, when the model can't be used. */
function fallback(events: readonly UpcomingEvent[], max: number): HotGame[] {
  return events.slice(0, max).map((e, i) => ({
    event_name: e.name,
    event_id: e.event_id,
    event_start_time: e.start_time,
    league_name: e.league_name,
    sport_code: e.sport_code,
    rank: i + 1,
    excitement_score: 50,
    reason: "AI analysis unavailable - showing upcoming matches",
  }));
}

/**
 * The `max` most compelling events, ranked by the model, each with the sport and
 * league of the event it matches by id. Any failure (no answer, not JSON, empty
 * list) falls back to the first `max` events, as laneta-server did.
 */
export async function rankHotGames(
  events: readonly UpcomingEvent[],
  complete: Complete,
  max = DEFAULT_MAX_SELECTIONS,
  onError: (message: string, error: unknown) => void = console.error,
): Promise<HotGame[]> {
  if (events.length === 0) return [];
  try {
    const answer = (await complete([
      { role: "system", content: systemPrompt(max) },
      { role: "user", content: userPrompt(events, max) },
    ])).trim();
    const picked: unknown = JSON.parse(answer.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim());
    if (!Array.isArray(picked) || picked.length === 0) return fallback(events, max);
    return (picked as HotGame[]).map((game) => {
      const original = events.find((e) => String(e.event_id) === String(game.event_id));
      return { ...game, sport_code: original ? original.sport_code : "unknown", league_name: original?.league_name };
    });
  } catch (error) {
    onError("AI ranking failed, using the first events instead", error);
    return fallback(events, max);
  }
}

export interface ChatCompleterOptions {
  apiKey: string;
  /** Chat-completions endpoint of the model provider. */
  url?: string;
  model?: string;
  /** laneta-server waited up to 60 s for the analysis. */
  timeoutMs?: number;
  /** Extra attempts after a transient failure (network error, 429, 5xx; not a timeout). Default 1. */
  retries?: number;
  /** First wait before a retry (ms). Default 1000. */
  retryDelayMs?: number;
  /** Longest wait we accept (ms), also for Retry-After. Default 10000. */
  maxRetryDelayMs?: number;
  fetch?: typeof fetch;
  sleep?: RetryOptions["sleep"];
  random?: RetryOptions["random"];
}

/** `Complete` over an OpenAI-style chat-completions API (laneta-server used Perplexity "sonar-pro", temperature 0.2, 2500 tokens). */
export function createChatCompleter(options: ChatCompleterOptions): Complete {
  const doFetch = options.fetch ?? fetch;
  const retry: RetryOptions = {
    retries: options.retries ?? 1,
    baseDelayMs: options.retryDelayMs ?? 1_000,
    maxDelayMs: options.maxRetryDelayMs ?? 10_000,
    sleep: options.sleep,
    random: options.random,
  };
  const sleep = retry.sleep ?? defaultSleep;
  return async (messages) => {
    let res!: Response;
    for (let attempt = 0; ; attempt++) {
      let retryAfter: number | null = null;
      let failure: Error;
      try {
        res = await doFetch(options.url ?? "https://api.perplexity.ai/chat/completions", {
          method: "POST",
          headers: { Authorization: `Bearer ${options.apiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({ model: options.model ?? "sonar-pro", messages, temperature: 0.2, max_tokens: 2500 }),
          signal: AbortSignal.timeout(options.timeoutMs ?? 60_000),
        });
        if (!(isTransientStatus(res.status) || res.status >= 500)) break;
        retryAfter = retryAfterSeconds(res);
        failure = new Error(`Model API answered ${res.status}`);
      } catch (error) {
        if (isTimeout(error)) throw error;
        failure = error instanceof Error ? error : new Error(String(error));
      }
      const wait = retryDelayMs(attempt + 1, retry, retryAfter);
      if (attempt >= retry.retries || wait > retry.maxDelayMs) throw failure;
      await sleep(wait);
    }
    if (!res.ok) throw new Error(`Model API answered ${res.status}`);
    const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const content = body.choices?.[0]?.message?.content;
    if (typeof content !== "string") throw new Error("Model API answered without content");
    return content;
  };
}
