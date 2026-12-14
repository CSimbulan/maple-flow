import Box from "@mui/material/Box";
import Paper from "@mui/material/Paper";
import Typography from "@mui/material/Typography";
import type { Metadata } from "next";
import { AppShell } from "@/client/components/AppShell";
import { FeedbackForm } from "@/client/components/FeedbackForm";
import { PageContainer } from "@/client/components/OrgPages";
import { areaForPath, feedbackHref } from "@/lib/feedback";
import { safeReturnPath } from "@/lib/return-path";
import { requireUser } from "@/server/auth/session";

export const metadata: Metadata = { title: "Send Feedback · Maple Flow" };

/**
 * /feedback: report a bug, suggest an idea or say anything else (saved and emailed to
 * CONTACT_EMAIL, see src/server/feedback.ts). The account menu links here with `?from=` the page
 * it was opened on, which also picks the Area to start on.
 */
export default async function FeedbackPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string | string[] }>;
}) {
  const from = safeReturnPath((await searchParams).from);
  const user = await requireUser(feedbackHref(from));

  return (
    <AppShell user={user}>
      <PageContainer>
        <Box sx={{ maxWidth: 640 }}>
          <Typography variant="h5" component="h1" sx={{ fontWeight: 700, mb: 1 }}>
            Send Feedback
          </Typography>
          <Typography color="text.secondary" sx={{ mb: 3 }}>
            Report a bug, suggest an idea or tell us anything else.
          </Typography>
          <Paper variant="outlined" sx={{ p: { xs: 2, sm: 3 } }}>
            <FeedbackForm from={from} email={user.email} defaultArea={areaForPath(from)} />
          </Paper>
        </Box>
      </PageContainer>
    </AppShell>
  );
}
