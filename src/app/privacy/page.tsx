import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import type { Metadata } from "next";
import { LegalHeading, LegalPage } from "@/client/components/LegalPage";
import { contactEmail } from "@/server/env";

export const metadata: Metadata = { title: "Privacy Policy · Maple Flow" };
// Read CONTACT_EMAIL when the page is requested, so setting it doesn't need a rebuild.
export const dynamic = "force-dynamic";

/** Bump when the text changes in substance (shown under the title). */
const UPDATED = "December 14, 2026";

const P = ({ children }: { children: React.ReactNode }) => (
  <Typography sx={{ mb: 1.5 }}>{children}</Typography>
);
const List = ({ children }: { children: React.ReactNode }) => <Box component="ul">{children}</Box>;
const Item = ({ children }: { children: React.ReactNode }) => (
  <Typography component="li">{children}</Typography>
);

/**
 * What Maple Flow stores, why, who else handles it, and people's rights under Canada's PIPEDA.
 * Keep it true to the code: update it when what's stored, the cookies, or the providers change.
 */
export default function PrivacyPage() {
  const email = contactEmail();
  const mail = <a href={`mailto:${email}`}>{email}</a>;
  return (
    <LegalPage title="Privacy Policy" updated={UPDATED}>
      <P>
        Maple Flow is a tool for organizing work on boards of lists and cards. It&apos;s run from
        Canada. This policy explains what information Maple Flow keeps about you, why, and what you
        can do about it. If you have a question, write to {mail}.
      </P>

      <LegalHeading>What we collect</LegalHeading>
      <P>
        <strong>Your account.</strong> Your name, email address and profile picture. If you sign up
        with an email and password, we store a scrambled form of the password (a scrypt hash), never
        the password itself. If you sign in with Google or GitHub, we receive your name, email
        address, profile picture and account ID from them, and we remember which of these
        you&apos;ve linked. We record whether your email address is confirmed.
      </P>
      <P>
        <strong>What you create.</strong> Your workspaces, projects, boards, lists and cards, with
        everything you put in them: titles, descriptions, tags, priorities, due dates, assignees,
        comments, favorites and your settings. Each card keeps a history of changes (who changed
        what, and when), shown in its activity feed. A board template you save keeps the
        board&apos;s background, list names and colors and tags (not its cards), with who saved it
        and when. If you turn on a board&apos;s weekly refresh, we store your browser&apos;s time
        zone with that board, so each week starts at midnight where you are.
      </P>
      <P>
        <strong>Live updates.</strong> While you have a board open, your browser stays connected to
        Ably (see below), so you see other people&apos;s changes without reloading. These messages
        say only which board changed, never what&apos;s on it. If the board&apos;s Show Viewers
        setting is on, they also carry your account ID while you&apos;re viewing it, so others on
        the board see you there. Ably holds each message for about two minutes, to resend it if your
        connection drops, and doesn&apos;t store it after that.
      </P>
      <P>
        <strong>API tokens.</strong> If you create an API token on your Account page, to let Claude
        Code or another tool work on your boards, we store its name, which boards it can reach,
        whether its changes are labelled and when it was last used, plus a scrambled copy of the
        token (a SHA-256 hash), never the token itself. Changes made with a token are made as you.
        If you turn on its label, the activity and comments it adds also store the token&apos;s
        name, so they read &ldquo;you via Claude Code&rdquo;.
      </P>
      <P>
        <strong>Feedback you send.</strong> When you use Send Feedback, we store what you write (its
        type, area, subject, message and any steps to reproduce) and whether we may reply, with your
        account, the page you came from, which version of Maple Flow you were using and, unless you
        untick them, your browser and device (its user agent) and window size. We email all of it,
        with your name, email address and account ID, to ourselves through Brevo. We use it to fix
        problems and improve Maple Flow, and reply by email only if you allow it.
      </P>
      <P>
        <strong>Security records.</strong> To keep accounts safe we briefly keep:
      </P>
      <List>
        <Item>
          a scrambled copy of each confirmation and password-reset link we email you, until
          it&apos;s used or expires (24 hours at most);
        </Item>
        <Item>a count of wrong passwords entered for an email address, for 15 minutes;</Item>
        <Item>a count of requests made with each API token, for one minute;</Item>
        <Item>a count of the feedback messages you send, for one hour;</Item>
        <Item>
          a count of sign-ups and password-reset requests from each network (IP) address, for one
          hour, to stop automated abuse.
        </Item>
      </List>
      <P>
        <strong>Server logs.</strong> Our hosting provider records technical details of requests,
        such as IP addresses, the pages requested and errors, for a limited time. We use them to
        keep the service running and to investigate problems.
      </P>
      <P>
        We don&apos;t collect payment details, we don&apos;t use advertising or analytics trackers,
        and we don&apos;t buy information about you from anyone.
      </P>

      <LegalHeading>Cookies and storage in your browser</LegalHeading>
      <List>
        <Item>
          <strong>Sign-in cookies</strong>, set by our sign-in system, keep you signed in and
          protect the sign-in forms. The site can&apos;t work without them.
        </Item>
        <Item>
          <strong>mf-org</strong> remembers the workspace you last opened, and{" "}
          <strong>mf-link</strong> exists for a few minutes while you link a Google or GitHub
          account.
        </Item>
        <Item>
          <strong>Your browser&apos;s local storage</strong> remembers display choices, such as
          which sidebar sections are open and which cards are collapsed. This stays on your device
          and isn&apos;t sent to us.
        </Item>
      </List>
      <P>There are no advertising or third-party tracking cookies.</P>

      <LegalHeading>How we use it</LegalHeading>
      <List>
        <Item>to run Maple Flow: show you your boards and save your changes;</Item>
        <Item>
          to email you about your account: confirming your email address and resetting your
          password. We don&apos;t send marketing email;
        </Item>
        <Item>to read and answer feedback you send;</Item>
        <Item>to protect accounts and the service from misuse;</Item>
        <Item>to fix problems and improve the service.</Item>
      </List>
      <P>We don&apos;t sell or rent your information, and we don&apos;t use it for advertising.</P>

      <LegalHeading>Who can see your information</LegalHeading>
      <P>
        <strong>People you work with.</strong> Members of a workspace can see its projects, boards,
        cards and saved board templates (with who saved each), and the names, email addresses and
        pictures of the other members. People you invite to a single board (guests) can see that
        board. Anyone who can open a board can see its cards, comments and activity, including who
        made each change. If a board&apos;s Show Viewers setting is on (anyone on the board can
        switch it), they can also see when you have it open.
      </P>
      <P>
        <strong>Tools you connect.</strong> If you give an API token to a tool such as Claude Code,
        that tool can read and change the boards the token reaches, as you, and its provider handles
        what it reads under its own terms. Delete the token on your Account page to stop it.
      </P>
      <P>
        <strong>Companies that run parts of the service for us.</strong> They handle information
        only to provide their service to Maple Flow:
      </P>
      <List>
        <Item>Vercel, which hosts the website (United States);</Item>
        <Item>MongoDB Atlas, which stores the database (United States);</Item>
        <Item>Brevo, which sends our emails, including feedback you send (European Union);</Item>
        <Item>
          Ably, which delivers live updates to open boards (United Kingdom, with servers around the
          world);
        </Item>
        <Item>Google and GitHub, only if you choose to sign in with them.</Item>
      </List>
      <P>
        This means your information is stored and processed outside Canada, where it may be
        accessible to courts and authorities under local law.
      </P>
      <P>
        We may also disclose information when the law requires it, or to protect people&apos;s
        safety or the service.
      </P>

      <LegalHeading>How long we keep it</LegalHeading>
      <P>
        We keep your account, your content and the feedback you send while your account exists.
        Archived items stay until you restore or delete them (a weekly board&apos;s past weeks are
        archived 30 days after their week ends, not deleted); deleting a card, list, board, project
        or workspace removes it and its comments and history permanently. To delete your account and
        everything in it, write to {mail} from your account&apos;s email address; we&apos;ll do it
        within 30 days. Workspaces you own are deleted with your account, including other
        members&apos; content in them, so transfer ownership first if others should keep them.
      </P>

      <LegalHeading>Your rights</LegalHeading>
      <P>
        Under Canada&apos;s privacy law (PIPEDA) you can ask to see the personal information we hold
        about you, have it corrected, or have it deleted, and you can withdraw your consent by
        closing your account. You can change your name, picture, password and linked sign-in methods
        yourself on your Account page, and export a list&apos;s cards from its menu. For anything
        else, write to {mail}; we&apos;ll reply within 30 days. If you&apos;re not satisfied, you
        can complain to the Office of the Privacy Commissioner of Canada (priv.gc.ca).
      </P>

      <LegalHeading>Security</LegalHeading>
      <P>
        Connections to Maple Flow are encrypted (HTTPS), passwords are stored only as scrypt hashes,
        emailed links are single-use and expire, API tokens are stored only as hashes and can be
        deleted at any time, and repeated wrong passwords are slowed down. No system is perfectly
        secure; if we learn of a breach that puts you at real risk, we&apos;ll tell you and the
        Privacy Commissioner as the law requires.
      </P>

      <LegalHeading>Children</LegalHeading>
      <P>
        Maple Flow isn&apos;t meant for children under 13, and we don&apos;t knowingly collect their
        information. If you think a child has signed up, write to {mail} and we&apos;ll delete the
        account.
      </P>

      <LegalHeading>Changes to this policy</LegalHeading>
      <P>
        If we change this policy, we&apos;ll update the date at the top. For significant changes,
        we&apos;ll let you know by email or in the app before they take effect.
      </P>
    </LegalPage>
  );
}
