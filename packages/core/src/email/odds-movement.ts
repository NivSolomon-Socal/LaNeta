import { prisma, type PrismaClient } from "@laneta/db";
import { getEmailConfig } from "./config";
import { baseLayout, BODY_FONT, COLORS, ctaButtonHero, divider, esc, FONT_STACK, PRIMARY_RGB, TERTIARY_RGB } from "./html";
import { resolveSubject } from "./overrides";
import { buildUnsubscribeUrl } from "./unsubscribe";

// Odds-movement email, rewritten from laneta-server services/email/emailService.js
// (sendOddsMovementEmail) and emailTemplates.js (oddsMovementAlertContent, oddsToAmount).
// Markup and copy are unchanged.
//
// laneta-server's version never sent anything: it built the call-to-action link from
// `API_BASE_URL`, a variable that is not defined in that file, so every send threw a
// ReferenceError that its own try/catch logged. The link here is the client's /profile
// page, like laneta-server's reward email.

/** One watched selection whose odds moved (what oddsWatchlistScheduler passed along). */
export interface OddsMovement {
  eventId: string;
  selectionName: string;
  eventName: string;
  previousOdds: number;
  currentOdds: number;
  /** currentOdds - previousOdds. */
  change: number;
  changePercent: number;
  targetOdds?: number | null;
  /** The odds crossed the user's target price. */
  targetHit: boolean;
}

/** What the email queue takes (`enqueueEmail` in @laneta/core/email-queue accepts it). */
export interface QueuedEmailItem {
  emailLogId: string;
  to: string;
  subject: string;
  html: string;
  tags: { name: string; value: string }[];
  headers: Record<string, string>;
}

/** "$2,100" for decimal odds 2.10: what a $1,000 stake would return. */
export function oddsToAmount(odds: unknown): string {
  const n = Number.parseFloat(String(odds));
  if (!n || !Number.isFinite(n)) return "$0";
  return `$${Math.round(n * 1000).toLocaleString("en-US")}`;
}

/** Target hit: "🎯 Objetivo alcanzado: <selection>"; one movement: "Cuota en movimiento: <selection>"; else "<n> cuotas en movimiento". */
export function oddsMovementSubject(movements: Pick<OddsMovement, "selectionName" | "targetHit">[]): string {
  if (movements.some((m) => m.targetHit)) return `🎯 Objetivo alcanzado: ${movements[0]!.selectionName}`;
  return movements.length === 1 ? `Cuota en movimiento: ${movements[0]!.selectionName}` : `${movements.length} cuotas en movimiento`;
}

/** The email body (inside baseLayout). */
export function oddsMovementAlertContent(movements: OddsMovement[], options: { ctaUrl?: string } = {}): string {
  const url = options.ctaUrl ?? getEmailConfig().clientUrl;

  if (movements.length === 0) {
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
    ${ctaButtonHero("VER MIS CUOTAS", url)}`;

  return `${heroSection}${sectionLabel}${movementCards}${ctaSection}`;
}

export interface OddsMovementEmailDeps {
  db?: PrismaClient;
  /** Puts the email on the queue: `enqueueEmail` from @laneta/core/email-queue. */
  enqueue: (job: { batch: QueuedEmailItem[] }) => Promise<unknown>;
}

export interface OddsMovementRecipient {
  id: string;
  email: string;
}

/**
 * One email to one user with all their odds movements (laneta-server sendOddsMovementEmail):
 * movements with an unreadable price are dropped, the subject goes through
 * `resolveSubject("odds_movement_alert")`, one `queued` EmailLog row is written, and the
 * email is queued with the usual tags and unsubscribe headers. Returns the EmailLog id,
 * or null when there was nothing to send. Failures after the row exists mark it `failed`.
 */
export async function sendOddsMovementEmail(
  user: OddsMovementRecipient,
  movements: OddsMovement[],
  deps: OddsMovementEmailDeps,
): Promise<string | null> {
  const db = deps.db ?? prisma;
  const valid = movements.filter((m) => Number.isFinite(m.previousOdds) && Number.isFinite(m.currentOdds));
  if (valid.length === 0) return null;

  const unsubscribeUrl = buildUnsubscribeUrl(user.id);
  const subject = await resolveSubject("odds_movement_alert", oddsMovementSubject(valid), db);
  const preheaderText = valid.map((m) => `${m.selectionName}: ${oddsToAmount(m.previousOdds)} → ${oddsToAmount(m.currentOdds)}`).join(", ");
  const html = baseLayout(oddsMovementAlertContent(valid, { ctaUrl: new URL("/profile", getEmailConfig().clientUrl).toString() }), {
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
        movements: valid.map((m) => ({ selection: m.selectionName, event: m.eventName, from: m.previousOdds, to: m.currentOdds })),
      },
    },
    select: { id: true },
  });

  try {
    await deps.enqueue({
      batch: [
        {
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
        },
      ],
    });
  } catch (error) {
    await db.emailLog.updateMany({
      where: { id: emailLog.id, status: "queued" },
      data: { status: "failed", errorMessage: `not queued: ${error instanceof Error ? error.message : String(error)}` },
    });
    throw error;
  }
  return emailLog.id;
}
