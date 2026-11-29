"use client";

import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Paper from "@mui/material/Paper";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import Link from "next/link";
import type { ReactNode } from "react";
import { BRAND_GRADIENT } from "@/brand";
import { MapleLogo } from "./MapleLogo";

/**
 * The centered card the signed-out pages share (sign in, create account, passwords, confirming
 * an email): the logo, a heading and a line under it, then the page's content.
 */
export function AuthCard({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Box sx={{ minHeight: "100dvh", display: "grid", placeItems: "center", p: 2 }}>
      <Paper
        elevation={3}
        sx={{
          p: { xs: 3, sm: 4 },
          width: "100%",
          maxWidth: 400,
          position: "relative",
          overflow: "hidden",
          // Brand strip along the top, clipped to the card's rounded corners.
          "&::before": {
            content: '""',
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            height: 6,
            background: BRAND_GRADIENT,
          },
        }}
      >
        <Stack spacing={3}>
          <Box sx={{ textAlign: "center" }}>
            <MapleLogo
              gradient
              aria-hidden
              sx={{ fontSize: 72, display: "block", mx: "auto", mb: 1.5 }}
            />
            <Typography variant="h5" component="h1" color="primary" sx={{ fontWeight: 700 }}>
              {title}
            </Typography>
            {subtitle && <Typography color="text.secondary">{subtitle}</Typography>}
          </Box>
          {children}
          {/* Small and last, on every signed-out page (Google's consent screen links here too). */}
          <Stack
            direction="row"
            spacing={2}
            sx={{ justifyContent: "center", "& a": { fontSize: 12, color: "text.secondary" } }}
          >
            <Link href="/privacy">Privacy Policy</Link>
            <Link href="/terms">Terms of Use</Link>
          </Stack>
        </Stack>
      </Paper>
    </Box>
  );
}

/** A small centered row of links under a form, e.g. "Forgot password?" and "Create account". */
export function AuthLinks({ children }: { children: ReactNode }) {
  return (
    <Stack
      direction="row"
      spacing={2}
      sx={{ justifyContent: "center", flexWrap: "wrap", "& a": { fontSize: 14 } }}
    >
      {children}
    </Stack>
  );
}

export function AuthLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Typography component={Link} href={href} sx={{ color: "primary.main" }}>
      {children}
    </Typography>
  );
}

/** A big button that goes to another page (e.g. "Go to Maple Flow" after confirming). */
export function AuthButtonLink({
  href,
  children,
  variant = "contained",
}: {
  href: string;
  children: ReactNode;
  variant?: "contained" | "outlined";
}) {
  return (
    <Button component={Link} href={href} variant={variant} size="large">
      {children}
    </Button>
  );
}
