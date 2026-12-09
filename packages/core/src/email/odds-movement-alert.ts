import { prisma, type PrismaClient } from "@laneta/db";
import { enqueueEmail, type EmailJobData, type EnqueueResult } from "../email-queue";
import { getEmailConfig } from "./config";
import { baseLayout, BODY_FONT, COLORS, ctaButtonHero, divider, esc, FONT_STACK, PRIMARY_RGB, TERTIARY_RGB } from "./html";
import { resolveSubject } from "./overrides";
import { buildUnsubscribeUrl } from "./unsubscribe";

// Odds movement alert email, rewritten from laneta-server services/email/emailService.js
// (sendOddsMovementEmail) and emailTemplates.js (oddsMovementAlertContent, oddsToAmount).
// Markup and copy are unchanged.
//
// laneta-server never sent this email: sendOddsMovementEmail read an undeclared
// `API_BASE_URL` while building the message, inside its own try/catch, so every call
// logged "Failed to send odds movement email" and queued nothing. Here it is sent.

/** What the email shows about one price move (an OddsMovement from `@laneta/core/odds-watchlist` fits). */
export interface OddsMovementForEmail {
  selectionName: string;
  eventName: string;
  previousOdds: number;
  currentOdds: number;
  change: number;
  changePercent: number;
  targetOdds?: number | null;
  targetHit?: boolean;
}

/** Decimal odds as the win amount on a $1,000 stake: 2.10 → "$2,100" (laneta-server's display). */
export function oddsToAmount(odds: unknown): string {
  const n = Number.parseFloat(String(odds));
  if (!n || !Number.isFinite(n)) return "$0";
  return `$${Math.round(n * 1000).toLocaleString("en-US")}`;
}

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** Moves with unreadable prices are left out of the email (as laneta-server did). */
function usable(movements: OddsMovementForEmail[]): OddsMovementForEmail[] {
  return movements.filter((m) => finite(m.previousOdds) && finite(m.currentOdds));
}

/** laneta-server's subjects: the target reached, one move, or a count. */
export function oddsMovementAlertSubject(movements: OddsMovementForEmail[]): string {
  const first = movements[0]!;
  if (movements.some((m) => m.targetHit)) return `🎯 Objetivo alcanzado: ${first.selectionName}`;
  return movements.length === 1 ? `Cuota en movimiento: ${first.selectionName}` : `${movements.length} cuotas en movimiento`;
}

