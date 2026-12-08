import { getEmailConfig } from "./config";
import { baseLayout, BODY_FONT, COLORS, ctaButtonOutline, divider, esc, FONT_STACK, TERTIARY_RGB } from "./html";

// Welcome and new-signup emails, rewritten from laneta-server
// services/email/emailTemplates.js (welcomeContent, adminNewUserContent).
// The markup and copy are unchanged.

export const WELCOME_SUBJECT = "¡Importante! Una pregunta antes de empezar";
export const WELCOME_PREVIEW = "¿NFL, NBA o fútbol? respóndeme con una palabra.";

export interface WelcomeParams {
  firstName?: string | null;
  recipientEmail?: string;
  unsubscribeUrl?: string;
  preheaderText?: string;
}

/**
 * Welcome email, "Direct Line" design: one question, answered with one word
 * (NFL / NBA / fútbol), so the founder can reply personally.
 * A full HTML document with its own look; it doesn't use baseLayout.
 */
export function welcomeEmailHtml({ firstName, recipientEmail, unsubscribeUrl, preheaderText }: WelcomeParams = {}): string {
  const { appUrl, clientUrl, founderPhotoUrl } = getEmailConfig();
  const safeFirstName = esc(firstName) || "estratega";
  const unsubUrl = unsubscribeUrl ?? new URL("/unsubscribe", clientUrl).toString();
  const preheader = preheaderText ?? WELCOME_PREVIEW;

  // Sport chips link to the app's sport pages. The UTM params mark the welcome-email cohort.
  const chipUrl = (path: string, content: string) =>
    `${appUrl}/${path}?utm_source=email&utm_medium=welcome&utm_campaign=v2_directline&utm_content=${content}`;

  // Palette local to this template; the other emails use the pink palette in html.ts.
  const V2 = {
    outerBg: "#0a0a0a",
    contentBg: "#0f0f0f",
    cardBg: "#141414",
    cardBgHigh: "#1a1a1a",
    outline: "#1f1f1f",
    outlineSoft: "#262626",
    textPrimary: "#fafafa",
    textSecondary: "#a3a3a3",
    textMuted: "#737373",
    textDim: "#525252",
    primary: "#ff6b35",
    pink: "#ff3b8e",
  } as const;
  const FONT = "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";
  const MONO = "'JetBrains Mono', 'SF Mono', Menlo, Consolas, ui-monospace, monospace";
  const HAND = "'Caveat', 'Brush Script MT', 'Apple Chancery', cursive";

  const chip = (sport: string, tag: string, href: string) => `
                  <td valign="top" align="center" style="width: 33.33%; padding: 0;">
                    <a href="${esc(href)}" target="_blank" style="display: block; text-decoration: none; text-align: center; padding: 14px 8px; background-color: ${V2.cardBgHigh}; border: 1px solid ${V2.outlineSoft}; border-radius: 12px; color: ${V2.textPrimary}; font-family: ${FONT};">
                      <span style="display: block; font-family: ${FONT}; font-size: 16px; font-weight: 800; letter-spacing: 0.5px; color: ${V2.textPrimary}; margin: 0 0 4px;">${sport}</span>
                      <span style="display: block; font-family: ${MONO}; font-size: 9px; color: ${V2.textMuted}; letter-spacing: 1.5px; text-transform: uppercase;">${tag}</span>
                    </a>
                  </td>`;
  const gap = `<td style="width: 10px; font-size: 0; line-height: 0;">&nbsp;</td>`;

  const avatar = founderPhotoUrl
    ? `
                    <img src="${esc(founderPhotoUrl)}" alt="Diego" width="56" height="56" style="display: block; width: 56px; height: 56px; border-radius: 28px; object-fit: cover; border: 0; outline: none; text-decoration: none; background-color: ${V2.cardBgHigh};" />
                    `
    : `
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="56" height="56" bgcolor="${V2.primary}" style="width: 56px; height: 56px; background-color: ${V2.primary}; background-image: linear-gradient(135deg, ${V2.primary} 0%, ${V2.pink} 100%); border-radius: 28px;">
                      <tr>
                        <td align="center" valign="middle" height="56" style="width: 56px; height: 56px; font-family: ${FONT}; font-size: 20px; font-weight: 900; color: #0a0a0a; line-height: 56px; text-align: center;">DP</td>
                      </tr>
                    </table>
                    `;

  return `<!DOCTYPE html>
<html lang="es" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="X-UA-Compatible" content="IE=edge">
  <meta name="color-scheme" content="dark">
  <meta name="supported-color-schemes" content="dark">
  <title>laneta.ai</title>
  <!--[if mso]>
  <noscript>
    <xml>
      <o:OfficeDocumentSettings>
        <o:PixelsPerInch>96</o:PixelsPerInch>
      </o:OfficeDocumentSettings>
    </xml>
  </noscript>
  <![endif]-->
</head>
<body style="margin: 0; padding: 0; background-color: ${V2.outerBg}; font-family: ${FONT}; -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%;">
  <div style="display:none;font-size:1px;color:${V2.outerBg};line-height:1px;max-height:0px;max-width:0px;opacity:0;overflow:hidden;">${esc(preheader)}</div>

  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color: ${V2.outerBg};">
    <tr>
      <td align="center" style="padding: 32px 16px 24px;">

        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" style="max-width: 600px; width: 100%;">

          <!-- 2. Greeting -->
          <tr>
            <td style="padding: 0 0 24px;">
              <p style="margin: 0; font-family: ${FONT}; font-size: 17px; line-height: 1.55; color: ${V2.textPrimary}; mso-line-height-rule: exactly;">
                Hola ${safeFirstName},
              </p>
            </td>
          </tr>

          <!-- 3. Founder intro -->
          <tr>
            <td style="padding: 0 0 20px;">
              <p style="margin: 0; font-family: ${FONT}; font-size: 17px; line-height: 1.6; color: ${V2.textPrimary}; mso-line-height-rule: exactly;">
                Soy <strong style="font-weight: 700; color: ${V2.textPrimary};">Diego Pferno</strong>, fundador de laneta.ai. No te voy a dar el tour. Te voy a hacer una pregunta.
              </p>
            </td>
          </tr>

          <!-- 4. Bridge paragraph -->
          <tr>
            <td style="padding: 0 0 36px;">
              <p style="margin: 0; font-family: ${FONT}; font-size: 17px; line-height: 1.6; color: ${V2.textSecondary}; mso-line-height-rule: exactly;">
                Mi terminal procesa 8,400 mercados por minuto. Si te mando todo, te ahogas. Si te mando lo que de verdad te importa, ganas. Por eso &mdash;
              </p>
            </td>
          </tr>

          <!-- 5. THE Question card — the hero element -->
          <tr>
            <td style="padding: 0 0 28px;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color: ${V2.contentBg}; border: 1px solid ${V2.outline}; border-radius: 20px;">
                <tr>
                  <td style="padding: 32px 24px;">
                    <p style="margin: 0 0 14px; font-family: ${MONO}; font-size: 10px; font-weight: 700; color: ${V2.primary}; letter-spacing: 3px; text-transform: uppercase; mso-line-height-rule: exactly;">UNA PREGUNTA &middot; UNA PALABRA</p>
                    <h1 style="margin: 0 0 24px; font-family: ${FONT}; font-size: 32px; font-weight: 800; letter-spacing: -1px; line-height: 1.05; color: ${V2.textPrimary}; mso-line-height-rule: exactly;">
                      &iquest;De qu&eacute; <em style="color: ${V2.primary}; font-style: italic; text-shadow: 0 0 30px rgba(255,107,53,0.4);">deporte</em> vives?
                    </h1>
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin: 0 0 18px;">
                      <tr>
${chip("NFL", "DOMINGO", chipUrl("americano", "nfl"))}
${gap}
${chip("NBA", "DIARIO", chipUrl("basketball", "nba"))}
${gap}
${chip("F&uacute;tbol", "LIGA MX", chipUrl("futbol", "futbol"))}
                      </tr>
                    </table>
                    <p style="margin: 0; font-family: ${MONO}; font-size: 12px; line-height: 1.5; color: ${V2.textMuted}; letter-spacing: 1px; text-align: center; mso-line-height-rule: exactly;">&#8627; TOCA &middot; O RESPONDE CON UNA PALABRA</p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- 6. Promise -->
          <tr>
            <td style="padding: 0 0 12px;">
              <p style="margin: 0; font-family: ${FONT}; font-size: 15px; line-height: 1.65; color: ${V2.textPrimary}; mso-line-height-rule: exactly;">
                Te contesto <strong style="font-weight: 700; color: ${V2.textPrimary};">yo, en menos de 24h</strong>, con las <span style="color: ${V2.primary}; font-weight: 700;">3 jugadas</span> que mi sistema marc&oacute; esta semana para esa vertical, con confianza superior al 84%.
              </p>
            </td>
          </tr>

          <!-- 7. Sign-off: avatar + handwritten signature -->
          <tr>
            <td style="padding: 0 0 8px;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td valign="bottom" style="width: 56px; padding-right: 16px;">
                    ${avatar}
                  </td>
                  <td valign="bottom" style="padding-bottom: 4px;">
                    <span style="display: inline-block; font-family: ${HAND}; font-size: 38px; line-height: 1; color: ${V2.textPrimary}; transform: rotate(-3deg); -webkit-transform: rotate(-3deg);">Diego ps.</span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- 8. Founder title (indented to align under signature) -->
          <tr>
            <td style="padding: 0 0 32px 72px;">
              <p style="margin: 0; font-family: ${MONO}; font-size: 10px; font-weight: 700; color: ${V2.textMuted}; letter-spacing: 2px; text-transform: uppercase; mso-line-height-rule: exactly;">FUNDADOR &middot; LANETA.AI</p>
            </td>
          </tr>

          <!-- 9. Quiet fallback CTA -->
          <tr>
            <td style="padding: 0 0 16px;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color: ${V2.cardBg}; border: 1px dashed ${V2.outlineSoft}; border-radius: 12px;">
                <tr>
                  <td style="padding: 14px 16px;">
                    <p style="margin: 0; font-family: ${FONT}; font-size: 12px; line-height: 1.6; color: ${V2.textSecondary}; mso-line-height-rule: exactly;">
                      &iquest;Prefieres explorar la terminal antes de responder? <a href="${esc(appUrl)}" target="_blank" style="color: ${V2.primary}; font-weight: 700; text-decoration: underline;">entra aqu&iacute; &#8599;</a>
                    </p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- 10. P.D. -->
          <tr>
            <td style="padding: 0 0 32px;">
              <p style="margin: 0; font-family: ${FONT}; font-size: 12px; line-height: 1.6; color: ${V2.textMuted}; mso-line-height-rule: exactly;">
                <span style="color: ${V2.textSecondary}; font-weight: 700;">P.D.</span> Si no es para ti, responde &ldquo;no&rdquo; y te saco. Prefiero 100 personas que contestan que 10,000 que ignoran.
              </p>
            </td>
          </tr>

          <!-- Minimal footer: recipient + unsubscribe -->
          <tr>
            <td style="padding: 24px 0 0; border-top: 1px solid ${V2.outline};">
              ${recipientEmail ? `<p style="margin: 0 0 8px; font-family: ${FONT}; font-size: 11px; line-height: 1.5; color: ${V2.textDim}; mso-line-height-rule: exactly;">Enviado a <span style="color: ${V2.textMuted};">${esc(recipientEmail)}</span></p>` : ""}
              <p style="margin: 0; font-family: ${FONT}; font-size: 11px; line-height: 1.5; color: ${V2.textDim}; mso-line-height-rule: exactly;">
                <a href="${esc(unsubUrl)}" target="_blank" style="color: ${V2.textMuted}; text-decoration: underline;">Cancelar suscripci&oacute;n</a>
              </p>
            </td>
          </tr>

        </table>

      </td>
    </tr>
  </table>
</body>
</html>`;
}

