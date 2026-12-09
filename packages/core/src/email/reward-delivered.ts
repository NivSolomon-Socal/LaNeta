import { prisma, type PrismaClient } from "@laneta/db";
import { getEmailConfig } from "./config";
import { baseLayout, BODY_FONT, COLORS, esc, FONT_STACK } from "./html";
import { resolveSubject } from "./overrides";
import { sendWithRetry, type RetryOptions } from "./retry";
import { resendSender, type EmailSender } from "./sender";
import { buildUnsubscribeUrl } from "./unsubscribe";

// "Your reward is on the way", rewritten from laneta-server services/email
// (sendRewardDeliveredEmail, rewardDeliveredContent). Tremendous sends the card
// in its own email; this is our confirmation. The copy and markup are unchanged,
// except the subject: laneta-server wrote it with an HTML entity ("est&aacute;"),
// which showed up literally in mail clients.

export const REWARD_DELIVERED_SUBJECT = "Tu recompensa está en camino";
export const REWARD_DELIVERED_PREVIEW = "Tu tarjeta de regalo viene en camino.";

const PRIMARY_RGB = "219,73,110";

export interface RewardDeliveredParams {
  firstName?: string | null;
  stationName?: string | null;
  prizeName?: string | null;
  amount?: number | null;
  currency?: string | null;
  recipientEmail?: string | null;
  ctaUrl: string;
}

function ctaButtonHero(text: string, url: string): string {
  const href = esc(url);
  return `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin: 24px 0;">
      <tr>
        <td align="center" style="border-radius: 12px; background: linear-gradient(135deg, ${COLORS.primary}, ${COLORS.primaryLight}); border-top: 1px solid rgba(255,255,255,0.2);">
          <!--[if mso]>
          <v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" href="${href}" style="height:56px;v-text-anchor:middle;width:100%;" arcsize="10%" fillcolor="${COLORS.primary}" stroke="f">
            <v:textbox inset="0,0,0,0">
              <center style="color:#ffffff;font-family:${FONT_STACK};font-size:18px;font-weight:900;text-transform:uppercase;letter-spacing:2px;">${text}</center>
            </v:textbox>
          </v:roundrect>
          <![endif]-->
          <!--[if !mso]><!-->
          <a href="${href}" target="_blank" style="display: block; padding: 20px 32px; font-family: ${FONT_STACK}; font-size: 18px; font-weight: 900; color: #FFFFFF; text-decoration: none; border-radius: 12px; line-height: 1; text-transform: uppercase; letter-spacing: 2px; text-align: center;">
            ${text}
          </a>
          <!--<![endif]-->
        </td>
      </tr>
    </table>`;
}

/** The email body, without the shared header and footer (`baseLayout` adds them). */
export function rewardDeliveredContent(params: RewardDeliveredParams): string {
  const { firstName, stationName, prizeName, amount, currency, recipientEmail, ctaUrl } = params;
  const greeting = firstName ? `¡Felicidades, ${esc(firstName)}!` : "¡Tu recompensa está en camino!";
  const amountLabel = amount && currency ? `${Number(amount).toLocaleString("es-MX")} ${esc(currency)}` : esc(prizeName || "Tu recompensa");

  const hero = `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-bottom: 16px;">
      <tr>
        <td style="padding: 28px; background-color: ${COLORS.contentBg}; border-radius: 16px; border: 1px solid ${COLORS.outline};">
          <p style="margin: 0 0 12px; font-family: ${FONT_STACK}; font-size: 11px; font-weight: 900; color: ${COLORS.tertiary}; text-transform: uppercase; letter-spacing: 3px;">
            RECOMPENSA ENVIADA
          </p>
          <h1 style="margin: 0 0 12px; font-family: ${FONT_STACK}; font-size: 28px; font-weight: 900; color: ${COLORS.textPrimary};">
            ${greeting}
          </h1>
          <p style="margin: 0; font-family: ${BODY_FONT}; font-size: 15px; color: ${COLORS.textSecondary}; line-height: 1.6;">
            Acabamos de enviar tu <strong style="color: ${COLORS.textPrimary};">${amountLabel}</strong>
            ${stationName ? `de la estación <strong style="color: ${COLORS.textPrimary};">${esc(stationName)}</strong>` : ""}
            a tu correo <strong style="color: ${COLORS.textPrimary};">${esc(recipientEmail ?? "")}</strong>.
          </p>
        </td>
      </tr>
    </table>`;

  const next = `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color: ${COLORS.cardBg}; border-radius: 16px; border: 1px solid ${COLORS.outline}; margin-bottom: 16px;">
      <tr>
        <td style="padding: 24px;">
          <p style="margin: 0 0 12px; font-family: ${FONT_STACK}; font-size: 10px; font-weight: 900; color: ${COLORS.textMuted}; text-transform: uppercase; letter-spacing: 3px;">
            QUÉ SIGUE
          </p>
          <ol style="margin: 0; padding: 0 0 0 20px; font-family: ${BODY_FONT}; font-size: 14px; color: ${COLORS.textSecondary}; line-height: 1.7;">
            <li>Revisa tu bandeja de entrada — el correo viene de Tremendous.</li>
            <li>Haz clic en el botón para canjear tu tarjeta de regalo.</li>
            <li>Elige tu tarjeta (Visa, Mastercard u otras opciones disponibles).</li>
            <li>¡Listo! Usa tu tarjeta donde aceptan pagos digitales.</li>
          </ol>
        </td>
      </tr>
    </table>`;

  const tip = `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color: rgba(${PRIMARY_RGB},0.08); border: 1px solid rgba(${PRIMARY_RGB},0.25); border-radius: 12px; margin-bottom: 16px;">
      <tr>
        <td style="padding: 16px 20px;">
          <p style="margin: 0; font-family: ${BODY_FONT}; font-size: 13px; color: ${COLORS.textSecondary}; line-height: 1.5;">
            <strong style="color: ${COLORS.primary};">Consejo:</strong>
            si no ves el correo de Tremendous en unos minutos, revisa tu carpeta de spam.
          </p>
        </td>
      </tr>
    </table>`;

  return `${hero}${next}${tip}${ctaButtonHero("VER MI PERFIL", ctaUrl)}`;
}