/** The email body (inside baseLayout): hero, one card per move, a link to the player's profile. */
export function oddsMovementAlertContent({ movements, ctaUrl }: { movements: OddsMovementForEmail[]; ctaUrl: string }): string {
  if (movements.length === 0) {
    // Never render an empty alert.
    return `
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
        <tr>
          <td style="padding: 32px; text-align: center; color: ${COLORS.textSecondary}; font-family: ${BODY_FONT};">
            No hay movimientos de cuotas en este momento.
          </td>
        </tr>
      </table>`;
  }

  const movementCards = movements
    .map((m) => {
      const change = Number(m.change) || 0;
      const previous = Number(m.previousOdds) || 0;
      const current = Number(m.currentOdds) || 0;
      const changePercent = Number(m.changePercent) || 0;
      const isUp = change > 0;
      const arrow = isUp ? "&uarr;" : "&darr;";
      const changeColor = isUp ? COLORS.tertiary : COLORS.primary;
      const changeSign = isUp ? "+" : "";
      const isTarget = Boolean(m.targetHit && m.targetOdds);
      const targetOdds = Number(m.targetOdds) || 0;

      return `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color: ${COLORS.contentBg}; border-radius: 16px; border: 1px solid ${COLORS.outline}; margin-bottom: 12px;">
      <tr>
        <td style="padding: 20px;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-bottom: 12px;">
            <tr>
              <td style="padding: 4px 12px; background-color: ${isTarget ? `rgba(${TERTIARY_RGB},0.1)` : `rgba(${PRIMARY_RGB},0.12)`}; border: 1px solid ${isTarget ? `rgba(${TERTIARY_RGB},0.25)` : `rgba(${PRIMARY_RGB},0.3)`}; border-radius: 10px;">
                <span style="font-family: ${FONT_STACK}; font-size: 10px; font-weight: 900; color: ${isTarget ? COLORS.tertiary : COLORS.primary}; text-transform: uppercase; letter-spacing: 2px;">
                  ${isTarget ? "OBJETIVO ALCANZADO" : `${arrow} CUOTA EN MOVIMIENTO`}
                </span>
              </td>
            </tr>
          </table>

          <p style="margin: 0 0 4px; font-family: ${FONT_STACK}; font-size: 18px; font-weight: 800; color: ${COLORS.textPrimary};">
            ${esc(m.selectionName)}
          </p>
          <p style="margin: 0 0 16px; font-family: ${BODY_FONT}; font-size: 12px; color: ${COLORS.textMuted}; text-transform: uppercase; letter-spacing: 1px;">
            ${esc(m.eventName)}
          </p>

          <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color: ${COLORS.cardBg}; border-radius: 12px; border: 1px solid ${COLORS.outline};">
            <tr>
              <td style="padding: 16px;">
                <table role="presentation" cellpadding="0" cellspacing="8" border="0" width="100%">
                  <tr>
                    <td align="center" style="width: 35%; padding: 12px; background-color: rgba(38,38,39,0.5); border-radius: 10px;">
                      <p style="margin: 0 0 4px; font-family: ${BODY_FONT}; font-size: 9px; color: ${COLORS.textMuted}; text-transform: uppercase; letter-spacing: 2px;">ANTES</p>
                      <p style="margin: 0; font-family: ${FONT_STACK}; font-size: 22px; font-weight: 800; color: ${COLORS.textSecondary};">
                        ${oddsToAmount(previous)}
                      </p>
                    </td>
                    <td align="center" style="width: 30%; padding: 8px;">
                      <p style="margin: 0; font-family: ${FONT_STACK}; font-size: 28px; color: ${changeColor}; font-weight: 900;">
                        &rarr;
                      </p>
                      <p style="margin: 4px 0 0; font-family: ${FONT_STACK}; font-size: 13px; font-weight: 900; color: ${changeColor};">
                        ${changeSign}${changePercent.toFixed(1)}%
                      </p>
                    </td>
                    <td align="center" style="width: 35%; padding: 12px; background-color: rgba(38,38,39,0.5); border-radius: 10px; border: 1px solid ${changeColor}40;">
                      <p style="margin: 0 0 4px; font-family: ${BODY_FONT}; font-size: 9px; color: ${changeColor}; text-transform: uppercase; letter-spacing: 2px;">AHORA</p>
                      <p style="margin: 0; font-family: ${FONT_STACK}; font-size: 22px; font-weight: 800; color: ${COLORS.textPrimary};">
                        ${oddsToAmount(current)}
                      </p>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
          </table>
          ${
            isTarget
              ? `
          <p style="margin: 12px 0 0; font-family: ${BODY_FONT}; font-size: 13px; color: ${COLORS.tertiary}; text-align: center;">
            Tu objetivo de <strong>${oddsToAmount(targetOdds)}</strong> ha sido alcanzado
          </p>`
              : ""
          }
        </td>
      </tr>
    </table>`;
    })
    .join("");

  const count = movements.length;
  const hasTarget = movements.some((m) => m.targetHit);

  const heroSection = `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
      <tr>
        <td align="center" style="padding: 32px 0 8px;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-bottom: 16px;">
            <tr>
              <td style="padding: 6px 16px; background-color: rgba(${PRIMARY_RGB},0.12); border: 1px solid rgba(${PRIMARY_RGB},0.3); border-radius: 20px;">
                <span style="font-family: ${FONT_STACK}; font-size: 11px; font-weight: 800; color: ${COLORS.primary}; text-transform: uppercase; letter-spacing: 3px;">
                  WATCHLIST ALERT
                </span>
              </td>
            </tr>
          </table>

          <h1 style="margin: 0; font-family: ${FONT_STACK}; font-size: 32px; font-weight: 800; color: ${COLORS.textPrimary}; line-height: 1.1; text-transform: uppercase;">
            ${hasTarget ? "OBJETIVO" : "CUOTAS EN"}<br>
            <span style="color: ${COLORS.primary}; font-style: italic;">${hasTarget ? "ALCANZADO" : "MOVIMIENTO"}</span>
          </h1>

          <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top: 16px;">
            <tr>
              <td style="padding: 4px 12px; background-color: ${COLORS.cardBg}; border: 1px solid ${COLORS.outline}; border-radius: 8px;">
                <span style="font-family: ${BODY_FONT}; font-size: 11px; color: ${COLORS.textMuted};">
                  ${count} ${count === 1 ? "cuota" : "cuotas"} actualizada${count === 1 ? "" : "s"}
                </span>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>`;

  const sectionLabel = `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin: 24px 0 12px;">
      <tr>
        <td style="font-family: ${FONT_STACK}; font-size: 11px; color: rgba(${PRIMARY_RGB},0.6); text-transform: uppercase; letter-spacing: 4px; font-weight: 700;">
          MOVIMIENTOS DETECTADOS
        </td>
      </tr>
    </table>`;

  const ctaSection = `
    ${divider()}
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
      <tr>
        <td align="center" style="padding: 8px 0 0;">
          <p style="margin: 0 0 8px; font-family: ${BODY_FONT}; font-size: 13px; color: ${COLORS.textSecondary}; line-height: 1.5;">
            Revisa las cuotas actualizadas y toma tu decisi&oacute;n.
          </p>
        </td>
      </tr>
    </table>
    ${ctaButtonHero("VER MIS CUOTAS", ctaUrl)}`;

  return `${heroSection}${sectionLabel}${movementCards}${ctaSection}`;
}

