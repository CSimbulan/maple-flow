// Sends email through Brevo's transactional API (https://developers.brevo.com). With no
// BREVO_API_KEY (local development, dev:memory, tests), emails aren't sent: they're printed to
// the server log and kept in memory, where tests and the dev-only /api/dev/last-email read them.
// Framework-free, like the GraphQL layer.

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

/** A short email with one button-style link. */
function linkEmail(
  to: string,
  subject: string,
  intro: string,
  action: string,
  url: string,
  outro: string,
): Email {
  return {
    to,
    subject,
    text: `${intro}\n\n${action}: ${url}\n\n${outro}`,
    html: `<!doctype html><html><body style="font-family:system-ui,sans-serif;color:#222;line-height:1.5">
<p>${escapeHtml(intro)}</p>
<p><a href="${escapeHtml(url)}" style="display:inline-block;padding:10px 18px;background:#c62828;color:#fff;border-radius:6px;text-decoration:none;font-weight:600">${escapeHtml(action)}</a></p>
<p style="font-size:13px;color:#666">Or paste this link into your browser:<br>${escapeHtml(url)}</p>
<p style="font-size:13px;color:#666">${escapeHtml(outro)}</p>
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
    "Set your Maple Flow password",
    "Someone asked to set a password for the Maple Flow account that uses this email. To sign in with this email and a password, choose one here:",
    "Set Password",
    url,
    "The link works for 1 hour. If you didn't ask for this, you can ignore this email; your account hasn't changed.",
  );
