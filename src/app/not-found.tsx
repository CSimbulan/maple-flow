import Typography from "@mui/material/Typography";
import type { Metadata } from "next";
import { AuthButtonLink, AuthCard } from "@/client/components/AuthCard";

export const metadata: Metadata = { title: "Page Not Found · Maple Flow" };

/** Any address that isn't a page (Next's 404), in the same card as the sign-in pages. */
export default function NotFound() {
  return (
    <AuthCard title="Page Not Found">
      <Typography color="text.secondary" sx={{ textAlign: "center" }}>
        There&apos;s no page at this address. It may have moved, or the link may be mistyped.
      </Typography>
      <AuthButtonLink href="/">Go Home</AuthButtonLink>
    </AuthCard>
  );
}
