# Deploying Maple Flow

Maple Flow runs on **Vercel**, with a **production MongoDB Atlas database** (separate from the one
`npm run dev` uses), **Brevo** for email, and your **own domain**. This guide sets each one up in
order. The steps marked 🔑 create secrets: paste them only into Vercel's settings, never into
the repository, a chat or an issue.

Throughout, replace `yourdomain.com` with your domain.

## What you'll end up with

| Variable             | Production value                                         | Where it comes from |
| -------------------- | -------------------------------------------------------- | ------------------- |
| `MONGODB_URI`        | `mongodb+srv://…/maple-flow?retryWrites=true&w=majority` | Step 2 🔑           |
| `AUTH_SECRET`        | 32+ random bytes                                         | Step 3 🔑           |
| `AUTH_URL`           | `https://yourdomain.com`                                 | Your domain         |
| `BREVO_API_KEY`      | `xkeysib-…`                                              | Step 4 🔑           |
| `EMAIL_FROM`         | `Maple Flow <noreply@yourdomain.com>`                    | Step 4              |
| `CONTACT_EMAIL`      | `privacy@yourdomain.com`                                 | Step 4              |
| `AUTH_GOOGLE_ID`     | `….apps.googleusercontent.com`                           | Step 5              |
| `AUTH_GOOGLE_SECRET` | `GOCSPX-…`                                               | Step 5 🔑           |
| `AUTH_GITHUB_ID`     | `Ov23…`                                                  | Step 6              |
| `AUTH_GITHUB_SECRET` | 40 hex characters                                        | Step 6 🔑           |

