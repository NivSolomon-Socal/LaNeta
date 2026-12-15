import { randomUUID } from "node:crypto";
import { prisma, type PrismaClient } from "@laneta/db";
import { enqueueEmail, type EmailJobData, type EmailJobItem, type EnqueueResult } from "../email-queue";
import { segmentWhere } from "../admin/segment-filter";
import { getEmailConfig } from "./config";
import { baseLayout, BODY_FONT, COLORS, confidenceBar, ctaButtonHero, ctaButtonOutline, esc, FONT_STACK, PRIMARY_RGB, TERTIARY_RGB } from "./html";
import { resolveSubject } from "./overrides";
import { buildUnsubscribeUrl } from "./unsubscribe";

// Hot-game alert email, rewritten from laneta-server services/email/emailService.js
// (sendHotGameAlertBurst) and emailTemplates.js (hotGameAlertContent). Markup and copy
// are unchanged. The old template also had team badges and an odds row, but the alert
// never passed teams or odds, so those branches were dead and are not ported.

/** One game as the sports service lists it in `hotGames`. */
export interface HotGameForEmail {
  id: string;
  name: string;
  start_time: string;
  league?: string | null;
  excitement_score?: number | null;
  reason?: string | null;
  recommended_bet?: string | null;
  bet_reasoning?: string | null;
}

/** How far back an earlier email for the same games counts (they start 3-7 days out). */
const DUPLICATE_LOOKBACK_MS = 14 * 24 * 60 * 60 * 1000;

/** Resend batch size (its API takes at most 100 emails per call). */
export const HOT_GAME_ALERT_BATCH_SIZE = 100;

/** "Alerta: <name>" for one game, "<n> Juegos Calientes" for several (laneta-server's subjects). */
export function hotGameAlertSubject(games: Pick<HotGameForEmail, "name">[]): string {
  return games.length === 1 ? `Alerta: ${games[0]!.name}` : `${games.length} Juegos Calientes`;
}

const MX_TIME_ZONE = "America/Mexico_City";

function fmtTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("es-MX", { hour: "2-digit", minute: "2-digit", timeZone: MX_TIME_ZONE });
}

function fmtDate(now: Date): string {
  return now.toLocaleDateString("es-MX", { day: "2-digit", month: "short", year: "numeric", timeZone: MX_TIME_ZONE }).toUpperCase();
}

function score(game: HotGameForEmail): number {
  return Number(game.excitement_score) || 0;
}

function alphaSignal(game: HotGameForEmail, compact: boolean): string {
  if (!game.recommended_bet) return "";
  const reasoning = game.bet_reasoning
    ? `<p style="margin: ${compact ? "4px 0 0" : "0"}; font-family: ${BODY_FONT}; font-size: ${compact ? 11 : 12}px; color: ${COLORS.textSecondary}; line-height: 1.4;">${esc(game.bet_reasoning)}</p>`
    : "";
  return `
      <tr>
        <td style="padding: 0 24px ${compact ? 12 : 16}px;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color: rgba(${TERTIARY_RGB},0.08); border: 1px solid rgba(${TERTIARY_RGB},0.25); border-radius: ${compact ? 12 : 14}px;">
            <tr>
              <td style="padding: ${compact ? "12px 14px" : "16px"};">
                <p style="margin: 0 0 ${compact ? 2 : 4}px; font-family: ${FONT_STACK}; font-size: 9px; font-weight: 900; color: ${COLORS.tertiary}; text-transform: uppercase; letter-spacing: 2px;">&#9888; SE&Ntilde;AL ALPHA</p>
                <p style="margin: 0${compact ? "" : " 0 6px"}; font-family: ${FONT_STACK}; font-size: ${compact ? 15 : 18}px; font-weight: 800; color: ${COLORS.textPrimary};">${esc(game.recommended_bet)}</p>
                ${reasoning}
              </td>
            </tr>
          </table>
        </td>
      </tr>`;
}

