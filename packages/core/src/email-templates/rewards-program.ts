import { getEmailConfig } from "../email/config";
import { esc } from "../email/html";

// Rewards program announcement, ported from laneta-server
// services/email/emailTemplates.js (rewardsProgramContent and its constants).
// Markup and copy unchanged, except the founder photo: unset means the initials
// badge (no stock-photo default), as in packages/core/src/email/config.ts.

export const REWARDS_PROGRAM_SUBJECT = "🎮 nueva misión · +$1,150$ 🎁";
export const REWARDS_PROGRAM_PREVIEW = "Tu primera misi&oacute;n vale $1,150$.";

/** Caliente affiliate landing URL; the user's network (var1) and clickId (var2) are appended per send. */
export function calienteAffiliateBaseUrl(): string {
  return (
    process.env.CALIENTE_AFFILIATE_URL?.trim() ||
    process.env.NEXT_PUBLIC_CALIENTE_BASE_URL?.trim() ||
    "https://www.caliente.mx/ofertas/apuestas-deportivas/?member=iosptmedcal&profile=gon"
  );
}

/** Appends var1=network and var2=clickId. Without tracking the base URL is returned unchanged. */
export function buildCalienteAffiliateUrl({ clickId, network }: { clickId?: string | null; network?: string | null } = {}): string {
  const base = calienteAffiliateBaseUrl();
  const sep = base.includes("?") ? "&" : "?";
  const params: string[] = [];
  if (network) params.push(`var1=${encodeURIComponent(network)}`);
  if (clickId) params.push(`var2=${encodeURIComponent(clickId)}`);
  return params.length === 0 ? base : `${base}${sep}${params.join("&")}`;
}

export interface RewardsProgramParams {
  firstName?: string | null;
  ctaUrl?: string;
  clickId?: string | null;
  network?: string | null;
  recipientEmail?: string;
  unsubscribeUrl?: string;
  preheaderText?: string;
}

