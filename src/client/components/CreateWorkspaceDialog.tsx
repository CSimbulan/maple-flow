"use client";

import { useMutation } from "@apollo/client/react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogContentText from "@mui/material/DialogContentText";
import DialogTitle from "@mui/material/DialogTitle";
import MenuItem from "@mui/material/MenuItem";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { boardTextColor } from "@/lib/board-colors";
import {
  DEFAULT_WORKSPACE_TEMPLATE,
  WORKSPACE_TEMPLATES,
  boardTemplate,
  workspaceTemplate,
} from "@/lib/board-templates";
import { blueContainedSx, blueOutlinedSx } from "../buttons";
import { errorMessage, useNotify } from "../notify";
import { CreateWorkspaceMutation, WorkspacesQuery } from "../operations";

/**
 * Names a new workspace, picks a template for its projects and boards, creates it and opens it.
 * Used by the top-bar switcher and the sidebar.
 */
export function CreateWorkspaceDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  /** Called once it's created, before opening it (e.g. to close the mobile drawer). */
  onCreated?: () => void;
}) {
  const router = useRouter();
  const notify = useNotify();
  const [name, setName] = useState("");
  const [templateKey, setTemplateKey] = useState(DEFAULT_WORKSPACE_TEMPLATE);
  const [createOrg, { loading }] = useMutation(CreateWorkspaceMutation, {
    refetchQueries: [WorkspacesQuery],
  });
  const template = workspaceTemplate(templateKey)!;

  async function submit(e: FormEvent) {
    e.preventDefault();
    try {
      const { data } = await createOrg({ variables: { name: name.trim(), template: templateKey } });
      if (data) {
        onCreated?.();
        onClose();
        router.push(`/w/${data.createWorkspace.id}`);
      }
    } catch (err) {
      notify(errorMessage(err));
    }
  }

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs">
      <form onSubmit={submit}>
        <DialogTitle>Create Workspace</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 2 }}>You&apos;ll be its owner.</DialogContentText>
          <Stack spacing={2}>
            <TextField
              autoFocus
              fullWidth
              required
              label="Workspace Name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              slotProps={{ htmlInput: { maxLength: 100 } }}
            />
            <TextField
              select
              fullWidth
              label="Template"
              value={templateKey}
              onChange={(e) => setTemplateKey(e.target.value)}
              helperText={template.description}
            >
              {WORKSPACE_TEMPLATES.map((t) => (
                <MenuItem key={t.key} value={t.key}>
                  {t.name}
                </MenuItem>
              ))}
            </TextField>
            {/* What it starts with: each project and its boards, in their colors. */}
            <Stack spacing={1} aria-label="Projects and boards it starts with" role="list">
              {template.projects.map((p) => (
                <Box key={p.name} role="listitem">
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>
                    {p.name}
                  </Typography>
                  <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5, mt: 0.5 }}>
                    {p.boards.length === 0 ? (
                      <Typography variant="body2" color="text.secondary">
                        No boards yet
                      </Typography>
                    ) : (
                      p.boards.map((b) => {
                        const bg = boardTemplate(b.template)!.background;
                        return (
                          <Box
                            key={b.title}
                            sx={{
                              px: 1,
                              py: 0.25,
                              borderRadius: 1,
                              bgcolor: bg,
                              color: boardTextColor(bg),
                              fontSize: 13,
                              fontWeight: 600,
                            }}
                          >
                            {b.title}
                          </Box>
                        );
                      })
                    )}
                  </Box>
                </Box>
              ))}
            </Stack>
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button variant="outlined" onClick={onClose} sx={blueOutlinedSx}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="contained"
            sx={blueContainedSx}
            disabled={loading || !name.trim()}
          >
            Create
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
