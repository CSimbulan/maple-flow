"use client";

import { useMutation, useQuery } from "@apollo/client/react";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import ListSubheader from "@mui/material/ListSubheader";
import MenuItem from "@mui/material/MenuItem";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import { useRouter } from "next/navigation";
import { useMemo, useState, type FormEvent } from "react";
import {
  BOARD_TEMPLATES,
  DEFAULT_BOARD_TEMPLATE,
  boardTemplate,
  type BoardSetup,
} from "@/lib/board-templates";
import { boardGroups } from "../board-groups";
import { blueContainedSx, blueOutlinedSx } from "../buttons";
import { errorMessage, useNotify } from "../notify";
import { BoardSetupQuery, BoardTemplateChoicesQuery, CreateBoardMutation } from "../operations";
import { BoardColorPicker } from "./BoardColorPicker";
import { TemplatePreview } from "./TemplatePreview";

/** The Template select's value: a built-in template, a saved one, or copying another board. */
type Choice = `built-in:${string}` | `saved:${string}` | "copy";
const COPY: Choice = "copy";

/**
 * Names a new board in `projectId` and picks what it starts with: a built-in template, a
 * template saved in the workspace, or another board's lists and tags. Opens the board once made.
 */
export function CreateBoardDialog({
  projectId,
  onClose,
}: {
  projectId: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const notify = useNotify();
  const [title, setTitle] = useState("");
  const [choice, setChoice] = useState<Choice>(`built-in:${DEFAULT_BOARD_TEMPLATE}`);
  const [copyBoardId, setCopyBoardId] = useState("");
  const [background, setBackground] = useState(boardTemplate(DEFAULT_BOARD_TEMPLATE)!.background);
  const { data: choices } = useQuery(BoardTemplateChoicesQuery, {
    variables: { projectId },
    // Templates saved since the last visit, and boards made since, should be offered.
    fetchPolicy: "cache-and-network",
  });
  const copying = choice === COPY;
  const { data: copied } = useQuery(BoardSetupQuery, {
    variables: { id: copyBoardId },
    skip: !copying || !copyBoardId,
  });
  // The response includes the project's boards, so the project page updates by itself.
  const [createBoard, { loading }] = useMutation(CreateBoardMutation);

  const saved = choices?.project?.boardTemplates ?? [];
  const groups = useMemo(() => boardGroups(choices?.moveTargets ?? []), [choices]);

  // What the board will start with, for the preview.
  let setup: BoardSetup | null = null;
  let description = "";
  if (choice.startsWith("built-in:")) {
    const template = boardTemplate(choice.slice("built-in:".length));
    setup = template ?? null;
    description = template?.description ?? "";
  } else if (choice.startsWith("saved:")) {
    const template = saved.find((t) => `saved:${t.id}` === choice);
    setup = template ?? null;
    description = template
      ? `Saved by ${template.createdBy?.name ?? template.createdBy?.email ?? "someone"}.`
      : "";
  } else {
    const board = copied?.board?.id === copyBoardId ? copied.board : null;
    setup = board && {
      background: board.background,
      lists: board.lists,
      tags: board.tags,
    };
    description = "Copies the board's lists and tags, not its cards.";
  }

  function pick(value: Choice) {
    setChoice(value);
    if (value.startsWith("built-in:")) {
      const template = boardTemplate(value.slice("built-in:".length));
      if (template) setBackground(template.background);
    } else if (value.startsWith("saved:")) {
      const template = saved.find((t) => `saved:${t.id}` === value);
      if (template) setBackground(template.background);
    } else {
      const board = choices?.moveTargets.find((b) => b.id === copyBoardId);
      if (board) setBackground(board.background);
    }
  }

  function pickBoard(id: string) {
    setCopyBoardId(id);
    const board = choices?.moveTargets.find((b) => b.id === id);
    if (board) setBackground(board.background);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const source = choice.startsWith("built-in:")
      ? { builtInTemplate: choice.slice("built-in:".length) }
      : choice.startsWith("saved:")
        ? { savedTemplateId: choice.slice("saved:".length) }
        : { copyFromBoardId: copyBoardId };
    try {
      const { data } = await createBoard({
        variables: { projectId, title: title.trim(), background, ...source },
      });
      if (data) router.push(`/b/${data.createBoard.id}`);
    } catch (err) {
      notify(errorMessage(err));
    }
  }

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <form onSubmit={submit}>
        <DialogTitle>Create Board</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TemplatePreview setup={setup} background={background} />
            <TextField
              autoFocus
              label="Board Title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              fullWidth
              slotProps={{ htmlInput: { maxLength: 200 } }}
            />
            <TextField
              select
              label="Template"
              value={choice}
              onChange={(e) => pick(e.target.value as Choice)}
              helperText={description}
              fullWidth
            >
              <ListSubheader>Built-in Templates</ListSubheader>
              {BOARD_TEMPLATES.map((t) => (
                <MenuItem key={t.key} value={`built-in:${t.key}`} sx={{ pl: 3 }}>
                  {t.name}
                </MenuItem>
              ))}
              {saved.length > 0 && <ListSubheader>Workspace Templates</ListSubheader>}
              {saved.map((t) => (
                <MenuItem key={t.id} value={`saved:${t.id}`} sx={{ pl: 3 }}>
                  {t.name}
                </MenuItem>
              ))}
              <ListSubheader>Other</ListSubheader>
              <MenuItem value={COPY} sx={{ pl: 3 }} disabled={!!choices && groups.length === 0}>
                Copy Existing Board
              </MenuItem>
            </TextField>
            {copying && (
              <TextField
                select
                label="Board"
                value={copyBoardId}
                onChange={(e) => pickBoard(e.target.value)}
                required
                fullWidth
              >
                {groups.flatMap((g) => [
                  <ListSubheader key={`group:${g.label}`}>{g.label}</ListSubheader>,
                  ...g.boards.map((b) => (
                    <MenuItem key={b.id} value={b.id} sx={{ pl: 3 }}>
                      {b.label}
                    </MenuItem>
                  )),
                ])}
              </TextField>
            )}
            <BoardColorPicker value={background} onChange={setBackground} />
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
            disabled={!title.trim() || (copying && !copyBoardId) || loading}
          >
            Create
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
