import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import type { Metadata } from "next";
import Link from "next/link";
import { LegalHeading, LegalPage } from "@/client/components/LegalPage";
import { contactEmail } from "@/server/env";

export const metadata: Metadata = { title: "Terms of Use · Maple Flow" };
// Read CONTACT_EMAIL when the page is requested, so setting it doesn't need a rebuild.
export const dynamic = "force-dynamic";

/** Bump when the text changes in substance (shown under the title). */
const UPDATED = "December 13, 2026";

const P = ({ children }: { children: React.ReactNode }) => (
  <Typography sx={{ mb: 1.5 }}>{children}</Typography>
);
const List = ({ children }: { children: React.ReactNode }) => <Box component="ul">{children}</Box>;
const Item = ({ children }: { children: React.ReactNode }) => (
  <Typography component="li">{children}</Typography>
);

/** The rules for using Maple Flow, in plain language. */
export default function TermsPage() {
  const email = contactEmail();
  const mail = <a href={`mailto:${email}`}>{email}</a>;
  return (
    <LegalPage title="Terms of Use" updated={UPDATED}>
      <P>
        These terms are the agreement between you and Maple Flow, which is run from Canada. By
        creating an account or using Maple Flow, you agree to them and to our{" "}
        <Link href="/privacy">Privacy Policy</Link>. If you don&apos;t agree, please don&apos;t use
        the service. Questions go to {mail}.
      </P>

      <LegalHeading>Your account</LegalHeading>
      <List>
        <Item>You must be at least 13 years old to use Maple Flow.</Item>
        <Item>Give a real email address that you can receive mail at, and keep it up to date.</Item>
        <Item>
          Keep your password and your Google or GitHub account secure. You&apos;re responsible for
          what happens in your account; tell us at {mail} if you think someone else has used it.
        </Item>
        <Item>
          One person per account. Don&apos;t share your sign-in with others; invite them instead.
        </Item>
        <Item>
          Keep API tokens secret, like a password. Anything done with a token you create counts as
          done by you, including by tools you connect with it, such as Claude Code. Delete a token
          if it may have leaked.
        </Item>
      </List>

      <LegalHeading>Your content</LegalHeading>
      <P>
        What you put in Maple Flow (boards, cards, comments and the rest) stays yours. You give
        Maple Flow permission to store it, copy it as needed to run and back up the service, and
        show it to you and the people you share it with. That permission ends when the content is
        deleted, except for copies we must keep by law or that remain for a short time in backups.
      </P>
      <P>
        You&apos;re responsible for what you post and who you share it with. When you add someone to
        a workspace or a board, they can see everything in it. Only post content you have the right
        to share.
      </P>

      <LegalHeading>Acceptable use</LegalHeading>
      <P>Don&apos;t use Maple Flow to:</P>
      <List>
        <Item>break the law, or help anyone else break it;</Item>
        <Item>
          post content that harasses, threatens or exploits others, or that infringes someone
          else&apos;s rights;
        </Item>
        <Item>send spam, or upload malware;</Item>
        <Item>
          try to get into accounts or data that aren&apos;t yours, or get around the limits and
          security measures we put in place;
        </Item>
        <Item>
          overload the service, or access it with automated tools in ways that harm it or other
          people&apos;s use of it.
        </Item>
      </List>
      <P>
        We may remove content or suspend accounts that break these rules. Where it&apos;s safe and
        reasonable, we&apos;ll tell you first and explain why.
      </P>

      <LegalHeading>The service</LegalHeading>
      <P>
        Maple Flow is free to use. We work to keep it running and your data safe, but it&apos;s
        provided &ldquo;as is&rdquo;, without guarantees that it will always be available,
        error-free or suitable for a particular purpose. Keep your own copies of anything important;
        you can export a list&apos;s cards from its menu at any time.
      </P>
      <P>
        We may change, add or remove features, or stop offering Maple Flow. If we plan to shut it
        down, we&apos;ll give at least 30 days&apos; notice by email so you can save your work.
      </P>

      <LegalHeading>Ending your use</LegalHeading>
      <P>
        You can stop using Maple Flow at any time. To delete your account and its content, write to{" "}
        {mail} from your account&apos;s email address, as described in the{" "}
        <Link href="/privacy">Privacy Policy</Link>.
      </P>

      <LegalHeading>Liability</LegalHeading>
      <P>
        To the extent the law allows, Maple Flow and the people who run it aren&apos;t liable for
        indirect or consequential losses, such as lost data, profits or business, arising from your
        use of the service or from it being unavailable. Nothing in these terms limits rights you
        have under consumer protection law that can&apos;t be waived.
      </P>

      <LegalHeading>General</LegalHeading>
      <P>
        These terms are governed by the laws of Canada and of the province where Maple Flow is
        operated. If part of them can&apos;t be enforced, the rest still applies. If we change them,
        we&apos;ll update the date at the top, and for significant changes we&apos;ll let you know
        by email or in the app before they take effect. Continuing to use Maple Flow after a change
        means you accept the new terms.
      </P>
    </LegalPage>
  );
}