/** The email body (inside baseLayout): hero, the highest-scored game featured, the rest compact. */
export function hotGameAlertContent(games: HotGameForEmail[], options: { now?: Date } = {}): string {
  const { clientUrl } = getEmailConfig();
  const now = options.now ?? new Date();
  const eventUrl = (id: string) => (id ? new URL(`/event/${encodeURIComponent(id)}`, clientUrl).toString() : clientUrl);

  if (games.length === 0) {
    // Never render an empty alert.
    return `
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
        <tr>
          <td style="padding: 32px; text-align: center; color: ${COLORS.textSecondary}; font-family: ${BODY_FONT};">
            No hay se&ntilde;ales activas en este momento.
          </td>
        </tr>
      </table>`;
  }

  const featuredCard = (game: HotGameForEmail) => {
    const confidence = score(game);
    const confColor = confidence >= 85 ? COLORS.tertiary : COLORS.primary;
    return `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color: ${COLORS.contentBg}; border-radius: 20px; border: 1px solid rgba(${PRIMARY_RGB},0.2); margin-bottom: 16px; overflow: hidden;">
      <tr>
        <td style="height: 4px; background: linear-gradient(135deg, ${COLORS.primary}, ${COLORS.primaryLight}); font-size: 0; line-height: 0;">&nbsp;</td>
      </tr>
      <tr>
        <td style="padding: 20px 24px 12px;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
            <tr>
              <td style="font-family: ${FONT_STACK}; font-size: 10px; font-weight: 900; color: ${COLORS.primary}; text-transform: uppercase; letter-spacing: 2px;">&#9733; SE&Ntilde;AL DESTACADA</td>
              <td align="right"><span style="font-family: ${FONT_STACK}; font-size: 10px; font-weight: 900; color: ${confColor}; letter-spacing: 1px;">${confidence.toFixed(1)}% CONF.</span></td>
            </tr>
          </table>
        </td>
      </tr>
      <tr>
        <td style="padding: 0 24px 12px;">
          <p style="margin: 0; font-family: ${BODY_FONT}; font-size: 9px; letter-spacing: 3px; color: ${COLORS.textMuted}; text-transform: uppercase;">${esc(game.league ?? "")}</p>
        </td>
      </tr>
      <tr>
        <td style="padding: 0 24px 24px;">
          <h3 style="margin: 0 0 4px; font-family: ${FONT_STACK}; font-size: 22px; font-weight: 800; color: ${COLORS.textPrimary}; letter-spacing: -0.5px;">${esc(game.name)}</h3>
          <p style="margin: 0; font-family: ${BODY_FONT}; font-size: 11px; color: ${COLORS.textMuted}; letter-spacing: 1px;">${esc(fmtTime(game.start_time))}</p>
        </td>
      </tr>
      <tr>
        <td style="padding: 0 24px 20px;">
          ${confidenceBar(confidence)}
        </td>
      </tr>${alphaSignal(game, false)}
      <tr>
        <td style="padding: 0 24px 24px;">
          ${ctaButtonHero("VER AN&Aacute;LISIS COMPLETO", eventUrl(game.id))}
        </td>
      </tr>
    </table>`;
  };

  const compactCard = (game: HotGameForEmail) => {
    const confidence = score(game);
    const confColor = confidence >= 85 ? COLORS.tertiary : COLORS.primary;
    return `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color: ${COLORS.contentBg}; border-radius: 20px; border: 1px solid ${COLORS.outline}; margin-bottom: 16px;">
      <tr>
        <td style="padding: 20px 24px 12px;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
            <tr>
              <td style="font-family: ${BODY_FONT}; font-size: 9px; letter-spacing: 3px; color: ${COLORS.textMuted}; text-transform: uppercase;">${esc(game.league ?? "")}</td>
              <td align="right">
                <span style="display: inline-block; padding: 4px 10px; background-color: rgba(${PRIMARY_RGB},0.12); border: 1px solid rgba(${PRIMARY_RGB},0.3); border-radius: 12px; font-family: ${FONT_STACK}; font-size: 10px; font-weight: 900; color: ${confColor}; letter-spacing: 1px;">${confidence.toFixed(1)}% CONF.</span>
              </td>
            </tr>
          </table>
        </td>
      </tr>
      <tr>
        <td style="padding: 0 24px 16px;">
          <h3 style="margin: 0 0 4px; font-family: ${FONT_STACK}; font-size: 17px; font-weight: 800; color: ${COLORS.textPrimary};">${esc(game.name)}</h3>
          <p style="margin: 0; font-family: ${BODY_FONT}; font-size: 11px; color: ${COLORS.textMuted}; letter-spacing: 1px;">${esc(fmtTime(game.start_time))}</p>
        </td>
      </tr>${alphaSignal(game, true)}
      <tr>
        <td style="padding: 0 24px 16px;">
          ${confidenceBar(confidence)}
        </td>
      </tr>
      <tr>
        <td style="padding: 0 24px 24px;">
          ${ctaButtonOutline("VER AN&Aacute;LISIS COMPLETO", eventUrl(game.id))}
        </td>
      </tr>
    </table>`;
  };

  const [featured, ...rest] = [...games].sort((a, b) => score(b) - score(a));
  const gameCards = featuredCard(featured!) + rest.map(compactCard).join("");

  const heroSection = `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color: ${COLORS.contentBg}; border-radius: 20px; overflow: hidden; margin-bottom: 24px;">
      <tr>
        <td style="padding: 40px 28px; text-align: left;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-bottom: 20px;">
            <tr>
              <td style="padding: 6px 16px; background-color: rgba(${PRIMARY_RGB},0.15); border: 1px solid rgba(${PRIMARY_RGB},0.3); border-radius: 20px;">
                <span style="font-family: ${BODY_FONT}; font-size: 10px; font-weight: 900; color: ${COLORS.textPrimary}; text-transform: uppercase; letter-spacing: 3px;">SE&Ntilde;ALES EN VIVO</span>
              </td>
            </tr>
          </table>
          <p style="margin: 0 0 8px; font-family: ${BODY_FONT}; font-size: 11px; color: ${COLORS.primary}; text-transform: uppercase; letter-spacing: 4px;">Briefing Operativo</p>
          <h1 style="margin: 0 0 20px; font-family: ${FONT_STACK}; font-size: 38px; font-weight: 800; color: ${COLORS.textPrimary}; line-height: 0.95; letter-spacing: -1px;">
            EVENTOS<br/>DEL <span style="color: ${COLORS.primary}; font-style: italic;">D&Iacute;A</span>
          </h1>
          <table role="presentation" cellpadding="0" cellspacing="8" border="0">
            <tr>
              <td style="padding: 6px 12px; background-color: ${COLORS.cardBgHighest}; border: 1px solid ${COLORS.outline}; border-radius: 8px;">
                <span style="font-family: ${BODY_FONT}; font-size: 11px; font-weight: 700; color: ${COLORS.textPrimary}; letter-spacing: 0.5px;">${esc(fmtDate(now))}</span>
              </td>
              <td style="padding: 6px 12px; background-color: ${COLORS.cardBgHighest}; border: 1px solid ${COLORS.outline}; border-radius: 8px;">
                <span style="font-family: ${BODY_FONT}; font-size: 11px; font-weight: 700; color: ${COLORS.textPrimary};">${games.length} Se&ntilde;al${games.length !== 1 ? "es" : ""}</span>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>`;

  const sectionLabel = `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-bottom: 16px;">
      <tr>
        <td style="padding: 0 8px;">
          <p style="margin: 0; font-family: ${FONT_STACK}; font-size: 11px; font-weight: 900; color: rgba(${PRIMARY_RGB},0.6); text-transform: uppercase; letter-spacing: 4px;">SE&Ntilde;ALES DETECTADAS</p>
        </td>
      </tr>
    </table>`;

  const ctaSection = `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="padding: 16px 0 32px;">
      <tr>
        <td align="center" style="padding-bottom: 16px;">
          <p style="margin: 0; font-family: ${BODY_FONT}; font-size: 16px; font-weight: 700; color: ${COLORS.textPrimary};">Tu terminal de se&ntilde;ales se actualiza en tiempo real.</p>
        </td>
      </tr>
      <tr>
        <td>${ctaButtonHero("ABRIR TERMINAL", clientUrl)}</td>
      </tr>
    </table>
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
      <tr>
        <td align="center" style="padding: 8px 0;">
          <p style="margin: 0; font-family: ${FONT_STACK}; font-size: 9px; color: ${COLORS.textMuted}; text-transform: uppercase; letter-spacing: 5px; font-weight: 900;">SISTEMA ENCRIPTADO &bull; ${now.getFullYear()}</p>
        </td>
      </tr>
    </table>`;

  return `${heroSection}${sectionLabel}${gameCards}${ctaSection}`;
}