export interface AdminNewUserParams {
  name: string;
  email: string;
  userId: string;
  signupMethod?: string | null;
}

export function adminNewUserSubject(email: string): string {
  return `New signup: ${email}`;
}

/** New-signup notification for the team: name, email, user id, signup method, link to admin. */
export function adminNewUserEmailHtml({ name, email, userId, signupMethod }: AdminNewUserParams): string {
  const { adminUrl } = getEmailConfig();
  const rows = [
    { label: "NAME", value: esc(name) || "N/A", color: COLORS.textPrimary, mono: false },
    { label: "EMAIL", value: esc(email), color: COLORS.tertiary, mono: false },
    { label: "USER ID", value: esc(userId), color: undefined, mono: true },
    { label: "METHOD", value: esc(signupMethod || "email").toUpperCase(), color: COLORS.primary, mono: false },
  ];

  const tableRows = rows
    .map(
      (r) => `
    <tr>
      <td style="padding: 14px 16px; border-bottom: 1px solid ${COLORS.outline};">
        <p style="margin: 0 0 4px; font-family: ${BODY_FONT}; font-size: 10px; color: ${COLORS.textMuted}; text-transform: uppercase; letter-spacing: 2px;">${r.label}</p>
        <p style="margin: 0; font-family: ${r.mono ? "'SF Mono','Fira Code',monospace" : FONT_STACK}; font-size: ${r.mono ? "12px" : "15px"}; font-weight: ${r.mono ? "400" : "700"}; color: ${r.color ?? COLORS.textSecondary};">${r.value}</p>
      </td>
    </tr>`,
    )
    .join("");

  const userUrl = `${adminUrl.replace(/\/+$/, "")}/users/${encodeURIComponent(userId)}`;

  const content = `
    <!-- Header badge -->
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-bottom: 24px;">
      <tr>
        <td align="center" style="padding: 0 24px;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="background-color: rgba(${TERTIARY_RGB},0.08); border: 1px solid rgba(${TERTIARY_RGB},0.2); border-radius: 12px;">
            <tr>
              <td style="padding: 8px 20px; font-family: ${FONT_STACK}; font-size: 11px; font-weight: 800; color: ${COLORS.tertiary}; text-transform: uppercase; letter-spacing: 3px;">
                NEW SIGNUP
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>

    <!-- Title -->
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
      <tr>
        <td style="padding: 0 24px 24px;">
          <h2 style="margin: 0; font-family: ${FONT_STACK}; font-size: 22px; font-weight: 900; color: ${COLORS.textPrimary}; text-align: center;">
            A new user just joined
          </h2>
        </td>
      </tr>
    </table>

    ${divider()}

    <!-- User details card -->
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin: 0 0 24px;">
      <tr>
        <td style="padding: 0 24px;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color: ${COLORS.contentBg}; border-radius: 16px; border: 1px solid ${COLORS.outline};">
            ${tableRows}
          </table>
        </td>
      </tr>
    </table>

    <!-- CTA -->
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
      <tr>
        <td style="padding: 0 24px;">
          ${ctaButtonOutline("VIEW IN ADMIN", userUrl)}
        </td>
      </tr>
    </table>`;

  return baseLayout(content, { preheaderText: adminNewUserSubject(email) });
}
