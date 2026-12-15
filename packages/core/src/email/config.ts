// Email settings, read from the environment on each call so tests (and a restart
// with new env) see the current values.

export interface EmailConfig {
  /** Sender shown to recipients, e.g. `LA NETA <notifications@lanetamailer.com>`. */
  from: string;
  replyTo: string;
  /** Marketing site; hosts the /unsubscribe page. */
  clientUrl: string;
  /** Player app; the welcome email's links point here. */
  appUrl: string;
  /** Admin back office; the new-signup notification links to the user there. */
  adminUrl: string;
  logoUrl: string;
  /** Founder photo for the welcome email. Unset: the "DP" initials are shown instead. */
  founderPhotoUrl: string | null;
  /** Who gets the new-signup notification. Empty: it isn't sent. */
  adminNotifyEmails: string[];
  /** Who gets operational alerts (weekly deliverability check). Empty: they aren't sent. */
  alertEmails: string[];
}

// Same defaults as laneta-server, except the founder photo (it defaulted to a stock photo).
const DEFAULTS = {
  from: "LA NETA <notifications@lanetamailer.com>",
  replyTo: "notifications@lanetamailer.com",
  clientUrl: "https://laneta.ai",
  appUrl: "https://app.laneta.ai",
  logoUrl: "https://storage.googleapis.com/mediaai-influencers/logos/favicon.svg",
} as const;

function env(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

function emailList(name: string): string[] {
  return (env(name) ?? "")
    .split(",")
    .map((address) => address.trim())
    .filter(Boolean);
}

export function getEmailConfig(): EmailConfig {
  const clientUrl = env("CLIENT_URL") ?? DEFAULTS.clientUrl;
  return {
    from: env("EMAIL_FROM") ?? DEFAULTS.from,
    replyTo: env("EMAIL_REPLY_TO") ?? DEFAULTS.replyTo,
    clientUrl,
    appUrl: env("APP_BASE_URL") ?? DEFAULTS.appUrl,
    // laneta-server linked to CLIENT_URL/admin/...; the admin app gets its own URL here.
    adminUrl: env("ADMIN_BASE_URL") ?? `${clientUrl}/admin`,
    logoUrl: env("EMAIL_LOGO_URL") ?? DEFAULTS.logoUrl,
    founderPhotoUrl: env("FOUNDER_PHOTO_URL") ?? null,
    adminNotifyEmails: emailList("ADMIN_NOTIFY_EMAILS"),
    // laneta-server's ERROR_RECIPIENTS, without its hard-coded fallback address.
    alertEmails: emailList("ALERT_EMAILS"),
  };
}

export class EmailConfigError extends Error {
  constructor(variable: string) {
    super(`${variable} is not set`);
    this.name = "EmailConfigError";
  }
}

/** Read a required secret; throws EmailConfigError when it's missing. */
export function requireEnv(name: string): string {
  const value = env(name);
  if (!value) throw new EmailConfigError(name);
  return value;
}