export function rewardsProgramContent({ firstName, ctaUrl, clickId, network, recipientEmail, unsubscribeUrl, preheaderText }: RewardsProgramParams = {}): string {
  const { clientUrl, founderPhotoUrl } = getEmailConfig();
  const FOUNDER_PHOTO_URL = founderPhotoUrl;
  const FOUNDER_NAME = process.env.FOUNDER_NAME?.trim() || "Diego";
  // No JS-side `.toUpperCase()` on firstName — the pill uses CSS
  // `text-transform: uppercase` instead. This lets the same renderer be reused
  // by systemTemplateRenderers.js with `firstName='{{firstName}}'` (a literal
  // Mustache placeholder), which would otherwise become `{{FIRSTNAME}}` and
  // fail to substitute at campaign render time.
  const safeFirstName = esc(firstName) || 'estratega';
  const url = ctaUrl || buildCalienteAffiliateUrl({ clickId, network });
  const unsubUrl = unsubscribeUrl || `${clientUrl}/unsubscribe`;
  const preheader = preheaderText || REWARDS_PROGRAM_PREVIEW;

  // V4 Arcade palette — local so we don't disturb the pink-accent transactional palette.
  const T = {
    outerBg: '#0a0a0a',
    contentBg: '#0f0f0f',
    cardBg: '#141414',
    outline: '#1f1f1f',
    outlineSoft: '#262626',
    textPrimary: '#fafafa',
    textSecondary: '#a3a3a3',
    textMuted: '#737373',
    textDim: '#525252',
    primary: '#ff6b35',
    pink: '#ff3b8e',
  };
  const FONT = "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";
  const MONO = "'JetBrains Mono', 'SF Mono', Menlo, Consolas, ui-monospace, monospace";
  const HAND = "'Caveat', 'Brush Script MT', 'Apple Chancery', cursive";

  // 3-col mission row: [mission cell] [arrow] [reward stack]
  const missionRow = ({ chip, title, sub, reward, isFirst }: { chip: string; title: string; sub: string; reward: string; isFirst: boolean }) => `
                <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="${isFirst ? '' : `border-top: 1px solid ${T.outline};`}">
                  <tr>
                    <td valign="middle" style="padding: 12px 0; width: 46%;">
                      <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                        <tr>
                          <td valign="top" style="width: 32px; padding-right: 10px;">
                            <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="22" height="22" bgcolor="#000000" style="background-color: #000000; border: 1px solid ${T.outlineSoft}; border-radius: 6px;">
                              <tr>
                                <td align="center" valign="middle" height="22" style="height: 22px; font-family: ${MONO}; font-size: 9px; font-weight: 800; color: ${T.primary}; letter-spacing: 0.5px; line-height: 22px;">${chip}</td>
                              </tr>
                            </table>
                          </td>
                          <td valign="top">
                            <p style="margin: 0; font-family: ${FONT}; font-size: 13px; line-height: 1.3; font-weight: 700; color: ${T.textPrimary}; mso-line-height-rule: exactly;">${title}</p>
                            <p style="margin: 2px 0 0; font-family: ${MONO}; font-size: 9px; color: ${T.textMuted}; letter-spacing: 0.5px; mso-line-height-rule: exactly;">${sub}</p>
                          </td>
                        </tr>
                      </table>
                    </td>
                    <td valign="middle" align="center" style="width: 8%; padding: 12px 0;">
                      <span style="font-family: ${FONT}; font-size: 18px; font-weight: 900; color: ${T.primary};">&rarr;</span>
                    </td>
                    <td valign="middle" style="width: 46%; padding: 12px 0;">
                      ${reward}
                    </td>
                  </tr>
                </table>`;

  return `<!DOCTYPE html>
<html lang="es" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="X-UA-Compatible" content="IE=edge">
  <meta name="color-scheme" content="dark">
  <meta name="supported-color-schemes" content="dark">
  <title>laneta.ai &middot; Recompensas</title>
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
<body style="margin: 0; padding: 0; background-color: ${T.outerBg}; font-family: ${FONT}; -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%;">
  <div style="display:none;font-size:1px;color:${T.outerBg};line-height:1px;max-height:0px;max-width:0px;opacity:0;overflow:hidden;">${esc(preheader)}</div>

  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color: ${T.outerBg};">
    <tr>
      <td align="center" style="padding: 32px 16px 24px;">

        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" style="max-width: 600px; width: 100%;">

          <!-- 1. Cabinet -->
          <tr>
            <td style="padding: 0 0 18px;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" bgcolor="#000000" style="background-color: #000000; border: 1px solid ${T.outlineSoft}; border-radius: 18px;">
                <tr>
                  <td style="padding: 6px;">

                    <!-- Marquee -->
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" bgcolor="${T.primary}" style="background-color: ${T.primary}; background-image: linear-gradient(180deg, ${T.primary} 0%, ${T.pink} 100%); border-radius: 12px 12px 0 0;">
                      <tr>
                        <td style="padding: 8px 14px;">
                          <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
                            <tr>
                              <td valign="middle" align="left" style="font-family: ${MONO}; font-size: 10px; font-weight: 800; color: #000000; letter-spacing: 3px;">★ LANETA</td>
                            </tr>
                          </table>
                        </td>
                      </tr>
                    </table>

                    <!-- Screen -->
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" bgcolor="#000000" style="background-color: #000000; border-radius: 0 0 12px 12px;">
                      <tr>
                        <td align="center" style="padding: 22px 18px 24px;">
                          <p style="margin: 0 0 12px; font-family: ${MONO}; font-size: 10px; font-weight: 700; color: ${T.primary}; letter-spacing: 4px; mso-line-height-rule: exactly;">&#127873; &middot; NIVEL 01 &middot; MISI&Oacute;N ABIERTA &middot; &#127873;</p>

                          <p style="margin: 0 0 4px; font-family: ${FONT}; font-size: 10px; font-weight: 800; color: ${T.textSecondary}; letter-spacing: 4px; mso-line-height-rule: exactly;">INSERTA</p>
                          <p style="margin: 0 0 4px; font-family: ${FONT}; font-size: 36px; font-weight: 900; line-height: 1; letter-spacing: -1.5px; color: ${T.textPrimary}; mso-line-height-rule: exactly;">3 <span style="color: ${T.primary};">MIN</span></p>

                          <p style="margin: 14px 0; font-family: ${MONO}; font-size: 11px; font-weight: 700; color: ${T.textMuted}; letter-spacing: 4px; mso-line-height-rule: exactly;">&mdash;&mdash; OBT&Eacute;N &mdash;&mdash;</p>

                          <p style="margin: 0 0 10px; font-family: ${FONT}; font-size: 48px; font-weight: 900; line-height: 1; letter-spacing: -2.5px; color: ${T.primary}; text-shadow: 0 0 40px rgba(255,107,53,0.4); mso-line-height-rule: exactly;">
                            &#127873; $1,150
                            <span style="font-size: 18px; color: ${T.textMuted}; font-weight: 600; letter-spacing: 0;">$</span>
                          </p>

                          <p style="margin: 6px 0 0; padding: 0 8px; font-family: ${MONO}; font-size: 11px; line-height: 1.6; color: ${T.textSecondary}; letter-spacing: 1.5px; mso-line-height-rule: exactly;">
                            50 pts laneta = <strong style="color: ${T.primary}; font-weight: 700;">$50$ en cr&eacute;ditos Visa</strong> &#128179;
                            <br/>+ <strong style="color: ${T.textPrimary}; font-weight: 700;">$1,000$ bono Caliente</strong> &#127873;
                            <br/>+ <strong style="color: ${T.primary}; font-weight: 700;">$100$ Visa por depositar</strong> &#128179;
                          </p>

                        </td>
                      </tr>
                    </table>

                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- 2. Mission rows -->
          <tr>
            <td style="padding: 0 0 18px;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color: ${T.contentBg}; border: 1px solid ${T.outline}; border-radius: 12px;">
                <tr>
                  <td style="padding: 14px;">
                    <!-- Header -->
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-bottom: 4px;">
                      <tr>
                        <td align="left" style="width: 46%; font-family: ${MONO}; font-size: 9px; font-weight: 700; color: ${T.textMuted}; letter-spacing: 2px;">P1 &middot; OBJETIVO</td>
                        <td style="width: 8%;">&nbsp;</td>
                        <td align="left" style="width: 46%; font-family: ${MONO}; font-size: 9px; font-weight: 700; color: ${T.textMuted}; letter-spacing: 2px;">&#127873; RECOMPENSA</td>
                      </tr>
                    </table>

                    ${missionRow({
                      chip: '01',
                      title: 'Reg&iacute;strate en Caliente.mx',
                      sub: 'alta + verifica',
                      isFirst: true,
                      reward: `
                        <p style="margin: 0; font-family: ${FONT}; mso-line-height-rule: exactly;">
                          <span style="font-size: 16px; font-weight: 900; color: ${T.textPrimary}; letter-spacing: -0.5px;">$1,000</span>
                          <span style="font-family: ${MONO}; font-size: 9px; color: ${T.textSecondary}; letter-spacing: 1px;"> &#127873; CALIENTE</span>
                        </p>
                        <p style="margin: 2px 0 0; font-family: ${FONT}; mso-line-height-rule: exactly;">
                          <span style="font-size: 16px; font-weight: 900; color: ${T.primary}; letter-spacing: -0.5px;">+50</span>
                          <span style="font-family: ${MONO}; font-size: 9px; color: ${T.textSecondary}; letter-spacing: 1px;"> PTS LANETA</span>
                        </p>
                        <p style="margin: 2px 0 0; font-family: ${MONO}; font-size: 9px; color: ${T.textMuted}; letter-spacing: 0.3px;">= $50$ &#128179; Visa</p>`,
                    })}

                    ${missionRow({
                      chip: '02',
                      title: 'Primer dep&oacute;sito',
                      sub: 'cualquier monto, una vez',
                      isFirst: false,
                      reward: `
                        <p style="margin: 0; font-family: ${FONT}; mso-line-height-rule: exactly;">
                          <span style="font-size: 16px; font-weight: 900; color: ${T.primary}; letter-spacing: -0.5px;">+100</span>
                          <span style="font-family: ${MONO}; font-size: 9px; color: ${T.textSecondary}; letter-spacing: 1px;"> PTS LANETA</span>
                        </p>
                        <p style="margin: 2px 0 0; font-family: ${MONO}; font-size: 9px; color: ${T.textMuted}; letter-spacing: 0.3px;">= $100$ &#128179; Visa</p>
                        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-top: 8px; background-color: #000000; border: 1px dashed ${T.primary}; border-radius: 8px;">
                          <tr>
                            <td style="padding: 8px 10px;">
                              <p style="margin: 0; font-family: ${FONT}; mso-line-height-rule: exactly;">
                                <span style="font-size: 16px; font-weight: 900; color: ${T.primary}; letter-spacing: -0.5px;">2&times;</span>
                                <span style="font-family: ${MONO}; font-size: 9px; font-weight: 700; color: ${T.primary}; letter-spacing: 1.5px;"> &#127873; BONO CALIENTE</span>
                              </p>
                              <p style="margin: 2px 0 0; font-family: ${MONO}; font-size: 9px; line-height: 1.4; color: ${T.textMuted}; letter-spacing: 0.3px;">Caliente duplica tu dep&oacute;sito &middot; hasta $7,000$</p>
                            </td>
                          </tr>
                        </table>
                        `
                    })}
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- 4. Better odds — bar chart -->
          <tr>
            <td style="padding: 0 0 18px;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" bgcolor="#000000" style="background-color: #000000; border: 1px solid ${T.outlineSoft}; border-radius: 12px;">
                <tr>
                  <td style="padding: 16px 18px;">
                    <p style="margin: 0 0 4px; font-family: ${MONO}; font-size: 9px; font-weight: 700; color: ${T.textMuted}; letter-spacing: 3px; mso-line-height-rule: exactly;">MEJORES MOMIOS</p>
                    <p style="margin: 0 0 14px; font-family: ${FONT}; font-size: 13px; line-height: 1.4; color: ${T.textPrimary}; mso-line-height-rule: exactly;">
                      Caliente paga <strong style="color: ${T.primary}; font-weight: 800;">+84%</strong> mejor que el promedio de la competencia. Lo medimos.
                    </p>

                    <!-- Caliente bar -->
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin: 0 0 6px;">
                      <tr>
                        <td align="left" style="font-family: ${MONO}; font-size: 10px; font-weight: 800; color: ${T.textPrimary}; letter-spacing: 2px;">CALIENTE</td>
                        <td align="right" style="font-family: ${MONO}; font-size: 10px; font-weight: 800; color: ${T.primary}; letter-spacing: 1px;">+84%</td>
                      </tr>
                    </table>
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color: ${T.cardBg}; border-radius: 4px; margin: 0 0 14px;">
                      <tr>
                        <td bgcolor="${T.primary}" style="width: 100%; height: 10px; background-color: ${T.primary}; border-radius: 4px; font-size: 0; line-height: 0;">&nbsp;</td>
                      </tr>
                    </table>

                    <!-- Competencia bar -->
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin: 0 0 6px;">
                      <tr>
                        <td align="left" style="font-family: ${MONO}; font-size: 10px; font-weight: 700; color: ${T.textSecondary}; letter-spacing: 2px;">PROMEDIO COMPETENCIA</td>
                        <td align="right" style="font-family: ${MONO}; font-size: 10px; font-weight: 700; color: ${T.textMuted}; letter-spacing: 1px;">base</td>
                      </tr>
                    </table>
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color: ${T.cardBg}; border-radius: 4px; margin: 0 0 12px;">
                      <tr>
                        <td bgcolor="${T.textMuted}" style="width: 54%; height: 10px; background-color: ${T.textMuted}; border-radius: 4px; font-size: 0; line-height: 0;">&nbsp;</td>
                        <td style="width: 46%; height: 10px; font-size: 0; line-height: 0;">&nbsp;</td>
                      </tr>
                    </table>

                    <p style="margin: 8px 0 0; font-family: ${MONO}; font-size: 9px; line-height: 1.4; color: ${T.textMuted}; letter-spacing: 1px; mso-line-height-rule: exactly;">// por eso es la primera misi&oacute;n.</p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- 5. CTA -->
          <tr>
            <td style="padding: 0 0 8px;">
              <!--[if mso]>
              <v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" href="${esc(url)}" style="height:54px;v-text-anchor:middle;width:568px;" arcsize="22%" fillcolor="${T.primary}" stroke="f">
                <v:textbox inset="0,0,0,0">
                  <center style="color:#000000;font-family:${FONT};font-size:14px;font-weight:800;letter-spacing:3px;">&#127873; EMPEZAR MISI&Oacute;N 01 &rarr;</center>
                </v:textbox>
              </v:roundrect>
              <![endif]-->
              <!--[if !mso]><!-->
              <a href="${esc(url)}" target="_blank" style="display: block; padding: 18px; background-color: ${T.primary}; color: #000000; text-align: center; font-family: ${FONT}; font-size: 14px; font-weight: 800; letter-spacing: 3px; text-decoration: none; border-radius: 12px; box-shadow: 0 4px 0 ${T.pink};">
                &#127873; EMPEZAR MISI&Oacute;N 01 &rarr;
              </a>
              <!--<![endif]-->
            </td>
          </tr>
          <tr>
            <td align="center" style="padding: 8px 0 0;">
              <p style="margin: 0; font-family: ${MONO}; font-size: 9px; font-weight: 700; color: ${T.textDim}; letter-spacing: 3px; mso-line-height-rule: exactly;">PRESS START</p>
            </td>
          </tr>

          <!-- 6. Founder signature -->
          <tr>
            <td style="padding: 20px 0 4px; border-top: 1px dashed ${T.outlineSoft};">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td valign="middle" style="width: 48px; padding-right: 12px;">
                    ${FOUNDER_PHOTO_URL ? `
                    <img src="${esc(FOUNDER_PHOTO_URL)}" alt="${esc(FOUNDER_NAME)}" width="36" height="36" style="display: block; width: 36px; height: 36px; border-radius: 18px; object-fit: cover; border: 0; outline: none; text-decoration: none; background-color: ${T.cardBg};" />
                    ` : `
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="36" height="36" bgcolor="${T.primary}" style="width: 36px; height: 36px; background-color: ${T.primary}; background-image: linear-gradient(135deg, ${T.primary} 0%, ${T.pink} 100%); border-radius: 18px;">
                      <tr>
                        <td align="center" valign="middle" height="36" style="width: 36px; height: 36px; font-family: ${FONT}; font-size: 14px; font-weight: 900; color: #000000; line-height: 36px; text-align: center;">${esc(FOUNDER_NAME).split(/\s+/).map((s) => s.charAt(0)).join('').slice(0, 2).toUpperCase()}</td>
                      </tr>
                    </table>
                    `}
                  </td>
                  <td valign="middle">
                    <span style="display: inline-block; font-family: ${HAND}; font-size: 22px; line-height: 1; color: ${T.textPrimary}; transform: rotate(-2deg); -webkit-transform: rotate(-2deg);">${esc(FOUNDER_NAME)}</span>
                    <p style="margin: 4px 0 0; font-family: ${MONO}; font-size: 9px; font-weight: 700; color: ${T.textMuted}; letter-spacing: 2px; text-transform: uppercase; mso-line-height-rule: exactly;">FUNDADOR &middot; LANETA.AI</p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- 7. Footer -->
          <tr>
            <td align="center" style="padding: 14px 0 0;">
              <p style="margin: 0; font-family: ${MONO}; font-size: 9px; font-weight: 700; color: ${T.textDim}; letter-spacing: 4px; mso-line-height-rule: exactly;">RECOMPENSAS &middot; LANETA.AI &middot; ${new Date().getFullYear()}</p>
              <p style="margin: 8px 0 0; font-family: ${MONO}; font-size: 8px; line-height: 1.5; color: ${T.textDim}; letter-spacing: 1.5px; mso-line-height-rule: exactly;">+18 &middot; Aplica T&amp;C &middot; Bono Caliente sujeto a su pol&iacute;tica &middot; Juega responsable</p>
            </td>
          </tr>

          <!-- 8. Recipient + unsubscribe -->
          <tr>
            <td style="padding: 24px 0 0;">
              ${recipientEmail ? `<p style="margin: 0 0 8px; font-family: ${FONT}; font-size: 11px; line-height: 1.5; color: ${T.textDim}; mso-line-height-rule: exactly;">Enviado a <span style="color: ${T.textMuted};">${esc(recipientEmail)}</span></p>` : ''}
              <p style="margin: 0; font-family: ${FONT}; font-size: 11px; line-height: 1.5; color: ${T.textDim}; mso-line-height-rule: exactly;">
                <a href="${esc(unsubUrl)}" target="_blank" style="color: ${T.textMuted}; text-decoration: underline;">Cancelar suscripci&oacute;n</a>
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
