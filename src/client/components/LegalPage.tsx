"use client";

import Box from "@mui/material/Box";
import Link from "@mui/material/Link";
import Paper from "@mui/material/Paper";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import NextLink from "next/link";
import type { ReactNode } from "react";
import { BRAND_GRADIENT } from "@/brand";
import { MapleLogo } from "./MapleLogo";

/**
 * A long, readable page (Privacy Policy, Terms of Use) in the sign-in card's style: brand strip,
 * logo back to the site, the title and its date, then sections. Readable signed in or out.
 */
export function LegalPage({
  title,
  updated,
  children,
}: {
  title: string;
  /** When the text last changed, e.g. "November 29, 2026". */
  updated: string;
  children: ReactNode;
}) {
  return (
    <Box sx={{ minHeight: "100dvh", py: { xs: 2, sm: 5 }, px: 2 }}>
      <Paper
        elevation={3}
        component="main"
        sx={{
          maxWidth: 760,
          mx: "auto",
          p: { xs: 3, sm: 5 },
          position: "relative",
          overflow: "hidden",
          "&::before": {
            content: '""',
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            height: 6,
            background: BRAND_GRADIENT,
          },
          // Body text sizes and spacing for reading, not for app UI.
          "& h2": { mt: 4, mb: 1 },
          "& p, & li": { lineHeight: 1.7 },
          "& ul": { pl: 3, my: 1 },
        }}
      >
        <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", mb: 3 }}>
          <Link component={NextLink} href="/" aria-label="Maple Flow home" sx={{ display: "flex" }}>
            <MapleLogo gradient aria-hidden sx={{ fontSize: 40 }} />
          </Link>
          <Typography variant="h6" component="span" color="primary" sx={{ fontWeight: 700 }}>
            Maple Flow
          </Typography>
        </Stack>
        <Typography variant="h4" component="h1" sx={{ fontWeight: 700 }}>
          {title}
        </Typography>
        <Typography color="text.secondary" sx={{ mb: 2 }}>
          Last updated {updated}
        </Typography>
        {children}
        <Typography variant="body2" color="text.secondary" sx={{ mt: 5 }}>
          <Link component={NextLink} href="/privacy">
            Privacy Policy
          </Link>
          {" · "}
          <Link component={NextLink} href="/terms">
            Terms of Use
          </Link>
          {" · "}
          <Link component={NextLink} href="/">
            Maple Flow
          </Link>
        </Typography>
      </Paper>
    </Box>
  );
}

/** A section heading inside a LegalPage. */
export function LegalHeading({ children }: { children: ReactNode }) {
  return (
    <Typography variant="h6" component="h2" sx={{ fontWeight: 700 }}>
      {children}
    </Typography>
  );
}
