"use client";

import { useMutation } from "@apollo/client/react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogContentText from "@mui/material/DialogContentText";
import DialogTitle from "@mui/material/DialogTitle";
import FormControlLabel from "@mui/material/FormControlLabel";
import MenuItem from "@mui/material/MenuItem";
import Stack from "@mui/material/Stack";
import Switch from "@mui/material/Switch";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import {
  ARCHIVE_AFTER_DAYS,
  DEFAULT_WEEKDAY,
  WEEKDAYS,
  calendarDay,
  guessDoneList,
  weekRangeLabel,
  weekdayLabel,
} from "@/lib/weekly";
import type { Board } from "../board-moves";
import { blueContainedSx, blueOutlinedSx } from "../buttons";
import { errorMessage, useNotify } from "../notify";
import { BoardDetailQuery, SetWeeklyRefreshMutation, StartNextWeekMutation } from "../operations";

/** "America/New_York" as "America/New York". */
const zoneName = (timeZone: string) => timeZone.replace(/_/g, " ");

/** Names as "A", "A and B", "A, B and C", each in quotes. */
const quoted = (names: string[]) =>
  names
    .map((n) => `“${n}”`)
    .join(", ")
    .replace(/, ([^,]*)$/, " and $1");

/**
 * Weekly Refresh settings for a board: turn it on or off, pick the start day, and start next week
 * early. A week starts at 12:00 AM in the time zone of whoever turned it on.
 */
export function WeeklyRefreshDialog({ board, onClose }: { board: Board; onClose: () => void }) {
  const router = useRouter();
  const notify = useNotify();
  const saved = board.weekly;
  const [enabled, setEnabled] = useState(!!saved);
  const [weekday, setWeekday] = useState(saved?.weekday ?? DEFAULT_WEEKDAY);
  const [confirmStart, setConfirmStart] = useState(false);
  // Keeps the time zone it was turned on in; a new one comes from this browser.
  const timeZone = saved?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [save, { loading: saving }] = useMutation(SetWeeklyRefreshMutation);
  const [startNextWeek, { loading: starting }] = useMutation(StartNextWeekMutation, {
    // This board becomes a past week; refresh it for when someone comes back to it.
    refetchQueries: [{ query: BoardDetailQuery, variables: { id: board.id } }],
  });

  const doneLists = board.lists.filter((l) => l.done);
  const guess = guessDoneList(board.lists);
  const changed = enabled !== !!saved || (enabled && weekday !== saved?.weekday);
  const nextWeek = saved && calendarDay(new Date(saved.nextRefreshAt), saved.timeZone);

  async function submit(e: FormEvent) {
    e.preventDefault();
    try {
      await save({
        variables: enabled
          ? { boardId: board.id, enabled, weekday, timeZone }
          : { boardId: board.id, enabled },
      });
      notify(enabled ? "Weekly Refresh is on" : "Weekly Refresh is off", "success");
      onClose();
    } catch (err) {
      notify(errorMessage(err));
    }
  }

  async function start() {
    try {
      const { data } = await startNextWeek({ variables: { boardId: board.id } });
      const next = data?.startNextWeek;
      if (!next) return;
      notify(`Started the week of ${weekRangeLabel(next.weekOf!)}`, "success");
      router.push(`/b/${next.id}`);
    } catch (err) {
      notify(errorMessage(err));
      setConfirmStart(false);
    }
  }

  return (
    <>
      <Dialog open onClose={onClose} fullWidth maxWidth="sm">
        <form onSubmit={submit}>
          <DialogTitle>Weekly Refresh</DialogTitle>
          <DialogContent>
            <DialogContentText>
              Start a new copy of this board every week. Cards that aren&apos;t in a Done list move
              to the new board, and this one moves to Past Weeks on the project page, where
              it&apos;s archived after {ARCHIVE_AFTER_DAYS} days.
            </DialogContentText>
            <Stack spacing={2} sx={{ mt: 2 }}>
              <FormControlLabel
                control={
                  <Switch checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
                }
                label="New Board Every Week"
              />
              <TextField
                select
                label="Start Day"
                value={weekday}
                onChange={(e) => setWeekday(Number(e.target.value))}
                disabled={!enabled}
                helperText={`Each week starts at 12:00 AM on ${weekdayLabel(weekday)}, ${zoneName(
                  timeZone,
                )} time.`}
                sx={{ maxWidth: 320 }}
              >
                {WEEKDAYS.map((d) => (
                  <MenuItem key={d.value} value={d.value}>
                    {d.label}
                  </MenuItem>
                ))}
              </TextField>
              {doneLists.length > 0 ? (
                <Typography variant="body2" color="text.secondary">
                  Cards in {quoted(doneLists.map((l) => l.title))} stay on this week&apos;s board.
                  Change which lists count with Done List in a list&apos;s menu.
                </Typography>
              ) : saved || !guess ? (
                <Alert severity="warning">
                  No list is marked Done, so every card will move to next week&apos;s board. Mark
                  one with Done List in its list menu.
                </Alert>
              ) : (
                enabled && (
                  <Alert severity="info">
                    Saving marks “{guess.title}” as the Done list. Change it with Done List in a
                    list&apos;s menu.
                  </Alert>
                )
              )}
              {saved && nextWeek && (
                <Typography variant="body2" color="text.secondary">
                  The next week, {weekRangeLabel(nextWeek)}, starts on{" "}
                  {new Date(saved.nextRefreshAt).toLocaleDateString(undefined, {
                    weekday: "long",
                    month: "short",
                    day: "numeric",
                    timeZone: saved.timeZone,
                  })}
                  .
                </Typography>
              )}
            </Stack>
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2, flexWrap: "wrap", gap: 1 }}>
            {saved && (
              <Button
                variant="outlined"
                onClick={() => setConfirmStart(true)}
                sx={{ ...blueOutlinedSx, mr: "auto" }}
              >
                Start Next Week Now
              </Button>
            )}
            <Box sx={{ display: "flex", gap: 1, ml: "auto" }}>
              <Button variant="outlined" onClick={onClose} sx={blueOutlinedSx}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant="contained"
                sx={blueContainedSx}
                disabled={!changed || saving}
              >
                Save
              </Button>
            </Box>
          </DialogActions>
        </form>
      </Dialog>

      <Dialog open={confirmStart} onClose={() => setConfirmStart(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Start Next Week Now?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            A new board for {nextWeek ? weekRangeLabel(nextWeek) : "next week"} takes this
            board&apos;s unfinished cards, and this board moves to Past Weeks.{" "}
            {saved && `${weekdayLabel(saved.weekday)}’s refresh won’t make another one.`}
          </DialogContentText>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button
            variant="outlined"
            onClick={() => setConfirmStart(false)}
            autoFocus
            sx={blueOutlinedSx}
          >
            Cancel
          </Button>
          <Button variant="contained" onClick={start} disabled={starting} sx={blueContainedSx}>
            Start Next Week
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
