"use client";

import { useMutation, useQuery } from "@apollo/client/react";
import AddIcon from "@mui/icons-material/Add";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogContentText from "@mui/material/DialogContentText";
import DialogTitle from "@mui/material/DialogTitle";
import Divider from "@mui/material/Divider";
import ListSubheader from "@mui/material/ListSubheader";
import MenuItem from "@mui/material/MenuItem";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import { useMemo, useState, type FormEvent } from "react";
import { sameTagName } from "@/lib/tags";
import { weekRangeLabel } from "@/lib/weekly";
import { blueContainedSx, blueOutlinedSx } from "../buttons";
import { errorMessage, useNotify } from "../notify";
import { MoveCardsToBoardMutation, MoveTargetBoardQuery, MoveTargetsQuery } from "../operations";

export interface MovingCard {
  id: string;
  title: string;
  /** The title of the list the card is in, to pick the list of the same name on the other board. */
  listTitle: string;
  tags: readonly { name: string }[];
  assignees: readonly { id: string; name: string | null; email: string }[];
}

/** The List select's value for "make a new list". */
const NEW_LIST = "new";

/** Names as "A", "A and B", "A, B and C". */
const joined = (names: string[]) => names.join(", ").replace(/, ([^,]*)$/, " and $1");

/**
 * Moves cards to a list on another board the viewer can open: from the card dialog (one card)
 * or a list's Move All Cards menu (every card in the list). Says first which tags the other
 * board will get and who will be unassigned.
 */
