"use client";

import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import ButtonBase from "@mui/material/ButtonBase";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogContentText from "@mui/material/DialogContentText";
import DialogTitle from "@mui/material/DialogTitle";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { chooseAvatarAction } from "@/app/auth-actions";
import type { AvatarOption } from "@/server/auth/accounts";
import { blueContainedSx } from "../buttons";
import { UserAvatar } from "./UserAvatar";

const LABELS: Record<AvatarOption["source"], string> = {
  google: "Google Photo",
  github: "GitHub Photo",
  initials: "Initials",
};

type Person = { name: string | null; email: string | null };

/** The options as a row of tiles, one selected. */
function AvatarOptions({
  person,
  options,
  value,
  onChange,
}: {
  person: Person;
  options: AvatarOption[];
  value: AvatarOption["source"];
  onChange: (source: AvatarOption["source"]) => void;
}) {
  return (
    <Stack
      direction="row"
      role="radiogroup"
      aria-label="Avatar"
      sx={{ gap: 1.5, flexWrap: "wrap" }}
    >
      {options.map((option) => {
        const selected = option.source === value;
        return (
          <ButtonBase
            key={option.source}
            role="radio"
            aria-checked={selected}
            aria-label={LABELS[option.source]}
            onClick={() => onChange(option.source)}
            sx={{
              position: "relative",
              flexDirection: "column",
              gap: 1,
              width: 112,
              py: 1.5,
              borderRadius: 2,
              border: 2,
              borderColor: selected ? "primary.main" : "divider",
              "&:hover": { borderColor: selected ? "primary.main" : "text.secondary" },
            }}
          >
            <UserAvatar
              user={{ name: person.name, email: person.email ?? "?", image: option.image }}
              size={56}
              alt=""
            />
            <Typography variant="body2">{LABELS[option.source]}</Typography>
            {selected && (
              <CheckCircleIcon
                color="primary"
                fontSize="small"
                aria-hidden
                sx={{ position: "absolute", top: 6, right: 6 }}
              />
            )}
          </ButtonBase>
        );
      })}
    </Stack>
  );
}

/** Which option shows `image` (initials if none match). */
const sourceOf = (options: AvatarOption[], image: string | null) =>
  options.find((o) => o.image === image)?.source ?? "initials";

/** Save a choice, then refresh the page so the top bar and lists show it. */
function useChooseAvatar() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const choose = (source: AvatarOption["source"], then?: () => void) =>
    start(async () => {
      const result = await chooseAvatarAction(source);
      if (result?.error) return setError(result.error);
      setError(null);
      then?.();
      router.refresh();
    });
  return { choose, pending, error };
}

/**
 * Asked once, after a new account first has a sign-in photo: keep that photo or use initials.
 * It stays until they save (closing would only bring it back on the next page).
 */
export function AvatarChoiceDialog({
  person,
  current,
  options,
}: {
  person: Person;
  current: string | null;
  options: AvatarOption[];
}) {
  const [value, setValue] = useState(() => sourceOf(options, current));
  const [open, setOpen] = useState(true);
  const { choose, pending, error } = useChooseAvatar();
  return (
    <Dialog open={open} maxWidth="xs" fullWidth aria-labelledby="avatar-choice-title">
      <DialogTitle id="avatar-choice-title">Choose Your Avatar</DialogTitle>
      <DialogContent>
        <DialogContentText sx={{ mb: 2 }}>
          This is how your teammates will see you. You can change it anytime on your Account page.
        </DialogContentText>
        {error && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {error}
          </Alert>
        )}
        <AvatarOptions person={person} options={options} value={value} onChange={setValue} />
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button
          variant="contained"
          sx={blueContainedSx}
          disabled={pending}
          onClick={() => choose(value, () => setOpen(false))}
        >
          Save
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** The Account page's avatar picker: saves as soon as a tile is picked. */
export function AvatarSetting({
  person,
  current,
  options,
}: {
  person: Person;
  current: string | null;
  options: AvatarOption[];
}) {
  const [value, setValue] = useState(() => sourceOf(options, current));
  const { choose, error } = useChooseAvatar();
  return (
    <Box>
      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}
      <AvatarOptions
        person={person}
        options={options}
        value={value}
        onChange={(source) => {
          setValue(source);
          choose(source);
        }}
      />
      {options.length === 1 && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
          Sign in with Google or GitHub once to also use that photo.
        </Typography>
      )}
    </Box>
  );
}
