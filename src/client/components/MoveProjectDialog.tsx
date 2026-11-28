"use client";

import { useMutation, useQuery } from "@apollo/client/react";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogContentText from "@mui/material/DialogContentText";
import DialogTitle from "@mui/material/DialogTitle";
import MenuItem from "@mui/material/MenuItem";
import TextField from "@mui/material/TextField";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { blueContainedSx, blueOutlinedSx } from "../buttons";
import { errorMessage, useNotify } from "../notify";
import { MoveProjectMutation, WorkspacesQuery } from "../operations";

/**
 * Pick another of the viewer's workspaces and move the project there, then open it in its new
 * workspace.
 */
export function MoveProjectDialog({
  open,
  project,
  workspace,
  onClose,
}: {
  open: boolean;
  project: { id: string; name: string };
  /** The workspace the project is in now. */
  workspace: { id: string; name: string };
  onClose: () => void;
}) {
  const router = useRouter();
  const notify = useNotify();
  const { data } = useQuery(WorkspacesQuery, { skip: !open });
  const [targetId, setTargetId] = useState("");
  const [moveProject, { loading }] = useMutation(MoveProjectMutation);
  const others = (data?.workspaces ?? []).filter((w) => w.id !== workspace.id);
  const target = others.find((w) => w.id === targetId);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!target) return;
    try {
      await moveProject({ variables: { id: project.id, workspaceId: target.id } });
      notify(`Moved “${project.name}” to ${target.name}`, "success");
      onClose();
      router.push(`/w/${target.id}/p/${project.id}`);
    } catch (err) {
      notify(errorMessage(err));
    }
  }

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <form onSubmit={submit}>
        <DialogTitle>Move to Workspace</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 2 }}>
            “{project.name}” and its boards move to the workspace you pick. Its members can open
            them; members of {workspace.name} who aren&apos;t there lose access, except people
            assigned to cards, who stay on those boards as guests.
          </DialogContentText>
          {data && others.length === 0 ? (
            <DialogContentText>You&apos;re not in any other workspace yet.</DialogContentText>
          ) : (
            <TextField
              select
              autoFocus
              fullWidth
              size="small"
              label="Workspace"
              value={target ? targetId : ""}
              onChange={(e) => setTargetId(e.target.value)}
            >
              {others.map((w) => (
                <MenuItem key={w.id} value={w.id}>
                  {w.name}
                </MenuItem>
              ))}
            </TextField>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button variant="outlined" onClick={onClose} sx={blueOutlinedSx}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="contained"
            disabled={!target || loading}
            sx={blueContainedSx}
          >
            Move
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
