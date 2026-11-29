"use client";

import Button from "@mui/material/Button";
import Typography from "@mui/material/Typography";
import { useEffect } from "react";
import { AuthButtonLink, AuthCard } from "@/client/components/AuthCard";

/**
 * Shown instead of a page that crashed (Next's error boundary for every route below the root
 * layout). Try Again re-fetches and re-renders the page; the error goes to the browser console
 * and, for server errors, to the host's logs.
 */
export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => console.error(error), [error]);
  return (
    <AuthCard title="Something Went Wrong">
      <Typography color="text.secondary" sx={{ textAlign: "center" }}>
        This page couldn&apos;t load. Try again, and if it keeps happening, go back home.
      </Typography>
      <Button variant="contained" size="large" onClick={() => retry()}>
        Try Again
      </Button>
      <AuthButtonLink href="/" variant="outlined">
        Go Home
      </AuthButtonLink>
    </AuthCard>
  );
}