Never set `AUTH_DEV_LOGIN` on Vercel (it's ignored in production anyway).

The server checks the first six at startup: if one is missing it says so in Vercel's logs, and
`/api/health` reports it.

## 1. Domain

Buy the domain from any registrar (Cloudflare, Namecheap, Porkbun…). You'll add DNS records
for it in steps 4 and 7, at the registrar's DNS settings.

## 2. Production database (MongoDB Atlas)

1. In [Atlas](https://cloud.mongodb.com), create a **new project** named `maple-flow-prod`, and
   in it a cluster. The free **M0** tier is enough to start; pick the region closest to your
   users (and to Vercel's default region, Washington D.C. `iad1`, e.g. AWS `us-east-1`).
2. **Database Access → Add New Database User**: password authentication, **Autogenerate Secure
   Password** 🔑, and under privileges choose **Specific Privileges → `readWrite` on database
   `maple-flow`**.
3. **Network Access → Add IP Address → Allow Access from Anywhere** (`0.0.0.0/0`). Vercel's
   servers don't have fixed addresses, so they can't be listed one by one; the long generated
   password is what protects the database. (Atlas's
   [Vercel integration](https://vercel.com/integrations/mongodbatlas) does the same thing
   automatically, if you prefer.)
4. **Connect → Drivers**: copy the connection string, put the password in, and add the database
   name before the `?`: `…mongodb.net/maple-flow?retryWrites=true&w=majority`. That's
   `MONGODB_URI` 🔑.

Also create a second database for preview deployments (step 7): same cluster is fine, database
name `maple-flow-preview`, so its user should have `readWrite` on that database instead. Or
make one user with `readWrite` on both.

Keep your current database for local `npm run dev`; production never touches it.

## 3. Auth secret

Run `npx auth secret` (or any 32+ random bytes in base64). That's `AUTH_SECRET` 🔑. Use a
**different** one for production, previews and your local `.env.local`: changing it signs
everyone out, and sharing it would let a dev cookie work in production.

## 4. Email (Brevo)

1. **Senders, Domains & Dedicated IPs → Domains → Add a domain**: `yourdomain.com`. Brevo
   shows DNS records (a Brevo code, **DKIM**, and suggested **SPF** and **DMARC**); add them at
   your registrar, then click **Verify**. Authenticated domains keep confirmation and reset emails
   out of spam folders.
2. **Senders → Add a sender**: `noreply@yourdomain.com` (it doesn't need a real inbox). So
   `EMAIL_FROM="Maple Flow <noreply@yourdomain.com>"`.
3. **A contact address that reaches you**, e.g. `privacy@yourdomain.com` forwarded to your own
   inbox (most registrars, and Cloudflare Email Routing, forward for free). It's shown publicly
   on the Privacy Policy, Terms of Use and Account pages as where people ask about their data or
   ask to delete their account. That's `CONTACT_EMAIL`.
4. **SMTP & API → API Keys → Generate a new API key** named `maple-flow-production`. That's
   `BREVO_API_KEY` 🔑.
5. **Settings → Security → Authorized IPs**: turn **off** "Block unknown IP addresses". Vercel's
   addresses change, so with it on, Brevo refuses every email the live site sends. (Sign-up still
   works, but nobody gets their confirmation link.)

The free plan sends 300 emails a day. Sign-up and Forgot Password are limited to 5 per hour from
one network, so one visitor can't use them all up.

## 5. Google sign-in

In [Google Cloud Console](https://console.cloud.google.com) → **APIs & Services**:

1. **Credentials → your OAuth client** (or **Create Credentials → OAuth client ID → Web
   application** for a separate production one):
   - Authorized JavaScript origins: `https://yourdomain.com`
   - Authorized redirect URIs: `https://yourdomain.com/api/auth/callback/google`
2. **OAuth consent screen** (Branding): app name, support email, your logo, the home page
   `https://yourdomain.com`, the privacy policy `https://yourdomain.com/privacy` and the terms of
   service `https://yourdomain.com/terms` (Google requires the privacy policy before anyone
   outside your test users can sign in). Add `yourdomain.com` as an authorized domain.
3. **Audience → Publish app**. Until it's published, only the test users you list can sign in
   with Google. Maple Flow asks only for basic profile and email, so Google doesn't need a
   review.

Copy the client ID and secret: `AUTH_GOOGLE_ID` and `AUTH_GOOGLE_SECRET` 🔑.

## 6. GitHub sign-in

GitHub allows one callback URL per OAuth app, so make a **second app** for production (keep the
localhost one for development): **GitHub → Settings → Developer settings → OAuth Apps → New
OAuth App**:

- Homepage URL: `https://yourdomain.com`
- Authorization callback URL: `https://yourdomain.com/api/auth/callback/github`

**Generate a new client secret**. Copy the client ID and secret: `AUTH_GITHUB_ID` and
`AUTH_GITHUB_SECRET` 🔑.

## 7. Vercel

1. Sign in to [Vercel](https://vercel.com) with GitHub and **Add New → Project → Import**
   `CSimbulan/maple-flow`. It detects Next.js; leave the build settings as they are. The Node
   version comes from `package.json` (`engines`: 22).
2. **Before the first deploy**, open **Environment Variables** and add the table above with the
   **Production** environment ticked only.
3. Add a second set with only **Preview** ticked, so pull request previews never use production
   data:
   - `MONGODB_URI` → the `maple-flow-preview` database
   - `AUTH_SECRET` → its own secret
   - `BREVO_API_KEY`, `EMAIL_FROM` and `CONTACT_EMAIL` → the same as production is fine
   - no `AUTH_URL` (previews use their own address) and no Google/GitHub keys (their callback
     URLs can't match a preview's changing address; password sign-in works there)
4. **Deploy**. Then **Settings → Domains → Add** `yourdomain.com` (and `www.yourdomain.com`,
   redirecting to it). Vercel shows the DNS records to add at your registrar; HTTPS is set up
   automatically once they're in.

From then on:

- Every push to `master` deploys to production. The "Protect master" ruleset already means only
  commits that passed CI can get there.
- Every pull request gets a preview link, posted on the PR by Vercel.

## 8. First check (do this together)

On `https://yourdomain.com`:

1. Open `/api/health`: it should say `{"ok":true}`. If not, it names what's missing.
2. Open `/privacy` and `/terms`: your `CONTACT_EMAIL` shows in them (not `privacy@example.com`).
3. **Create Account** with a real email you can read. The confirmation email should arrive within
   a minute and not in spam; open its link.
4. Sign out, then sign in with **Google** and with **GitHub** (same email = same account).
5. Make a board, add cards, drag one, open and edit one, Import and Export Cards.
6. **Forgot Password** for your account: the email arrives and its link works.
7. Open a made-up address like `/nonsense`: the Maple Flow "Page Not Found" card shows.
8. Run `curl -I https://yourdomain.com/signin` and check for `strict-transport-security`,
   `x-frame-options: DENY` and `x-content-type-options: nosniff`.
9. In Vercel → **Logs**, check there are no errors.

## 9. Keeping an eye on it

- Add a free uptime monitor ([UptimeRobot](https://uptimerobot.com) or
  [Better Stack](https://betterstack.com/uptime)) for `https://yourdomain.com/api/health`,
  checking every 5 minutes and emailing you when it fails.
- Vercel → **Logs** shows server errors; **Observability** shows slow or failing requests.

## If something goes wrong

- **A deploy broke the site:** Vercel → Deployments → the last good one → **Promote to
  Production** (instant rollback), then fix forward with a PR.
- **Nobody receives emails:** check Brevo → Transactional → Logs, and that "Block unknown IP
  addresses" is off (step 4).
- **"Can't reach the database" from `/api/health`:** check Atlas Network Access (step 2) and the
  password in `MONGODB_URI` (special characters must be URL-encoded).
- **Google says `redirect_uri_mismatch`:** the redirect URI in step 5 must match exactly,
  including `https://` and no trailing slash.

## Suggestions for after launch

- **Backups.** Atlas M0 has none. Either move to **Flex** (about $8/month, daily snapshots) or
  add a scheduled GitHub Action that runs `mongodump` and stores the archive.
- **Read the Privacy Policy and Terms of Use** (`/privacy`, `/terms`) and adjust anything that
  doesn't fit. They describe what the app actually stores, but they're a plain-language starting
  point, not legal advice; have a lawyer look at them if Maple Flow grows or takes payments. When
  you change them, update the date (`UPDATED` in each page).
- **Error tracking.** Sentry's free tier records crashes in users' browsers and on the server,
  with stack traces. Next's `instrumentation.ts` already exists to hook it into.
- **GraphQL limits.** A query depth/cost limit (e.g. GraphQL Armor) and turning off
  introspection in production.
- **A full Content Security Policy** with nonces, on top of the headers already sent.
- **Vercel plan.** Hobby is free but for non-commercial use; Pro ($20/month) if the app ever
  makes money or you add teammates.
- **Self-service account deletion and data export.** Until then the Privacy Policy promises
  deletion within 30 days of an email to `CONTACT_EMAIL`; a "Delete Account" button on the
  Account page would make that automatic.
- **The remaining user-test cards** (`context/user-test-issues.json`, importable with Import
  Cards), especially due-date years and overdue styling, Undo after archiving, and an email when
  someone is added to a board.