export function MoveCardsDialog({
  fromBoardId,
  cards,
  onClose,
  onMoved,
}: {
  fromBoardId: string;
  cards: MovingCard[];
  onClose: () => void;
  /** Called after the cards have moved (the dialog closes itself too). */
  onMoved?: () => void;
}) {
  const notify = useNotify();
  const { data: targetsData, loading: loadingTargets } = useQuery(MoveTargetsQuery, {
    fetchPolicy: "network-only",
  });
  const [boardId, setBoardId] = useState("");
  const [listId, setListId] = useState("");
  const [newListTitle, setNewListTitle] = useState(cards[0]?.listTitle ?? "");
  const { data: boardData, loading: loadingBoard } = useQuery(MoveTargetBoardQuery, {
    variables: { id: boardId },
    skip: !boardId,
  });
  const [moveCards, { loading: moving }] = useMutation(MoveCardsToBoardMutation);

  // Other boards, grouped by workspace and project, each sorted by name.
  const groups = useMemo(() => {
    const byGroup = new Map<string, { label: string; boards: { id: string; label: string }[] }>();
    for (const b of targetsData?.moveTargets ?? []) {
      if (b.id === fromBoardId) continue;
      const label = b.project ? `${b.project.workspace.name} › ${b.project.name}` : "Other Boards";
      const group = byGroup.get(label) ?? { label, boards: [] };
      group.boards.push({
        id: b.id,
        label: b.weekOf ? `${b.title} (${weekRangeLabel(b.weekOf)})` : b.title,
      });
      byGroup.set(label, group);
    }
    const byLabel = (a: { label: string }, b: { label: string }) => a.label.localeCompare(b.label);
    return [...byGroup.values()]
      .map((g) => ({ ...g, boards: g.boards.sort(byLabel) }))
      .sort(byLabel);
  }, [targetsData, fromBoardId]);

  const target = boardData?.board?.id === boardId ? boardData.board : undefined;
  const pickBoard = (id: string) => {
    setBoardId(id);
    setListId("");
  };
  // Until one is picked: the list named like the cards' list (ignoring case), else a new list
  // with that name.
  const sameName = target?.lists.find((l) => sameTagName(l.title, cards[0]?.listTitle ?? ""));
  const chosenListId = listId || sameName?.id || NEW_LIST;
  const makingList = chosenListId === NEW_LIST;
  const chosenList = target?.lists.find((l) => l.id === chosenListId);
  const canMove = !!target && (makingList ? !!newListTitle.trim() : !!chosenList);

  const newTags = target
    ? [...new Set(cards.flatMap((c) => c.tags.map((t) => t.name)))].filter(
        (name) => !target.tags.some((t) => sameTagName(t.name, name)),
      )
    : [];
  const unassigned = target
    ? [
        ...new Map(
          cards
            .flatMap((c) => c.assignees)
            .filter((a) => !target.members.some((m) => m.id === a.id))
            .map((a) => [a.id, a.name ?? a.email]),
        ).values(),
      ]
    : [];

  const one = cards.length === 1;
  const boardLabel = groups.flatMap((g) => g.boards).find((b) => b.id === boardId)?.label;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!canMove) return;
    const listTitle = makingList ? newListTitle.trim() : chosenList!.title;
    try {
      const { data } = await moveCards({
        variables: {
          cardIds: cards.map((c) => c.id),
          ...(makingList
            ? { toBoardId: boardId, newListTitle: listTitle }
            : { toListId: chosenList!.id }),
        },
      });
      const n = data?.moveCardsToBoard.moved ?? cards.length;
      notify(
        `Moved ${one ? `“${cards[0].title}”` : `${n} cards`} to ${boardLabel} › ${listTitle}`,
        "success",
      );
      onMoved?.();
      onClose();
    } catch (err) {
      notify(errorMessage(err));
    }
  }

  const noBoards = !loadingTargets && groups.length === 0;
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs">
      <form onSubmit={submit}>
        <DialogTitle>{one ? "Move Card" : `Move ${cards.length} Cards`}</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 2 }}>
            {one ? `“${cards[0].title}” goes` : "The cards go"} to the bottom of the list you pick,
            with {one ? "its" : "their"} comments and activity.
          </DialogContentText>
          {loadingTargets ? (
            <Box sx={{ display: "flex", justifyContent: "center", py: 2 }}>
              <CircularProgress size={24} aria-label="Loading boards" />
            </Box>
          ) : noBoards ? (
            <Alert severity="info">There are no other boards you can move cards to.</Alert>
          ) : (
            <Stack spacing={2} sx={{ pt: 1 }}>
              <TextField
                select
                label="Board"
                value={boardId}
                onChange={(e) => pickBoard(e.target.value)}
                autoFocus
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
              <TextField
                select
                label="List"
                value={target ? chosenListId : ""}
                onChange={(e) => setListId(e.target.value)}
                disabled={!target}
                slotProps={{
                  input: {
                    endAdornment:
                      boardId && loadingBoard ? (
                        <CircularProgress size={18} sx={{ mr: 3 }} aria-label="Loading lists" />
                      ) : undefined,
                  },
                }}
              >
                {(target?.lists ?? []).map((l) => (
                  <MenuItem key={l.id} value={l.id}>
                    {/* The list's header color, to help tell lists apart. */}
                    <Box
                      aria-hidden
                      component="span"
                      sx={{
                        display: "inline-block",
                        width: 12,
                        height: 12,
                        borderRadius: "3px",
                        border: "1px solid rgba(0, 0, 0, 0.25)",
                        bgcolor: l.color,
                        mr: 1.5,
                        flexShrink: 0,
                      }}
                    />
                    {l.title}
                  </MenuItem>
                ))}
                {target && target.lists.length > 0 && <Divider />}
                <MenuItem value={NEW_LIST}>
                  <AddIcon fontSize="small" sx={{ mr: 1, ml: -0.25, color: "text.secondary" }} />
                  New List
                </MenuItem>
              </TextField>
              {target && makingList && (
                <TextField
                  label="New List Title"
                  value={newListTitle}
                  onChange={(e) => setNewListTitle(e.target.value)}
                  helperText="Added at the end of that board."
                  slotProps={{ htmlInput: { maxLength: 200 } }}
                />
              )}
              {newTags.length > 0 && (
                <Alert severity="info">
                  That board doesn&apos;t have {newTags.length === 1 ? "the tag" : "the tags"}{" "}
                  {joined(newTags.map((n) => `“${n}”`))}, so moving adds{" "}
                  {newTags.length === 1 ? "it" : "them"} there.
                </Alert>
              )}
              {unassigned.length > 0 && (
                <Alert severity="warning">
                  {joined(unassigned)} can&apos;t open that board, so they&apos;ll be unassigned.
                </Alert>
              )}
            </Stack>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button variant="outlined" onClick={onClose} sx={blueOutlinedSx}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="contained"
            disabled={!canMove || moving}
            sx={blueContainedSx}
          >
            Move
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