export interface RewardDeliveredUser {
  id: string;
  email: string;
  firstName: string | null;
}

export interface RewardDeliveredReward {
  /** The order's id: the idempotency key, so the same delivery is never emailed twice. */
  orderId: string;
  stationName?: string | null;
  prizeName?: string | null;
  amount?: number | null;
  currency?: string | null;
  recipientEmail?: string | null;
}

export interface RewardDeliveredDeps {
  db?: PrismaClient;
  sender?: EmailSender;
  retry?: RetryOptions;
}

/**
 * Sends the "reward delivered" email and records it in EmailLog (queued → sent
 * or failed). Never throws: a failed email must not undo the order's delivery.
 * Returns true when Resend accepted it. Sent right away with the welcome
 * email's retries (laneta-server put it on the BullMQ email queue, which
 * isn't on `main` yet), once per order (idempotency key `reward_delivered:<orderId>`).
 */
export async function sendRewardDeliveredEmail(
  user: RewardDeliveredUser,
  reward: RewardDeliveredReward,
  deps: RewardDeliveredDeps = {},
): Promise<boolean> {
  if (!user.email) return false;
  const db = deps.db ?? prisma;
  try {
    const sender = deps.sender ?? resendSender();
    const { from, replyTo, appUrl } = getEmailConfig();
    const currency = reward.currency || "MXN";
    const unsubscribeUrl = buildUnsubscribeUrl(user.id);
    const html = baseLayout(
      rewardDeliveredContent({
        firstName: user.firstName,
        stationName: reward.stationName,
        prizeName: reward.prizeName,
        amount: reward.amount,
        currency,
        recipientEmail: reward.recipientEmail || user.email,
        ctaUrl: new URL("/profile", appUrl).toString(),
      }),
      { recipientEmail: user.email, unsubscribeUrl, preheaderText: REWARD_DELIVERED_PREVIEW },
    );
    const subject = await resolveSubject("promotion", REWARD_DELIVERED_SUBJECT, db);

    const emailLog = await db.emailLog.create({
      data: {
        userId: user.id,
        subject,
        recipient: user.email,
        status: "queued",
        contentJson: { type: "reward_delivered", stationName: reward.stationName ?? null, amount: reward.amount ?? null, currency },
      },
      select: { id: true },
    });

    const result = await sendWithRetry(
      sender,
      {
        from,
        to: user.email,
        replyTo,
        subject,
        html,
        tags: [
          { name: "category", value: "reward_delivered" },
          { name: "email_log_id", value: emailLog.id },
        ],
        headers: {
          "X-Entity-Ref-ID": emailLog.id,
          "List-Unsubscribe": `<${unsubscribeUrl}>`,
          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        },
      },
      { ...deps.retry, idempotencyKey: `reward_delivered:${reward.orderId}` },
    );

    // Each write applies only while the row is still "queued": the Resend webhook may have moved it on.
    if (!result.ok) {
      await db.emailLog.updateMany({ where: { id: emailLog.id, status: "queued" }, data: { status: "failed", errorMessage: result.error } });
      console.error(`[email] reward delivered to user ${user.id} failed: ${result.error}`);
      return false;
    }
    const { count } = await db.emailLog.updateMany({
      where: { id: emailLog.id, status: "queued" },
      data: { status: "sent", resendMessageId: result.id, sentAt: new Date() },
    });
    if (count === 0) await db.emailLog.updateMany({ where: { id: emailLog.id, resendMessageId: null }, data: { resendMessageId: result.id } });
    return true;
  } catch (error) {
    console.error(`[email] reward delivered to user ${user.id} failed:`, error);
    return false;
  }
}
