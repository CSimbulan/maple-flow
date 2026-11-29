// Sends email through Brevo's transactional API (https://developers.brevo.com). With no
// BREVO_API_KEY (local development, dev:memory, tests), emails aren't sent: they're printed to
// the server log and kept in memory, where tests and the dev-only /api/dev/last-email read them.
// In production a missing key is an error instead (see missingProductionEnv).
// Framework-free, like the GraphQL layer.

import { BRAND, BRAND_GRADIENT } from "../brand";

export type Email = { to: string; subject: string; text: string; html: string };

/**
 * Emails "sent" without an API key, newest last (at most 20). Kept on globalThis: page code and
 * API routes each load their own copy of this module, and both need the same outbox.
 */
export const outbox: Email[] = ((globalThis as { __mfOutbox?: Email[] }).__mfOutbox ??= []);

/** "Maple Flow <hello@example.com>" or a bare address → Brevo's sender object. */
function parseSender(from: string): { name?: string; email: string } {
  const match = /^\s*(.*?)\s*<([^>]+)>\s*$/.exec(from);
  return match ? { name: match[1] || undefined, email: match[2] } : { email: from.trim() };
}

export async function sendEmail(email: Email): Promise<void> {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey && process.env.NODE_ENV === "production") {
    // Never print the message in production: its links sign people in or reset passwords.
    throw new Error("BREVO_API_KEY isn't set, so email can't be sent");
  }
  if (!apiKey) {
    outbox.push(email);
    if (outbox.length > 20) outbox.shift();
    if (process.env.NODE_ENV !== "test") {
      console.info(`\n[email] To: ${email.to}\n[email] ${email.subject}\n${email.text}\n`);
    }
    return;
  }
  const from = process.env.EMAIL_FROM;
  if (!from) throw new Error("EMAIL_FROM must be set to send email");
  const res = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": apiKey, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      sender: parseSender(from),
      to: [{ email: email.to }],
      subject: email.subject,
      textContent: email.text,
      htmlContent: email.html,
    }),
  });
  if (!res.ok) {
    throw new Error(`Brevo couldn't send the email (${res.status}): ${await res.text()}`);
  }
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Where the emailed logo is served (public/email/maple-logo.png, rendered from icon.svg). */
export const EMAIL_LOGO_PATH = "/email/maple-logo.png";

/**
 * A short email with one button-style link, laid out like the sign-in page: a card with the
 * brand strip, the logo and "Maple Flow" on top. Tables and inline styles, as email clients
 * expect. The logo is a PNG on the site (most clients block SVG and data: images), so it shows
 * once the site is reachable from the internet; until then the alt text stands in.
 */
function linkEmail(
  to: string,
  subject: string,
  intro: string,
  action: string,
  url: string,
  outro: string,
): Email {
  const logo = new URL(EMAIL_LOGO_PATH, url).toString();
  const muted = "font-size:13px;line-height:1.5;color:#666";
  return {
    to,
    subject,
    text: `Maple Flow\n\n${intro}\n\n${action}: ${url}\n\n${outro}`,
    html: `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head>
<body style="margin:0;padding:0;background:#f5f5f5">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f5f5">
<tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border-radius:8px;overflow:hidden;font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;color:#222">
<tr><td style="height:6px;line-height:6px;font-size:0;background-color:${BRAND.red};background-image:${BRAND_GRADIENT}">&nbsp;</td></tr>
<tr><td align="center" style="padding:28px 32px 8px">
<img src="${escapeHtml(logo)}" width="64" height="64" alt="Maple Flow" style="display:block;width:64px;height:64px;border:0">
<div style="margin-top:10px;font-size:24px;font-weight:700;color:${BRAND.red}">Maple Flow</div>
</td></tr>
<tr><td style="padding:16px 32px 28px;font-size:15px;line-height:1.5">
<p style="margin:0 0 20px">${escapeHtml(intro)}</p>
<p style="margin:0 0 20px;text-align:center"><a href="${escapeHtml(url)}" style="display:inline-block;padding:11px 22px;background:${BRAND.red};color:#ffffff;border-radius:6px;text-decoration:none;font-weight:600">${escapeHtml(action)}</a></p>
<p style="margin:0 0 12px;${muted}">Or paste this link into your browser:<br><span style="word-break:break-all">${escapeHtml(url)}</span></p>
<p style="margin:0;${muted}">${escapeHtml(outro)}</p>
</td></tr>
</table>
</td></tr>
</table>
</body></html>`,
  };
}

export const verifyEmailMessage = (to: string, url: string) =>
  linkEmail(
    to,
    "Confirm your email for Maple Flow",
    "Thanks for signing up for Maple Flow. Confirm this is your email address:",
    "Confirm Email",
    url,
    "The link works for 24 hours. If you didn't sign up, you can ignore this email.",
  );

export const passwordEmailMessage = (to: string, url: string) =>
  linkEmail(
    to,
    "Reset your Maple Flow password",
    "Someone asked to reset the password for the Maple Flow account that uses this email. Choose a new password here:",
    "Reset Password",
    url,
    "The link works for 1 hour. If you didn't ask for this, you can ignore this email; your account hasn't changed.",
  );