export interface HotGameAlertDeps {
  db?: PrismaClient;
  /** Default: enqueueEmail (the BullMQ `email` queue; sent right away without REDIS_URL). */
  enqueue?: (data: EmailJobData) => Promise<EnqueueResult>;
  now?: Date;
  /** Emails per queued job. Default HOT_GAME_ALERT_BATCH_SIZE (100). */
  batchSize?: number;
  /** Told which subscribed users get no email and why (analytics: PostHog email_skipped). */
  onSkipped?: (userIds: string[], reason: "already_emailed") => void;
}

export interface HotGameAlertResult {
  recipients: number;
  /** Batch jobs put on the email queue. */
  batches: number;
  emailLogIds: string[];
}

/**
 * One email per subscribed user listing every game, queued in batches of 100
 * (laneta-server sendHotGameAlertBurst). Recipients: ACTIVE users whose preferences
 * have both `alerts` and `sportsAlerts` on. Each email gets an EmailLog row (queued),
 * created before anything is queued; the email worker moves it to sent or failed.
 *
 * If a batch can't be queued (Redis unreachable), that batch's and the later
 * batches' rows are marked failed and the error is thrown. The run is then repeated
 * (the games weren't recorded), and users who already have a queued or sent email for
 * these same games (their `contentJson.gameIds` contains all of them) are skipped, so only
 * the users whose batches failed get it; nobody is emailed twice.
 *
 * Users in the "dead" engagement segment are left out, as in laneta-server (emailService.js
 * sendHotGameAlertBurst): emails in the last 7 days, none delivered, opened or clicked in the
 * last 3. laneta-server read a list of their ids, cached for 5 minutes; here the same rule is
 * part of the recipient query, counting only emails that were sent: a queued or failed one
 * (e.g. this burst's own failed batch, before a retry) says nothing about engagement.
 */
