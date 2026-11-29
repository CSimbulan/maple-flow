"use client";

import ScheduleIcon from "@mui/icons-material/Schedule";
import SearchIcon from "@mui/icons-material/Search";
import AvatarGroup from "@mui/material/AvatarGroup";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import InputAdornment from "@mui/material/InputAdornment";
import List from "@mui/material/List";
import ListItem from "@mui/material/ListItem";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useMemo, useState } from "react";
import { matchesSearch, searchCards } from "@/lib/card-search";
import type { Board, BoardCard, BoardList } from "../board-moves";
import { blueOutlinedSx } from "../buttons";
import { blue } from "@mui/material/colors";
import { useIsPhone } from "../useIsPhone";
import { formatDue } from "./CardItem";
import { PriorityIcon } from "./PriorityIcon";
import { TagChip } from "./TagChip";
import { UserAvatar } from "./UserAvatar";

const MAX_TAGS = 3;
// The row actions in the dialogs' blue (the theme's primary is red).
const rowButtonSx = { color: blue[700] } as const;

/** The list a card is in: a dot in the list's color and its name. */
function ListLabel({ list }: { list: BoardList }) {
  return (
    <Box
      component="span"
      sx={{
        display: "inline-flex",
        alignItems: "center",
        gap: 0.5,
        px: 0.75,
        py: 0.125,
        borderRadius: 1,
        bgcolor: "action.hover",
        fontSize: 12,
        whiteSpace: "nowrap",
        maxWidth: 160,
      }}
    >
      <Box
        component="span"
        sx={{ width: 8, height: 8, borderRadius: "50%", bgcolor: list.color, flexShrink: 0 }}
      />
      <Box component="span" sx={{ overflow: "hidden", textOverflow: "ellipsis" }}>
        {list.title}
      </Box>
    </Box>
  );
}

function ResultRow({
  card,
  list,
  query,
  onOpen,
  onShow,
}: {
  card: BoardCard;
  list: BoardList;
  query: string;
  onOpen: () => void;
  onShow: () => void;
}) {
  // When only the description matches, show it, so it's clear why the card is listed.
  const descriptionMatch = !!card.description && !matchesSearch({ title: card.title }, query);
  const hasDetails = !!card.dueDate || card.tags.length > 0 || card.assignees.length > 0;
  return (
    <ListItem
      divider
      aria-label={`Card ${card.title} in ${list.title}`}
      sx={{ display: "block", px: 0, py: 1.25 }}
    >
      <Stack direction="row" spacing={1} sx={{ alignItems: "center", minWidth: 0 }}>
        {card.priority && <PriorityIcon priority={card.priority} />}
        <Typography sx={{ fontWeight: 600, minWidth: 0, overflowWrap: "anywhere" }}>
          {card.title}
        </Typography>
        <Box sx={{ ml: "auto !important", flexShrink: 0 }}>
          <ListLabel list={list} />
        </Box>
      </Stack>
      {descriptionMatch && (
        <Typography
          variant="body2"
          color="text.secondary"
          noWrap
          sx={{ fontStyle: "italic", mt: 0.25 }}
        >
          {card.description}
        </Typography>
      )}
      {hasDetails && (
        <Stack direction="row" sx={{ alignItems: "center", flexWrap: "wrap", gap: 1, mt: 0.75 }}>
          {card.dueDate && (
            <Stack
              direction="row"
              spacing={0.5}
              sx={{ alignItems: "center", color: "text.secondary" }}
            >
              <ScheduleIcon sx={{ fontSize: 16 }} />
              <Typography variant="caption">Due {formatDue(card.dueDate)}</Typography>
            </Stack>
          )}
          {card.tags.slice(0, MAX_TAGS).map((tag) => (
            <TagChip key={tag.id} tag={tag} />
          ))}
          {card.tags.length > MAX_TAGS && (
            <Typography variant="caption" color="text.secondary">
              +{card.tags.length - MAX_TAGS}
            </Typography>
          )}
          {card.assignees.length > 0 && (
            <AvatarGroup
              max={4}
              sx={{ "& .MuiAvatar-root": { width: 22, height: 22, fontSize: 10, fontWeight: 700 } }}
            >
              {card.assignees.map((u) => (
                <UserAvatar key={u.id} user={u} size={22} />
              ))}
            </AvatarGroup>
          )}
        </Stack>
      )}
      <Stack direction="row" spacing={1} sx={{ mt: 0.75, justifyContent: "flex-end" }}>
        <Button size="small" onClick={onOpen} sx={rowButtonSx} aria-label={`Open ${card.title}`}>
          Open
        </Button>
        <Button
          size="small"
          onClick={onShow}
          sx={rowButtonSx}
          aria-label={`Show ${card.title} on Board`}
        >
          Show on Board
        </Button>
      </Stack>
    </ListItem>
  );
}

/**
 * Board card search: a field (prefilled from the board header) and the cards whose title or
 * description match, with their list and basic info. Each can be opened (the card dialog opens
 * on top; closing it comes back here) or shown on the board (this closes and the board scrolls
 * to the card and highlights it). Reads the live board, so edits show up right away.
 */
export function CardSearchDialog({
  board,
  initialQuery,
  onOpenCard,
  onShowCard,
  onClose,
}: {
  board: Board;
  initialQuery: string;
  onOpenCard: (cardId: string) => void;
  onShowCard: (cardId: string) => void;
  onClose: () => void;
}) {
  const isPhone = useIsPhone();
  const [query, setQuery] = useState(initialQuery);
  const results = useMemo(() => searchCards(board.lists, query), [board.lists, query]);
  const searched = query.trim().length > 0;

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" fullScreen={isPhone}>
      <DialogTitle sx={{ pb: 1 }}>Search Cards</DialogTitle>
      <DialogContent>
        <TextField
          autoFocus
          fullWidth
          size="small"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search card titles and descriptions"
          // Select what's there, so typing replaces it.
          onFocus={(e) => e.target.select()}
          slotProps={{
            htmlInput: { "aria-label": "Search Cards" },
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon fontSize="small" />
                </InputAdornment>
              ),
            },
          }}
          sx={{ mt: 0.5 }}
        />
        <Typography variant="body2" color="text.secondary" role="status" sx={{ mt: 1.5 }}>
          {!searched
            ? "Type to search this board's cards."
            : results.length === 0
              ? "No cards match."
              : `${results.length} card${results.length === 1 ? "" : "s"}`}
        </Typography>
        {results.length > 0 && (
          <List disablePadding aria-label="Matching cards">
            {results.map(({ card, list }) => (
              <ResultRow
                key={card.id}
                card={card}
                list={list}
                query={query}
                onOpen={() => onOpenCard(card.id)}
                onShow={() => onShowCard(card.id)}
              />
            ))}
          </List>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button variant="outlined" onClick={onClose} sx={blueOutlinedSx}>
          Exit
        </Button>
      </DialogActions>
    </Dialog>
  );
}
