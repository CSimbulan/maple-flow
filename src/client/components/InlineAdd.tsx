"use client";

import AddIcon from "@mui/icons-material/Add";
import { DARK_TEXT } from "@/lib/board-colors";
import CloseIcon from "@mui/icons-material/Close";
import Button from "@mui/material/Button";
import IconButton from "@mui/material/IconButton";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Tooltip from "@mui/material/Tooltip";
import { useState, type FormEvent, type ReactNode } from "react";
import { BRAND } from "@/brand";

/**
 * "+ Add List" style composer. Closes after a successful add; if `onAdd` rejects (it reports the
 * error itself), it stays open with the text so it can be retried.
 */
export function InlineAdd({
  label,
  placeholder,
  submitLabel,
  onAdd,
  variant = "light",
  onLightBoard = false,
  children,
}: {
  label: string;
  placeholder: string;
  submitLabel: string;
  onAdd: (title: string) => Promise<unknown>;
  variant?: "light" | "dark";
  /** With variant "dark": the board's color is light, so the round button is dark on it. */
  onLightBoard?: boolean;
  /** Extra fields shown under the title while the composer is open (e.g. a color picker). */
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);

  if (!open && variant === "dark") {
    // On the board background: a round "+" button, named by the label (also its tooltip).
    return (
      <Tooltip title={label}>
        <IconButton
          aria-label={label}
          onClick={() => setOpen(true)}
          sx={{
            width: 40,
            height: 40,
            boxShadow: 3,
            color: onLightBoard ? DARK_TEXT : "#fff",
            bgcolor: onLightBoard ? "rgba(255,255,255,0.6)" : "rgba(255,255,255,0.24)",
            "&:hover": {
              bgcolor: onLightBoard ? "rgba(255,255,255,0.8)" : "rgba(255,255,255,0.32)",
            },
          }}
        >
          <AddIcon />
        </IconButton>
      </Tooltip>
    );
  }

  if (!open) {
    return (
      <Button
        startIcon={<AddIcon />}
        onClick={() => setOpen(true)}
        fullWidth
        sx={{ justifyContent: "flex-start", color: "text.secondary" }}
      >
        {label}
      </Button>
    );
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const value = title.trim();
    if (!value) return;
    setBusy(true);
    try {
      await onAdd(value);
      setTitle("");
      setOpen(false);
    } catch {
      // Already reported by onAdd; keep the composer open to retry.
    } finally {
      setBusy(false);
    }
  }

  return (
    <Stack
      component="form"
      onSubmit={submit}
      spacing={1}
      sx={{
        bgcolor: variant === "dark" ? BRAND.warmWhite : undefined,
        p: variant === "dark" ? 1 : 0,
        borderRadius: 2,
      }}
    >
      <TextField
        autoFocus
        size="small"
        placeholder={placeholder}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
        }}
        slotProps={{ htmlInput: { "aria-label": placeholder, maxLength: 200 } }}
        sx={{ bgcolor: "background.paper" }}
      />
      {children}
      <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
        <Button type="submit" variant="contained" size="small" disabled={busy || !title.trim()}>
          {submitLabel}
        </Button>
        <IconButton size="small" aria-label="Cancel" onClick={() => setOpen(false)}>
          <CloseIcon fontSize="small" />
        </IconButton>
      </Stack>
    </Stack>
  );
}
