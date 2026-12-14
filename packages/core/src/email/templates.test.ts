import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EmailConfigError, getEmailConfig } from "./config";
import { baseLayout, esc } from "./html";
import { adminNewUserEmailHtml, welcomeEmailHtml, WELCOME_PREVIEW } from "./templates";
import { buildUnsubscribeUrl, generateUnsubscribeToken, verifyUnsubscribeToken } from "./unsubscribe";

const SECRET = "test-unsubscribe-secret";

beforeEach(() => {
  vi.stubEnv("UNSUBSCRIBE_SECRET", SECRET);
  for (const name of ["CLIENT_URL", "APP_BASE_URL", "ADMIN_BASE_URL", "EMAIL_FROM", "EMAIL_REPLY_TO", "EMAIL_LOGO_URL", "FOUNDER_PHOTO_URL", "ADMIN_NOTIFY_EMAILS"]) {
    vi.stubEnv(name, "");
  }
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("getEmailConfig", () => {
  it("uses laneta-server's defaults when nothing is set", () => {
    expect(getEmailConfig()).toEqual({
      from: "LA NETA <notifications@lanetamailer.com>",
      replyTo: "notifications@lanetamailer.com",
      clientUrl: "https://laneta.ai",
      appUrl: "https://app.laneta.ai",
      adminUrl: "https://laneta.ai/admin",
      logoUrl: "https://storage.googleapis.com/mediaai-influencers/logos/favicon.svg",
      founderPhotoUrl: null,
      adminNotifyEmails: [],
      alertEmails: [],
    });
  });

  it("reads overrides and splits ADMIN_NOTIFY_EMAILS on commas", () => {
    vi.stubEnv("EMAIL_FROM", "X <x@example.com>");
    vi.stubEnv("ADMIN_BASE_URL", "https://admin.example.com");
    vi.stubEnv("ADMIN_NOTIFY_EMAILS", " a@example.com, ,b@example.com ");
    const config = getEmailConfig();
    expect(config.from).toBe("X <x@example.com>");
    expect(config.adminUrl).toBe("https://admin.example.com");
    expect(config.adminNotifyEmails).toEqual(["a@example.com", "b@example.com"]);
  });

  it("splits ALERT_EMAILS on commas (no fallback address)", () => {
    expect(getEmailConfig().alertEmails).toEqual([]);
    vi.stubEnv("ALERT_EMAILS", "ops@example.com, ,dev@example.com");
    expect(getEmailConfig().alertEmails).toEqual(["ops@example.com", "dev@example.com"]);
  });
});

describe("unsubscribe token", () => {
  it("is the same HMAC as laneta-server, so links in old emails keep working", () => {
    const expected = createHmac("sha256", SECRET).update("user-1").digest("hex");
    expect(generateUnsubscribeToken("user-1")).toBe(expected);
  });

  it("verifies its own token and rejects others", () => {
    const token = generateUnsubscribeToken("user-1");
    expect(verifyUnsubscribeToken("user-1", token)).toBe(true);
    expect(verifyUnsubscribeToken("user-2", token)).toBe(false);
    expect(verifyUnsubscribeToken("user-1", token.slice(1))).toBe(false);
    expect(verifyUnsubscribeToken("user-1", "")).toBe(false);
  });

  it("builds the /unsubscribe link on CLIENT_URL", () => {
    vi.stubEnv("CLIENT_URL", "https://lp.example.com");
    const url = new URL(buildUnsubscribeUrl("user 1"));
    expect(url.origin + url.pathname).toBe("https://lp.example.com/unsubscribe");
    expect(url.searchParams.get("uid")).toBe("user 1");
    expect(url.searchParams.get("token")).toBe(generateUnsubscribeToken("user 1"));
  });

  it("refuses to sign without UNSUBSCRIBE_SECRET (no hard-coded fallback)", () => {
    vi.stubEnv("UNSUBSCRIBE_SECRET", "");
    expect(() => generateUnsubscribeToken("user-1")).toThrow(EmailConfigError);
  });
});

describe("esc", () => {
  it("escapes HTML special characters and empties null", () => {
    expect(esc(`<a href="x">'&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
    expect(esc(null)).toBe("");
    expect(esc(undefined)).toBe("");
  });
});

describe("welcomeEmailHtml", () => {
  it("greets by escaped first name and shows recipient, unsubscribe link and preheader", () => {
    const html = welcomeEmailHtml({
      firstName: "<b>Ana</b>",
      recipientEmail: "ana@example.com",
      unsubscribeUrl: "https://laneta.ai/unsubscribe?uid=1&token=t",
    });
    expect(html).toMatch(/^<!DOCTYPE html>/);
    expect(html).toContain("Hola &lt;b&gt;Ana&lt;/b&gt;,");
    expect(html).not.toContain("<b>Ana</b>");
    expect(html).toContain("Enviado a <span");
    expect(html).toContain("ana@example.com");
    expect(html).toContain('href="https://laneta.ai/unsubscribe?uid=1&amp;token=t"');
    expect(html).toContain(esc(WELCOME_PREVIEW));
  });

  it("falls back to 'estratega' and links the sport chips to the app", () => {
    vi.stubEnv("APP_BASE_URL", "https://app.example.com");
    const html = welcomeEmailHtml({ firstName: null });
    expect(html).toContain("Hola estratega,");
    expect(html).toContain("https://app.example.com/americano?utm_source=email&amp;utm_medium=welcome");
    expect(html).toContain("https://app.example.com/basketball?");
    expect(html).toContain("https://app.example.com/futbol?");
    expect(html).not.toContain("Enviado a");
  });

  it("shows the founder photo only when FOUNDER_PHOTO_URL is set, else the DP initials", () => {
    expect(welcomeEmailHtml()).toContain(">DP</td>");
    vi.stubEnv("FOUNDER_PHOTO_URL", "https://cdn.example.com/diego.jpg");
    const html = welcomeEmailHtml();
    expect(html).toContain('src="https://cdn.example.com/diego.jpg"');
    expect(html).not.toContain(">DP</td>");
  });
});

describe("adminNewUserEmailHtml", () => {
  it("lists the user's details and links to the user in admin", () => {
    vi.stubEnv("ADMIN_BASE_URL", "https://admin.example.com/");
    const html = adminNewUserEmailHtml({ name: "Ana López", email: "ana@example.com", userId: "u-1", signupMethod: "google" });
    expect(html).toContain("A new user just joined");
    expect(html).toContain("Ana López");
    expect(html).toContain("ana@example.com");
    expect(html).toContain("u-1");
    expect(html).toContain("GOOGLE");
    expect(html).toContain('href="https://admin.example.com/users/u-1"');
    expect(html).toContain("New signup: ana@example.com");
  });

  it("shows N/A for no name and EMAIL as the default method", () => {
    const html = adminNewUserEmailHtml({ name: "", email: "x@example.com", userId: "u-2" });
    expect(html).toContain(">N/A</p>");
    expect(html).toContain(">EMAIL</p>");
    expect(html).toContain('href="https://laneta.ai/admin/users/u-2"');
  });
});

describe("baseLayout", () => {
  it("wraps content and defaults the unsubscribe link to the /unsubscribe page", () => {
    const html = baseLayout("<p>hi</p>");
    expect(html).toContain("<p>hi</p>");
    expect(html).toContain('href="https://laneta.ai/unsubscribe"');
    expect(html).not.toContain("Enviado a");
  });
});
