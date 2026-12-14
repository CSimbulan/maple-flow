"use client";

import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import Checkbox from "@mui/material/Checkbox";
import FormControl from "@mui/material/FormControl";
import FormControlLabel from "@mui/material/FormControlLabel";
import FormLabel from "@mui/material/FormLabel";
import MenuItem from "@mui/material/MenuItem";
import Radio from "@mui/material/Radio";
import RadioGroup from "@mui/material/RadioGroup";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import Link from "next/link";
import { startTransition, useActionState, useId, useState, type FormEvent } from "react";
import { sendFeedbackAction } from "@/app/feedback-actions";
import {
  FEEDBACK_AREAS,
  FEEDBACK_MESSAGE_MAX,
  FEEDBACK_MESSAGE_PLACEHOLDERS,
  FEEDBACK_STEPS_MAX,
  FEEDBACK_SUBJECT_MAX,
  FEEDBACK_SUBJECT_PLACEHOLDERS,
  FEEDBACK_TYPE_LABELS,
  FEEDBACK_TYPES,
  type FeedbackType,
} from "@/lib/feedback";
import { HOME_PATH } from "@/lib/start-page";
import { blueContainedSx, blueOutlinedSx } from "../buttons";

const STEPS_PLACEHOLDER = "1. Open a board\n2. Drag a card to another list\n3. Reload the page";

type Props = {
  /** The page they came from: sent with the report, and where Cancel and Go Back return to. */
  from: string | null;
  /** Their email, for "You can reply to me at …" (null: no such choice). */
  email: string | null;
  /** The Area to start on, from the page they came from ("" for Not sure). */
  defaultArea: string;
};

/** /feedback: a bug report, idea or anything else, saved and emailed to the site's owner. */
export function FeedbackForm(props: Props) {
  // Send Another starts over with a fresh form (a new key resets its action state).
  const [round, setRound] = useState(0);
  return <FeedbackRound key={round} {...props} onAnother={() => setRound((r) => r + 1)} />;
}

/** A checkbox's label lines up with the box's top when it wraps. */
const checkboxSx = { alignItems: "flex-start", "& .MuiCheckbox-root": { mt: -1 }, minWidth: 0 };

/** "1,234 / 5,000", under a text box. */
const count = (length: number, max: number) =>
  `${length.toLocaleString("en")} / ${max.toLocaleString("en")}${length >= max ? " (limit reached)" : ""}`;

function FeedbackRound({ from, email, defaultArea, onAnother }: Props & { onAnother: () => void }) {
  const id = useId();
  const [state, action, pending] = useActionState(sendFeedbackAction, null);
  // Controlled, and sent from onSubmit rather than <form action>: a form action clears the
  // fields afterwards, which would lose what was typed when sending fails.
  const [type, setType] = useState<FeedbackType>("BUG");
  const [area, setArea] = useState(defaultArea);
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [steps, setSteps] = useState("");
  const [allowReply, setAllowReply] = useState(true);
  const [shareDevice, setShareDevice] = useState(true);
  const back = from ?? HOME_PATH;

  if (state?.sent) {
    return (
      <Stack spacing={2}>
        <Alert severity="success">Thanks! Your feedback was sent.</Alert>
        <Stack direction="row" spacing={1}>
          <Button component={Link} href={back} variant="contained" sx={blueContainedSx}>
            Go Back
          </Button>
          <Button variant="outlined" onClick={onAnother} sx={blueOutlinedSx}>
            Send Another
          </Button>
        </Stack>
      </Stack>
    );
  }

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    // Only when they leave "Include my browser, device and window size" ticked.
    if (shareDevice) {
      formData.set("userAgent", navigator.userAgent);
      formData.set("viewport", `${window.innerWidth}×${window.innerHeight}`);
    }
    startTransition(() => action(formData));
  };

  const countSx = { textAlign: "right", fontVariantNumeric: "tabular-nums" } as const;
  return (
    <form onSubmit={submit}>
      {from && <input type="hidden" name="page" value={from} />}
      <Stack spacing={2.5}>
        {state?.error && <Alert severity="error">{state.error}</Alert>}

        <FormControl>
          <FormLabel id={`${id}-type`}>Type</FormLabel>
          <RadioGroup
            row
            name="type"
            aria-labelledby={`${id}-type`}
            value={type}
            onChange={(e) => setType(e.target.value as FeedbackType)}
          >
            {FEEDBACK_TYPES.map((t) => (
              <FormControlLabel
                key={t}
                value={t}
                control={<Radio />}
                label={FEEDBACK_TYPE_LABELS[t]}
              />
            ))}
          </RadioGroup>
        </FormControl>

        <TextField
          select
          name="area"
          label="Area"
          value={area}
          onChange={(e) => setArea(e.target.value)}
          sx={{ maxWidth: { sm: 320 } }}
          fullWidth
        >
          <MenuItem value="">Not sure</MenuItem>
          {FEEDBACK_AREAS.map((a) => (
            <MenuItem key={a} value={a}>
              {a}
            </MenuItem>
          ))}
        </TextField>

        <TextField
          name="subject"
          label="Subject"
          placeholder={FEEDBACK_SUBJECT_PLACEHOLDERS[type]}
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          required
          fullWidth
          slotProps={{ htmlInput: { maxLength: FEEDBACK_SUBJECT_MAX } }}
        />

        <TextField
          name="message"
          label="Message"
          placeholder={FEEDBACK_MESSAGE_PLACEHOLDERS[type]}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          multiline
          minRows={6}
          required
          fullWidth
          helperText={count(message.length, FEEDBACK_MESSAGE_MAX)}
          slotProps={{
            htmlInput: { maxLength: FEEDBACK_MESSAGE_MAX },
            formHelperText: { sx: countSx },
          }}
        />

        {type === "BUG" && (
          <TextField
            name="steps"
            label="Steps to Reproduce"
            placeholder={STEPS_PLACEHOLDER}
            value={steps}
            onChange={(e) => setSteps(e.target.value)}
            multiline
            minRows={4}
            fullWidth
            helperText="Optional. What you did, step by step, so we can make it happen too."
            slotProps={{ htmlInput: { maxLength: FEEDBACK_STEPS_MAX } }}
          />
        )}

        <Stack spacing={1}>
          {email && (
            <FormControlLabel
              control={
                <Checkbox
                  name="allowReply"
                  checked={allowReply}
                  onChange={(e) => setAllowReply(e.target.checked)}
                />
              }
              label={`You can reply to me at ${email}`}
              sx={checkboxSx}
              slotProps={{ typography: { sx: { overflowWrap: "anywhere" } } }}
            />
          )}
          <FormControlLabel
            control={
              <Checkbox
                name="shareDevice"
                checked={shareDevice}
                onChange={(e) => setShareDevice(e.target.checked)}
              />
            }
            label="Include my browser, device and window size"
            sx={checkboxSx}
          />
        </Stack>

        <Typography variant="body2" color="text.secondary">
          Included automatically: your name and account,
          {from ? ` the page you came from (${from})` : " the page you came from"} and the app
          version.
        </Typography>

        <Stack direction="row" spacing={1}>
          <Button type="submit" variant="contained" disabled={pending} sx={blueContainedSx}>
            {pending ? "Sending" : "Send Feedback"}
          </Button>
          <Button component={Link} href={back} variant="outlined" sx={blueOutlinedSx}>
            Cancel
          </Button>
        </Stack>
      </Stack>
    </form>
  );
}