export interface OddsMovementEmailDeps {
  db?: PrismaClient;
  /** Default: enqueueEmail (the BullMQ `email` queue; sent right away without REDIS_URL). */
  enqueue?: (data: EmailJobData) => Promise<EnqueueResult>;
}

/**
 * Queues one email for one user listing the price moves found in a run
 * (laneta-server sendOddsMovementEmail). An EmailLog row (queued) is created first;
 * the email worker moves it to sent or failed. Moves with unreadable prices are left
 * out; nothing is queued when none is left (returns null).
 *
 * One single job per user: the email differs per user, and a single job gets the
 * queue's retries (a batch job never retries). If the email can't be queued (Redis
 * unreachable) the row is marked failed and the error is thrown.
 */
export async function sendOddsMovementEmail(
  user: { id: string; email: string },
  movements: OddsMovementForEmail[],
  deps: OddsMovementEmailDeps = {},
): Promise<{ emailLogId: string } | null> {
  const moves = usable(movements);
  if (moves.length === 0) return null;
  const db = deps.db ?? prisma;
  const enqueue = deps.enqueue ?? ((data: EmailJobData) => enqueueEmail(data));

  const unsubscribeUrl = buildUnsubscribeUrl(user.id);
  const subject = await resolveSubject("odds_movement_alert", oddsMovementAlertSubject(moves), db);
  const preheaderText = moves.map((m) => `${m.selectionName}: ${oddsToAmount(m.previousOdds)} → ${oddsToAmount(m.currentOdds)}`).join(", ");
  // laneta-server linked to `${API_BASE_URL}/profile` (undefined there); the player app's profile page lists the watchlist.
  const html = baseLayout(oddsMovementAlertContent({ movements: moves, ctaUrl: new URL("/profile", getEmailConfig().appUrl).toString() }), {
    preheaderText,
    recipientEmail: user.email,
    unsubscribeUrl,
  });

  const emailLog = await db.emailLog.create({
    data: {
      userId: user.id,
      subject,
      recipient: user.email,
      status: "queued",
      contentJson: {
        type: "odds_movement_alert",
        movements: moves.map((m) => ({ selection: m.selectionName, event: m.eventName, from: m.previousOdds, to: m.currentOdds })),
      },
    },
    select: { id: true },
  });

  try {
    await enqueue({
      emailLogId: emailLog.id,
      to: user.email,
      subject,
      html,
      tags: [
        { name: "category", value: "odds_movement_alert" },
        { name: "email_log_id", value: emailLog.id },
      ],
      headers: {
        "X-Entity-Ref-ID": emailLog.id,
        "List-Unsubscribe": `<${unsubscribeUrl}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await db.emailLog.updateMany({ where: { id: emailLog.id, status: "queued" }, data: { status: "failed", errorMessage: message } });
    throw error;
  }
  return { emailLogId: emailLog.id };
}
