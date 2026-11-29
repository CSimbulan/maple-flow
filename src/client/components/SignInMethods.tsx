"use client";

import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import LinkOffIcon from "@mui/icons-material/LinkOff";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import RadioButtonUncheckedIcon from "@mui/icons-material/RadioButtonUnchecked";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { useState, useTransition } from "react";
import { linkProviderAction, unlinkProviderAction } from "@/app/auth-actions";
import { blueContainedSx } from "../buttons";
import { ConfirmDelete } from "./ConfirmDelete";
import { ProviderIcon } from "./ProviderIcon";

export type ProviderState = {
  id: string;
  name: string;
  /** "linked": signs in now; "unlinked": switched off; "unused": never signed in with it. */
  status: "linked" | "unlinked" | "unused";
  /** The linked account's email, when it differs from this account's. */
  linkedEmail?: string | null;
};

const NOTES: Record<ProviderState["status"], string> = {
  linked: "Used to sign in",
  unlinked: "Unlinked",
  unused: "Not used yet",
};

function StatusIcon({ status }: { status: ProviderState["status"] | "set" | "unset" }) {
  if (status === "linked" || status === "set") {
    return <CheckCircleIcon fontSize="small" color="success" titleAccess="On" />;
  }
  if (status === "unlinked") {
    return <LinkOffIcon fontSize="small" color="disabled" titleAccess="Unlinked" />;
  }
  return <RadioButtonUncheckedIcon fontSize="small" color="disabled" titleAccess="Not used yet" />;
}

/**
 * The Account page's ways to sign in: Google and GitHub with Unlink or Link, then the password.
 * Unlinking asks first; linking goes through the provider's own sign-in.
 */
export function SignInMethods({
  providers,
  hasPassword,
  activeCount,
}: {
  providers: ProviderState[];
  hasPassword: boolean;
  /** How many ways they can sign in now; the last one can't be unlinked. */
  activeCount: number;
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // The provider whose unlinking is being confirmed (kept while the dialog fades out).
  const [toUnlink, setToUnlink] = useState<ProviderState | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const run = (action: () => Promise<{ error?: string } | null>, then?: () => void) =>
    start(async () => {
      const result = await action();
      setError(result?.error ?? null);
      if (!result?.error) then?.();
    });

  return (
    <Stack spacing={1.5}>
      {error && <Alert severity="error">{error}</Alert>}
      {providers.map((p) => (
        <Stack
          key={p.id}
          direction="row"
          spacing={1.5}
          sx={{ alignItems: "center", minHeight: 32 }}
        >
          <StatusIcon status={p.status} />
          <Typography
            sx={{ minWidth: 92, fontWeight: 600, display: "flex", alignItems: "center", gap: 1 }}
          >
            <ProviderIcon id={p.id} fontSize="small" />
            {p.name}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ flexGrow: 1 }}>
            {NOTES[p.status]}
            {p.status === "linked" && p.linkedEmail ? ` · ${p.linkedEmail}` : ""}
          </Typography>
          {p.status === "linked" ? (
            <Button
              size="small"
              variant="outlined"
              color="error"
              disabled={pending || activeCount <= 1}
              sx={{ minWidth: 72 }}
              title={
                activeCount <= 1
                  ? "Set a password first: this is your only way to sign in"
                  : undefined
              }
              onClick={() => {
                setToUnlink(p);
                setConfirmOpen(true);
              }}
            >
              Unlink
            </Button>
          ) : (
            <Button
              size="small"
              disabled={pending}
              variant="contained"
              onClick={() => run(() => linkProviderAction(p.id))}
              // MUI's default blue (the theme's primary is red), like the other save buttons.
              sx={{ ...blueContainedSx, minWidth: 72 }}
            >
              Link
            </Button>
          )}
        </Stack>
      ))}
      <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", minHeight: 32 }}>
        <StatusIcon status={hasPassword ? "set" : "unset"} />
        <Typography
          sx={{ minWidth: 92, fontWeight: 600, display: "flex", alignItems: "center", gap: 1 }}
        >
          <LockOutlinedIcon fontSize="small" aria-hidden />
          Password
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {hasPassword ? "Set" : "Not set: add one below"}
        </Typography>
      </Stack>
      {activeCount <= 1 && providers.some((p) => p.status === "linked") && (
        <Typography variant="caption" color="text.secondary">
          To unlink {providers.find((p) => p.status === "linked")?.name}, set a password or link
          another way to sign in first.
        </Typography>
      )}

      <ConfirmDelete
        open={confirmOpen}
        title={`Unlink ${toUnlink?.name ?? ""}?`}
        confirmLabel="Unlink"
        busy={pending}
        onClose={() => setConfirmOpen(false)}
        onConfirm={() => {
          if (!toUnlink) return;
          run(
            () => unlinkProviderAction(toUnlink.id),
            () => setConfirmOpen(false),
          );
        }}
      >
        You won&apos;t be able to sign in with {toUnlink?.name} until you link it again from this
        page. Your avatar stays as it is.
      </ConfirmDelete>
    </Stack>
  );
}
