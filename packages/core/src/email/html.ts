import { getEmailConfig } from "./config";

// Shared email chrome, rewritten from laneta-server services/email/emailTemplates.js.
// The markup is kept the same so emails look exactly as they did.

// Brand colors: primary matches the laneta.ai logo (#CF3E81 → #DB496E gradient).
export const COLORS = {
  primary: "#DB496E",
  primaryLight: "#CF3E81",
  tertiary: "#3fff8b",
  tertiaryDim: "#24f07e",
  darkBg: "#0e0e0f",
  contentBg: "#1a191b",
  cardBg: "#201f21",
  cardBgHighest: "#262627",
  textPrimary: "#FFFFFF",
  textSecondary: "#adaaab",
  textMuted: "#767576",
  outline: "#484849",
} as const;

// RGB forms of COLORS.primary and COLORS.tertiary, for translucent backgrounds and borders.
export const PRIMARY_RGB = "219,73,110";
export const TERTIARY_RGB = "63,255,139";

export const FONT_STACK = "'Plus Jakarta Sans', 'Helvetica Neue', Arial, sans-serif";
export const BODY_FONT = "'Manrope', 'Helvetica Neue', Arial, sans-serif";

/** Escape HTML special characters. Use it on every dynamic value put into markup. */
export function esc(value: unknown): string {
  if (value == null) return "";
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Logo image above a text wordmark, so the brand shows even when images are blocked. */
function brandHeader(logoUrl: string): string {
  const imageBlock = logoUrl
    ? `
    <tr>
      <td align="center" style="padding: 0 0 12px;">
        <img src="${esc(logoUrl)}" width="56" height="56" alt="laneta.ai"
             style="display: block; width: 56px; height: 56px; border: 0; outline: none; text-decoration: none;" />
      </td>
    </tr>`
    : "";

  return `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0">
      ${imageBlock}
      <tr>
        <td align="center">
          <p style="margin: 0; font-family: ${FONT_STACK}; font-size: 20px; font-weight: 900; color: ${COLORS.textPrimary}; letter-spacing: 4px; text-transform: uppercase;">
            LANETA<span style="color: ${COLORS.primary};">.AI</span>
          </p>
        </td>
      </tr>
    </table>`;
}

/** Primary CTA button, full-width gradient. `text` is markup (entities allowed); `url` is escaped. */
export function ctaButtonHero(text: string, url: string): string {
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

/** "CONFIANZA IA" progress bar; the percentage is clamped to 0-100. */
export function confidenceBar(percentage: number, color?: string): string {
  const pct = Math.max(0, Math.min(100, Number(percentage) || 0));
  const barColor = color ?? (pct >= 85 ? COLORS.tertiary : COLORS.primary);
  const labelColor = pct >= 85 ? COLORS.tertiary : COLORS.primary;
  return `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin: 8px 0;">
      <tr>
        <td style="font-family: ${BODY_FONT}; font-size: 10px; color: ${COLORS.textMuted}; padding-bottom: 4px; letter-spacing: 1px;">CONFIANZA IA</td>
        <td align="right" style="font-family: ${BODY_FONT}; font-size: 10px; color: ${labelColor}; font-weight: 700; padding-bottom: 4px;">${pct.toFixed(1)}%</td>
      </tr>
      <tr>
        <td colspan="2" style="padding: 0;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color: rgba(72,72,73,0.2); border-radius: 4px;">
            <tr>
              <td style="width: ${pct}%; height: 6px; background-color: ${barColor}; border-radius: 4px; font-size: 0; line-height: 0;">&nbsp;</td>
              <td style="height: 6px; font-size: 0; line-height: 0;">&nbsp;</td>
            </tr>
          </table>
        </td>
      </tr>
    </table>`;
}

/** Secondary CTA button, outlined. */
export function ctaButtonOutline(text: string, url: string): string {
  const href = esc(url);
  return `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin: 16px 0;">
      <tr>
        <td align="center" style="border-radius: 12px; background-color: ${COLORS.cardBgHighest}; border: 1px solid ${COLORS.outline};">
          <!--[if mso]>
          <v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" href="${href}" style="height:48px;v-text-anchor:middle;width:100%;" arcsize="10%" fillcolor="${COLORS.cardBgHighest}" stroke="f">
            <v:textbox inset="0,0,0,0">
              <center style="color:#ffffff;font-family:${FONT_STACK};font-size:13px;font-weight:900;text-transform:uppercase;letter-spacing:2px;">${text}</center>
            </v:textbox>
          </v:roundrect>
          <![endif]-->
          <!--[if !mso]><!-->
          <a href="${href}" target="_blank" style="display: block; padding: 16px 24px; font-family: ${FONT_STACK}; font-size: 13px; font-weight: 900; color: #FFFFFF; text-decoration: none; border-radius: 12px; line-height: 1; text-transform: uppercase; letter-spacing: 2px; text-align: center;">
            ${text}
          </a>
          <!--<![endif]-->
        </td>
      </tr>
    </table>`;
}

/** Gradient divider line. */
export function divider(): string {
  return `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin: 24px 0;">
      <tr>
        <td style="height: 2px; background: linear-gradient(90deg, ${COLORS.primary}, ${COLORS.primaryLight}); font-size: 0; line-height: 0;">&nbsp;</td>
      </tr>
    </table>`;
}

export interface LayoutOptions {
  /** Hidden inbox preview text. */
  preheaderText?: string;
  /** Unsubscribe link in the footer. Default: the /unsubscribe page with no token. */
  unsubscribeUrl?: string;
  /** Shown in the footer as "Enviado a …". */
  recipientEmail?: string;
}

/** Full HTML document around a content fragment: header, content, footer. */
export function baseLayout(contentHtml: string, options: LayoutOptions = {}): string {
  const { clientUrl, logoUrl } = getEmailConfig();
  const preheaderText = options.preheaderText ?? "";
  const unsubscribeUrl = options.unsubscribeUrl ?? new URL("/unsubscribe", clientUrl).toString();
  const recipientEmail = options.recipientEmail ?? "";
  const logo = esc(logoUrl);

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
<body style="margin: 0; padding: 0; background-color: ${COLORS.darkBg}; font-family: ${BODY_FONT}; -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%;">
  ${preheaderText ? `<div style="display:none;font-size:1px;color:${COLORS.darkBg};line-height:1px;max-height:0px;max-width:0px;opacity:0;overflow:hidden;">${esc(preheaderText)}</div>` : ""}

  <!-- Outer wrapper -->
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color: ${COLORS.darkBg};">
    <tr>
      <td align="center" style="padding: 0 16px;">

        <!-- Main container 600px -->
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" style="max-width: 600px; width: 100%;">

          <!-- HEADER -->
          <tr>
            <td align="center" style="padding: 32px 24px 8px;">
              ${brandHeader(logoUrl)}
            </td>
          </tr>
          <tr>
            <td align="center" style="padding: 12px 24px 24px;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="background-color: ${COLORS.cardBgHighest}; border-radius: 6px; border: 1px solid ${COLORS.outline};">
                <tr>
                  <td style="padding: 4px 12px; font-family: ${BODY_FONT}; font-size: 9px; letter-spacing: 3px; color: ${COLORS.textMuted}; text-transform: uppercase;">
                    Se&ntilde;ales Alpha &bull; Acceso Exclusivo
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- CONTENT -->
          <tr>
            <td style="color: ${COLORS.textPrimary}; font-family: ${BODY_FONT}; font-size: 15px; line-height: 1.6;">
              ${contentHtml}
            </td>
          </tr>

          <!-- FOOTER -->
          <tr>
            <td style="padding: 0 24px;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-top: 1px solid ${COLORS.outline};">
                <tr><td style="height: 40px; font-size: 0; line-height: 0;">&nbsp;</td></tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding: 0 24px 32px; text-align: center;">
              <!-- Logo -->
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin: 0 auto 16px;">
                ${logo ? `<tr>
                  <td align="center" style="padding-bottom: 12px;">
                    <img src="${logo}" width="44" height="44" alt="laneta.ai" style="display: block; width: 44px; height: 44px; border: 0; outline: none; text-decoration: none;" />
                  </td>
                </tr>` : ""}
                <tr>
                  <td align="center">
                    <p style="margin: 0; font-family: ${FONT_STACK}; font-size: 16px; font-weight: 900; color: ${COLORS.textPrimary}; letter-spacing: 3px; text-transform: uppercase;">
                      LANETA<span style="color: ${COLORS.primary};">.AI</span>
                    </p>
                  </td>
                </tr>
              </table>
              <!-- Tagline -->
              <p style="margin: 0 0 20px; font-family: ${BODY_FONT}; font-size: 10px; color: ${COLORS.textMuted}; text-transform: uppercase; font-weight: 700; letter-spacing: 2px; max-width: 280px; margin-left: auto; margin-right: auto;">
                La precisi&oacute;n es la &uacute;nica moneda que aceptamos.
              </p>
              <!-- Recipient -->
              ${recipientEmail ? `<p style="margin: 0 0 16px; font-family: ${BODY_FONT}; font-size: 11px; color: ${COLORS.textMuted};">Enviado a <span style="color: ${COLORS.textSecondary};">${esc(recipientEmail)}</span></p>` : ""}
              <!-- Links -->
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin: 0 auto 20px;">
                <tr>
                  <td style="padding: 0 12px;">
                    <a href="#" style="font-family: ${BODY_FONT}; font-size: 10px; font-weight: 700; color: ${COLORS.textSecondary}; text-decoration: none; text-transform: uppercase; letter-spacing: 2px;">Privacidad</a>
                  </td>
                  <td style="width: 1px; height: 12px; background-color: ${COLORS.outline};">&nbsp;</td>
                  <td style="padding: 0 12px;">
                    <a href="#" style="font-family: ${BODY_FONT}; font-size: 10px; font-weight: 700; color: ${COLORS.textSecondary}; text-decoration: none; text-transform: uppercase; letter-spacing: 2px;">T&eacute;rminos</a>
                  </td>
                  <td style="width: 1px; height: 12px; background-color: ${COLORS.outline};">&nbsp;</td>
                  <td style="padding: 0 12px;">
                    <a href="${esc(unsubscribeUrl)}" style="font-family: ${BODY_FONT}; font-size: 10px; font-weight: 700; color: ${COLORS.primary}; text-decoration: none; text-transform: uppercase; letter-spacing: 2px;">Cancelar suscripci&oacute;n</a>
                  </td>
                </tr>
              </table>
              <!-- Copyright -->
              <p style="margin: 0; font-family: ${FONT_STACK}; font-size: 9px; color: ${COLORS.outline}; text-transform: uppercase; letter-spacing: 3px; font-weight: 900;">&copy; ${new Date().getFullYear()} LANETA<span style="color: ${COLORS.primary};">.AI</span></p>
            </td>
          </tr>

        </table>
        <!-- /Main container -->

      </td>
    </tr>
  </table>
</body>
</html>`;
}