export async function sendHotGameAlertBurst(games: HotGameForEmail[], deps: HotGameAlertDeps = {}): Promise<HotGameAlertResult> {
  const empty: HotGameAlertResult = { recipients: 0, batches: 0, emailLogIds: [] };
  if (games.length === 0) return empty;
  const db = deps.db ?? prisma;
  const enqueue = deps.enqueue ?? ((data: EmailJobData) => enqueueEmail(data));
  const batchSize = deps.batchSize ?? HOT_GAME_ALERT_BATCH_SIZE;

  const recipients = await db.user.findMany({
    where: {
      status: "ACTIVE",
      preferences: { alerts: true, sportsAlerts: true },
      NOT: segmentWhere("dead", deps.now ?? new Date(), { sentEmailsOnly: true }),
    },
    select: { id: true, email: true },
    orderBy: { createdAt: "asc" },
  });
  if (recipients.length === 0) {
    console.info("[email] hot-game alert: no subscribed users");
    return empty;
  }

  // Skip users an earlier, partly failed run of these games already emailed (or queued). Failed rows don't count.
  const gameIds = games.map((game) => game.id).sort();
  const alreadyEmailed = new Set(
    (
      await db.emailLog.findMany({
        where: {
          userId: { in: recipients.map((user) => user.id) },
          status: { not: "failed" },
          createdAt: { gte: new Date((deps.now ?? new Date()).getTime() - DUPLICATE_LOOKBACK_MS) },
          contentJson: { path: ["gameIds"], array_contains: gameIds },
        },
        select: { userId: true },
        distinct: ["userId"],
      })
    ).map((row) => row.userId),
  );
  const toEmail = recipients.filter((user) => !alreadyEmailed.has(user.id));
  if (alreadyEmailed.size > 0) deps.onSkipped?.([...alreadyEmailed], "already_emailed");
  if (alreadyEmailed.size > 0) console.info(`[email] hot-game alert: ${alreadyEmailed.size} users already have an email for these games, skipped`);
  if (toEmail.length === 0) return empty;

  const subject = await resolveSubject("hot_game_alert", hotGameAlertSubject(games), db);
  const preheaderText = games.map((game) => game.name).join(", ");
  const content = hotGameAlertContent(games, { now: deps.now });
  const gamesJson = games.map((game) => ({ name: game.name, league: game.league ?? null, score: game.excitement_score ?? null }));

  const logs = toEmail.map((user) => ({ id: randomUUID(), user }));
  await db.emailLog.createMany({
    data: logs.map(({ id, user }) => ({
      id,
      userId: user.id,
      subject,
      status: "queued" as const,
      contentJson: { type: "hot_game_alert", games: gamesJson, gameIds },
    })),
  });

  let batches = 0;
  for (let start = 0; start < logs.length; start += batchSize) {
    const chunk = logs.slice(start, start + batchSize);
    const batch: EmailJobItem[] = chunk.map(({ id, user }) => {
      const unsubscribeUrl = buildUnsubscribeUrl(user.id);
      return {
        emailLogId: id,
        to: user.email,
        subject,
        html: baseLayout(content, { preheaderText, recipientEmail: user.email, unsubscribeUrl }),
        tags: [
          { name: "category", value: "hot_game_alert" },
          { name: "email_log_id", value: id },
        ],
        headers: {
          "X-Entity-Ref-ID": id,
          "List-Unsubscribe": `<${unsubscribeUrl}>`,
          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        },
      };
    });
    try {
      await enqueue({ batch });
      batches += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const notQueued = logs.slice(start).map(({ id }) => id);
      await db.emailLog.updateMany({
        where: { id: { in: notQueued }, status: "queued" },
        data: { status: "failed", errorMessage: `not queued: ${message}` },
      });
      console.error(`[email] hot-game alert: ${notQueued.length} of ${logs.length} emails not queued: ${message}`);
      throw error;
    }
  }

  console.info(`[email] hot-game alert (${games.length} games) queued for ${toEmail.length} users in ${batches} batch(es)`);
  return { recipients: toEmail.length, batches, emailLogIds: logs.map(({ id }) => id) };
}
