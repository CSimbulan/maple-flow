"use client";

import CloseIcon from "@mui/icons-material/Close";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import IconButton from "@mui/material/IconButton";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import { useActionState, useState } from "react";
import {
  forgotPasswordAction,
  resendVerificationAction,
  resetPasswordAction,
  savePasswordAction,
  signInWithPassword,
  signUpAction,
  updateNameAction,
  type FormState,
} from "@/app/auth-actions";
import { blueContainedSx } from "../buttons";

function Feedback({ state }: { state: FormState }) {
  if (state?.error) return <Alert severity="error">{state.error}</Alert>;
  if (state?.message) return <Alert severity="success">{state.message}</Alert>;
  return null;
}

const PASSWORD_HELP = "At least 8 characters.";

/** Email and password, for the sign-in page. */
export function PasswordSignInForm({ next }: { next?: string | null }) {
  const [state, action, pending] = useActionState(signInWithPassword, null);
  return (
    <form action={action}>
      {next && <input type="hidden" name="next" value={next} />}
      <Stack spacing={1.5}>
        <Feedback state={state} />
        <TextField
          name="email"
          defaultValue={state?.values?.email}
          type="email"
          label="Email"
          autoComplete="email"
          required
          fullWidth
        />
        <TextField
          name="password"
          type="password"
          label="Password"
          autoComplete="current-password"
          required
          fullWidth
        />
        <Button type="submit" variant="contained" size="large" disabled={pending}>
          Sign In
        </Button>
      </Stack>
    </form>
  );
}

export function SignUpForm() {
  const [state, action, pending] = useActionState(signUpAction, null);
  return (
    <form action={action}>
      <Stack spacing={1.5}>
        <Feedback state={state} />
        <TextField
          name="name"
          label="Name"
          defaultValue={state?.values?.name}
          autoComplete="name"
          required
          fullWidth
        />
        <TextField
          name="email"
          defaultValue={state?.values?.email}
          type="email"
          label="Email"
          autoComplete="email"
          required
          fullWidth
        />
        <TextField
          name="password"
          type="password"
          label="Password"
          autoComplete="new-password"
          helperText={PASSWORD_HELP}
          slotProps={{ htmlInput: { minLength: 8, maxLength: 128 } }}
          required
          fullWidth
        />
        <Button type="submit" variant="contained" size="large" disabled={pending}>
          Create Account
        </Button>
      </Stack>
    </form>
  );
}

export function ForgotPasswordForm() {
  const [state, action, pending] = useActionState(forgotPasswordAction, null);
  return (
    <form action={action}>
      <Stack spacing={1.5}>
        <Feedback state={state} />
        <TextField
          name="email"
          defaultValue={state?.values?.email}
          type="email"
          label="Email"
          autoComplete="email"
          required
          fullWidth
        />
        <Button type="submit" variant="contained" size="large" disabled={pending}>
          Send Link
        </Button>
      </Stack>
    </form>
  );
}

export function ResetPasswordForm({ token }: { token: string }) {
  const [state, action, pending] = useActionState(resetPasswordAction.bind(null, token), null);
  return (
    <form action={action}>
      <Stack spacing={1.5}>
        <Feedback state={state} />
        <TextField
          name="password"
          type="password"
          label="New Password"
          autoComplete="new-password"
          helperText={PASSWORD_HELP}
          slotProps={{ htmlInput: { minLength: 8, maxLength: 128 } }}
          required
          fullWidth
          autoFocus
        />
        <Button type="submit" variant="contained" size="large" disabled={pending}>
          Reset Password
        </Button>
      </Stack>
    </form>
  );
}

/** The Account page's password form: change it (with the current one) or set a first one. */
export function SavePasswordForm({ hasPassword }: { hasPassword: boolean }) {
  const [state, action, pending] = useActionState(savePasswordAction, null);
  return (
    <form action={action}>
      <Stack spacing={1.5} sx={{ maxWidth: 360 }}>
        <Feedback state={state} />
        {hasPassword && (
          <TextField
            name="current"
            type="password"
            label="Current Password"
            autoComplete="current-password"
            size="small"
            required
          />
        )}
        <TextField
          name="password"
          type="password"
          label="New Password"
          autoComplete="new-password"
          helperText={`${PASSWORD_HELP} Signs you out on your other devices.`}
          slotProps={{ htmlInput: { minLength: 8, maxLength: 128 } }}
          size="small"
          required
        />
        <Button
          type="submit"
          variant="contained"
          disabled={pending}
          sx={{ ...blueContainedSx, alignSelf: "flex-start" }}
        >
          {hasPassword ? "Change Password" : "Set Password"}
        </Button>
      </Stack>
    </form>
  );
}

/** The Account page's name field. */
export function NameForm({ name }: { name: string }) {
  const [state, action, pending] = useActionState(updateNameAction, null);
  return (
    <form action={action}>
      <Stack spacing={1.5} sx={{ maxWidth: 360 }}>
        <Feedback state={state} />
        <TextField
          name="name"
          label="Name"
          defaultValue={state?.values?.name ?? name}
          autoComplete="name"
          size="small"
          required
        />
        <Button
          type="submit"
          variant="contained"
          disabled={pending}
          sx={{ ...blueContainedSx, alignSelf: "flex-start" }}
        >
          Save Name
        </Button>
      </Stack>
    </form>
  );
}

/** Shown to signed-in people whose email isn't confirmed yet, under the top bar. */
export function ConfirmEmailBanner({ email }: { email: string | null }) {
  const [state, action, pending] = useActionState(resendVerificationAction, null);
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;
  return (
    <Alert
      severity="warning"
      square
      action={
        <Stack direction="row" spacing={0.5} sx={{ alignItems: "center" }}>
          <form action={action}>
            <Button type="submit" color="inherit" size="small" disabled={pending}>
              Resend
            </Button>
          </form>
          <IconButton
            color="inherit"
            size="small"
            aria-label="Dismiss"
            onClick={() => setDismissed(true)}
          >
            <CloseIcon fontSize="small" />
          </IconButton>
        </Stack>
      }
      sx={{ alignItems: "center", "& .MuiAlert-action": { pt: 0, alignItems: "center" } }}
    >
      {state?.error ??
        state?.message ??
        `Confirm your email: we sent a link to ${email ?? "your address"}.`}
    </Alert>
  );
}
