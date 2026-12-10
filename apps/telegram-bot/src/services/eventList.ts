import { InlineKeyboard } from "grammy";
import type { EventInput } from "./render";

/**
 * Compact button label for an event in a list. Telegram caps button text at
 * ~64 chars, so the name is cut and the time prefix always stays readable.
 */
function buttonLabel(ev: EventInput): string {
  const d = new Date(ev.startTime);
  const dayMonth = new Intl.DateTimeFormat("es-MX", {
    timeZone: "America/Mexico_City",
    day: "2-digit",
    month: "short",
  }).format(d);
  const time = new Intl.DateTimeFormat("es-MX", {
    timeZone: "America/Mexico_City",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);

  const maxName = 46;
  const name = ev.name.length > maxName ? ev.name.slice(0, maxName - 1) + "…" : ev.name;
  return `🕖 ${dayMonth} ${time} · ${name}`;
}

/**
 * An inline keyboard listing events; each row is one event with the callback
 * data `ev:<scope>:<eventId>`. `scope` is "hot" for /hot, otherwise the bot sport code.
 */
export function buildEventListKeyboard(
  events: EventInput[],
  scope: string,
  pageNav?: { sport: string; page: number; total: number },
): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const ev of events) {
    kb.text(buttonLabel(ev), `ev:${scope}:${ev.id}`).row();
  }
  if (pageNav && pageNav.total > 1) {
    const { sport, page, total } = pageNav;
    if (page > 1) kb.text("◀", `page:${sport}:${page - 1}`);
    kb.text(`${page}/${total}`, "noop");
    if (page < total) kb.text("▶", `page:${sport}:${page + 1}`);
  }
  return kb;
}
