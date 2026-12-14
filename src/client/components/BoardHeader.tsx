"use client";

import { useMutation } from "@apollo/client/react";
import ArchiveOutlinedIcon from "@mui/icons-material/ArchiveOutlined";
import ArrowDropDownIcon from "@mui/icons-material/ArrowDropDown";
import DashboardCustomizeOutlinedIcon from "@mui/icons-material/DashboardCustomizeOutlined";
import DateRangeIcon from "@mui/icons-material/DateRange";
import EventRepeatIcon from "@mui/icons-material/EventRepeat";
import LocalOfferOutlinedIcon from "@mui/icons-material/LocalOfferOutlined";
import NumbersIcon from "@mui/icons-material/Numbers";
import MoreHorizIcon from "@mui/icons-material/MoreHoriz";
import StarIcon from "@mui/icons-material/Star";
import StarBorderIcon from "@mui/icons-material/StarBorder";
import PersonAddIcon from "@mui/icons-material/PersonAdd";
import SearchIcon from "@mui/icons-material/Search";
import VisibilityOutlinedIcon from "@mui/icons-material/VisibilityOutlined";
import InputBase from "@mui/material/InputBase";
import Alert from "@mui/material/Alert";
import AvatarGroup from "@mui/material/AvatarGroup";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Divider from "@mui/material/Divider";
import IconButton from "@mui/material/IconButton";
import ListItemIcon from "@mui/material/ListItemIcon";
import ListItemText from "@mui/material/ListItemText";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import Stack from "@mui/material/Stack";
import Switch from "@mui/material/Switch";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { green } from "@mui/material/colors";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { memo, useState } from "react";
import type { Board } from "../board-moves";
import { useShowCardCounts } from "../card-counts";
import { formatDate } from "@/lib/format-date";
import { weekRangeLabel, weekdayLabel } from "@/lib/weekly";
import { DARK_TEXT, isLightColor } from "@/lib/board-colors";
import { errorMessage, useNotify } from "../notify";
import {
  DeleteBoardMutation,
  RestoreBoardMutation,
  SaveBoardTemplateMutation,
  UpdateBoardMutation,
} from "../operations";
import { NameDialog } from "./NameDialog";
import { BAR_AVATAR_SIZE } from "./AppFrame";
import { ArchiveDialog } from "./ArchiveDialog";
import { FavoriteButton, STARRED_SX } from "./FavoriteButton";
import { favoriteLabel, useToggleBoardFavorite } from "../favorites";
import { UserAvatar } from "./UserAvatar";
import { BoardColorPicker } from "./BoardColorPicker";
import { ConfirmDelete } from "./ConfirmDelete";
import { EditableTitle } from "./EditableTitle";
import { ShareDialog } from "./ShareDialog";
import { TagsDialog } from "./TagsDialog";
import { WeeklyRefreshDialog } from "./WeeklyRefreshDialog";

const breadcrumbLinkSx = {
  color: "inherit",
  textDecoration: "none",
  "&:hover": { textDecoration: "underline" },
} as const;

/** Avatars of the people on the board right now get a ring in this green. */
const VIEWER_RING = green[500];

/**
 * Memoized: dragging re-renders the board many times, and this only changes with `board`.
 * `onSearch` opens the board's card search with what was typed (BoardView keeps it stable).
 * `viewers` are the other people on the board right now (only while Show Viewers is on).
 */
export const BoardHeader = memo(function BoardHeader({
  board,
  viewers,
  onSearch,
}: {
  board: Board;
  viewers: Board["members"];
  onSearch: (query: string) => void;
}) {
  const notify = useNotify();
  const router = useRouter();
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const toggleFavorite = useToggleBoardFavorite();
  const [shareOpen, setShareOpen] = useState(false);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [tagsOpen, setTagsOpen] = useState(false);
  const [weeklyOpen, setWeeklyOpen] = useState(false);
  const [makeTemplateOpen, setMakeTemplateOpen] = useState(false);
  const [saveTemplate] = useMutation(SaveBoardTemplateMutation);
  const [weeksAnchor, setWeeksAnchor] = useState<HTMLElement | null>(null);
  const [showCardCounts, setShowCardCounts] = useShowCardCounts(board.id);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [query, setQuery] = useState("");
  const [updateBoard] = useMutation(UpdateBoardMutation);
  const [deleteBoard, { loading: deleting }] = useMutation(DeleteBoardMutation);
  const projectHref = board.project && `/w/${board.project.workspace.id}/p/${board.project.id}`;
  // Text and buttons on the board's color: dark on light colors, white on dark ones.
  const light = isLightColor(board.background);
  const fg = light ? DARK_TEXT : "#fff";
  const chip = light ? "rgba(0,0,0,0.08)" : "rgba(255,255,255,0.2)";
  const chipHover = light ? "rgba(0,0,0,0.14)" : "rgba(255,255,255,0.3)";

  const update = (vars: { title?: string; background?: string; showViewers?: boolean }) =>
    updateBoard({
      variables: { id: board.id, ...vars },
      optimisticResponse: {
        updateBoard: {
          __typename: "Board",
          id: board.id,
          title: vars.title ?? board.title,
          background: vars.background ?? board.background,
          showViewers: vars.showViewers ?? board.showViewers,
        },
      },
    }).catch((err) => notify(errorMessage(err)));

  async function remove() {
    try {
      await deleteBoard({
        variables: { id: board.id },
        // The project page re-fetches its boards when it opens, so evicting is enough here.
        update(cache) {
          cache.evict({ id: cache.identify({ __typename: "Board", id: board.id }) });
          cache.gc();
        },
      });
      notify(`Deleted “${board.title}”`, "success");
      router.push(projectHref ?? "/home");
    } catch (err) {
      notify(errorMessage(err));
    }
  }

  return (
    <Stack
      direction="row"
      spacing={1}
      sx={{
        alignItems: "center",
        px: { xs: 1, sm: 2 },
        py: 1,
        // A light board gets a light bar and dark text; a dark one a dark bar and white text.
        bgcolor: light ? "rgba(255,255,255,0.45)" : "rgba(0,0,0,0.24)",
        color: fg,
      }}
    >
      {/* Takes the free space and truncates long titles instead of wrapping. */}
      <Box sx={{ minWidth: 0, flexGrow: 1 }}>
        {board.project && projectHref && (
          // Workspace > Project; each part links to its page.
          <Typography
            component="nav"
            aria-label="Board location"
            variant="caption"
            noWrap
            sx={{
              display: "block",
              px: 0.75,
              color: light ? "rgba(0,0,0,0.7)" : "rgba(255,255,255,0.85)",
            }}
          >
            <Box component={Link} href={`/w/${board.project.workspace.id}`} sx={breadcrumbLinkSx}>
              {board.project.workspace.name}
            </Box>
            <Box component="span" aria-hidden sx={{ mx: 0.75 }}>
              &gt;
            </Box>
            <Box component={Link} href={projectHref} sx={breadcrumbLinkSx}>
              {board.project.name}
            </Box>
          </Typography>
        )}
        <Box sx={{ display: "flex", alignItems: "center", gap: 0.5, maxWidth: 520 }}>
          <Box sx={{ minWidth: 0 }}>
            <EditableTitle
              value={board.title}
              ariaLabel="Board title"
              variant="h6"
              color={fg}
              noWrap
              onSave={(title) => update({ title })}
            />
          </Box>
          <FavoriteButton
            favorite={board.viewerFavorite}
            name={board.title}
            onToggle={() => toggleFavorite(board)}
            sx={{ color: fg, fontSize: 22, flexShrink: 0 }}
          />
          {/* A weekly board's dates; opens the list of its weeks. */}
          {board.weekOf && (
            <Button
              size="small"
              startIcon={<DateRangeIcon />}
              endIcon={<ArrowDropDownIcon />}
              aria-label={`Week of ${weekRangeLabel(board.weekOf)}, other weeks`}
              onClick={(e) => setWeeksAnchor(e.currentTarget)}
              sx={{
                flexShrink: 0,
                whiteSpace: "nowrap",
                color: fg,
                bgcolor: chip,
                "&:hover": { bgcolor: chipHover },
                minWidth: 0,
                px: { xs: 0.75, sm: 1 },
                // Phones keep just the dates, leaving the title more room.
                "& .MuiButton-startIcon, & .MuiButton-endIcon": {
                  display: { xs: "none", sm: "inherit" },
                },
              }}
            >
              {weekRangeLabel(board.weekOf)}
            </Button>
          )}
        </Box>
      </Box>
      <Menu anchorEl={weeksAnchor} open={!!weeksAnchor} onClose={() => setWeeksAnchor(null)}>
        {board.seriesWeeks
          .filter((w) => w.weekOf)
          .map((w) => (
            <MenuItem
              key={w.id}
              component={Link}
              href={`/b/${w.id}`}
              selected={w.id === board.id}
              onClick={() => setWeeksAnchor(null)}
            >
              <ListItemText
                primary={weekRangeLabel(w.weekOf!)}
                secondary={!w.isPastWeek ? "This week" : w.archivedAt ? "Archived" : undefined}
              />
            </MenuItem>
          ))}
      </Menu>
      {/* Search Cards: type, then press Enter or the magnifying glass to list the matches.
          Phones get the icon button below. */}
      <Box
        component="form"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          onSearch(query);
        }}
        sx={{
          display: { xs: "none", sm: "flex" },
          alignItems: "center",
          flexShrink: 1,
          minWidth: 120,
          width: 220,
          pl: 1.25,
          pr: 0.25,
          borderRadius: 1,
          bgcolor: chip,
          "&:hover, &:focus-within": { bgcolor: chipHover },
        }}
      >
        <InputBase
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search Cards"
          slotProps={{ input: { "aria-label": "Search Cards" } }}
          sx={{
            flexGrow: 1,
            color: fg,
            fontSize: 14,
            "& input": { py: 0.75 },
            "& input::placeholder": { color: fg, opacity: 0.75 },
          }}
        />
        {/* Submits the form, the same as pressing Enter in the field. */}
        <IconButton
          type="submit"
          size="small"
          aria-label="Search"
          sx={{ color: fg, p: 0.5, flexShrink: 0 }}
        >
          <SearchIcon fontSize="small" />
        </IconButton>
      </Box>
      <IconButton
        aria-label="Search Cards"
        onClick={() => onSearch("")}
        sx={{ display: { xs: "inline-flex", sm: "none" }, color: fg, bgcolor: chip }}
      >
        <SearchIcon fontSize="small" />
      </IconButton>
      {/* Show Viewers: who else is on the board now. Phones skip it, like the members. */}
      {viewers.length > 0 && (
        <Box
          role="group"
          aria-label="Viewing Now"
          sx={{ display: { xs: "none", sm: "flex" }, alignItems: "center", gap: 0.5 }}
        >
          <Tooltip title="Viewing Now">
            <VisibilityOutlinedIcon fontSize="small" aria-hidden />
          </Tooltip>
          <AvatarGroup
            max={3}
            sx={{
              "& .MuiAvatar-root": {
                width: BAR_AVATAR_SIZE,
                height: BAR_AVATAR_SIZE,
                fontSize: 14,
                fontWeight: 700,
                borderColor: VIEWER_RING,
              },
            }}
          >
            {viewers.map((m) => (
              <Tooltip key={m.id} title={m.name ?? m.email}>
                <UserAvatar user={m} size={BAR_AVATAR_SIZE} onBar />
              </Tooltip>
            ))}
          </AvatarGroup>
        </Box>
      )}
      {/* Members are listed in the share dialog; phones skip the avatar row to save space. */}
      <AvatarGroup
        max={5}
        sx={{
          display: { xs: "none", sm: "flex" },
          // Same look as the account avatar in the top bar, "+N" included: white rings keep
          // the overlapping orange circles apart and visible on the board color.
          "& .MuiAvatar-root": {
            width: BAR_AVATAR_SIZE,
            height: BAR_AVATAR_SIZE,
            fontSize: 14,
            fontWeight: 700,
            borderColor: "#fff",
          },
        }}
      >
        {board.members.map((m) => (
          <Tooltip key={m.id} title={m.name ?? m.email}>
            <UserAvatar user={m} size={BAR_AVATAR_SIZE} onBar />
          </Tooltip>
        ))}
      </AvatarGroup>
      <Button
        startIcon={<PersonAddIcon />}
        onClick={() => setShareOpen(true)}
        sx={{
          display: { xs: "none", sm: "inline-flex" },
          flexShrink: 0,
          color: fg,
          bgcolor: chip,
          "&:hover": { bgcolor: chipHover },
        }}
      >
        Share
      </Button>
      <IconButton
        aria-label="Share board"
        onClick={() => setShareOpen(true)}
        sx={{
          display: { xs: "inline-flex", sm: "none" },
          color: fg,
          bgcolor: chip,
        }}
      >
        <PersonAddIcon fontSize="small" />
      </IconButton>
      <IconButton
        aria-label="Board menu"
        sx={{ color: fg }}
        onClick={(e) => setMenuAnchor(e.currentTarget)}
      >
        <MoreHorizIcon />
      </IconButton>

      <Menu anchorEl={menuAnchor} open={!!menuAnchor} onClose={() => setMenuAnchor(null)}>
        <MenuItem
          onClick={() => {
            setMenuAnchor(null);
            toggleFavorite(board);
          }}
        >
          <ListItemIcon>
            {board.viewerFavorite ? (
              <StarIcon fontSize="small" sx={STARRED_SX} />
            ) : (
              <StarBorderIcon fontSize="small" />
            )}
          </ListItemIcon>
          {favoriteLabel(board.viewerFavorite)}
        </MenuItem>
        <MenuItem
          onClick={() => {
            setMenuAnchor(null);
            setArchivedOpen(true);
          }}
        >
          <ListItemIcon>
            <ArchiveOutlinedIcon fontSize="small" />
          </ListItemIcon>
          Archived Items
        </MenuItem>
        <MenuItem
          onClick={() => {
            setMenuAnchor(null);
            setTagsOpen(true);
          }}
        >
          <ListItemIcon>
            <LocalOfferOutlinedIcon fontSize="small" />
          </ListItemIcon>
          Edit Tags
        </MenuItem>
        {/* Only the newest week can change the schedule. */}
        {!board.isPastWeek && !board.archivedAt && (
          <MenuItem
            onClick={() => {
              setMenuAnchor(null);
              setWeeklyOpen(true);
            }}
          >
            <ListItemIcon>
              <EventRepeatIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText
              secondary={board.weekly ? `Every ${weekdayLabel(board.weekly.weekday)}` : "Off"}
            >
              Weekly Refresh
            </ListItemText>
          </MenuItem>
        )}
        {/* Templates belong to the workspace, so its guests can't save one. */}
        {board.viewerInWorkspace && (
          <MenuItem
            onClick={() => {
              setMenuAnchor(null);
              setMakeTemplateOpen(true);
            }}
          >
            <ListItemIcon>
              <DashboardCustomizeOutlinedIcon fontSize="small" />
            </ListItemIcon>
            Make Template
          </MenuItem>
        )}
        {/* Keeps the menu open, so the switch can be flipped back right away. */}
        <MenuItem
          role="menuitemcheckbox"
          aria-checked={showCardCounts}
          onClick={() => setShowCardCounts(!showCardCounts)}
        >
          <ListItemIcon>
            <NumbersIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>Show Card Counts</ListItemText>
          <Switch
            size="small"
            edge="end"
            checked={showCardCounts}
            tabIndex={-1}
            // The menu item handles the click and carries the state for screen readers.
            slotProps={{ input: { "aria-hidden": true } }}
            sx={{ ml: 2, pointerEvents: "none" }}
          />
        </MenuItem>
        {/* A board setting, unlike card counts: it changes the board for everyone on it. */}
        <MenuItem
          role="menuitemcheckbox"
          aria-checked={board.showViewers}
          onClick={() => update({ showViewers: !board.showViewers })}
        >
          <ListItemIcon>
            <VisibilityOutlinedIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText secondary="For everyone on this board">Show Viewers</ListItemText>
          <Switch
            size="small"
            edge="end"
            checked={board.showViewers}
            tabIndex={-1}
            slotProps={{ input: { "aria-hidden": true } }}
            sx={{ ml: 2, pointerEvents: "none" }}
          />
        </MenuItem>
        <Divider />
        {/* 16px all round: the divider above adds 8px to pt, the one below adds none. */}
        <Box sx={{ px: 2, pt: 1, pb: 2 }}>
          {/* A block with a tight line height, so the space above the label matches the menu's
              side padding instead of growing with the body line height. */}
          <Typography
            variant="caption"
            color="text.secondary"
            component="div"
            sx={{ lineHeight: 1 }}
          >
            Background
          </Typography>
          <Box sx={{ mt: 1 }}>
            <BoardColorPicker
              value={board.background}
              onChange={(background) => update({ background })}
            />
          </Box>
        </Box>
        {board.viewerCanManage && <Divider />}
        {board.viewerCanManage && (
          <MenuItem
            sx={{ color: "error.main" }}
            onClick={() => {
              setMenuAnchor(null);
              setConfirmDelete(true);
            }}
          >
            Delete Board
          </MenuItem>
        )}
        <Divider />
        {/* Not a menu item: a note about the board, last so it stays out of the way. */}
        <Typography
          component="li"
          variant="caption"
          color="text.secondary"
          sx={{ display: "block", px: 2, pt: 0.5, pb: 0.5, maxWidth: 220 }}
        >
          Created {formatDate(board.createdAt)} by {board.owner.name ?? board.owner.email}
        </Typography>
      </Menu>

      {shareOpen && <ShareDialog board={board} onClose={() => setShareOpen(false)} />}
      {archivedOpen && <ArchiveDialog board={board} onClose={() => setArchivedOpen(false)} />}
      {tagsOpen && <TagsDialog board={board} onClose={() => setTagsOpen(false)} />}
      {weeklyOpen && <WeeklyRefreshDialog board={board} onClose={() => setWeeklyOpen(false)} />}
      {makeTemplateOpen && (
        <NameDialog
          title="Make Template"
          label="Template Name"
          help={
            `Saves this board's lists and tags (not its cards) so everyone in ` +
            `${board.project?.workspace.name ?? "the workspace"} can start new boards from it.`
          }
          initialValue={board.title}
          submitLabel="Save"
          onClose={() => setMakeTemplateOpen(false)}
          onSubmit={async (name) => {
            try {
              await saveTemplate({ variables: { boardId: board.id, name } });
              notify(`Saved template “${name}”`, "success");
              return true;
            } catch (err) {
              notify(errorMessage(err));
              return false;
            }
          }}
        />
      )}

      <ConfirmDelete
        open={confirmDelete}
        title={`Delete “${board.title}”?`}
        busy={deleting}
        onConfirm={remove}
        onClose={() => setConfirmDelete(false)}
      >
        This permanently deletes the board with all its lists and cards, for every member. It
        can&apos;t be undone.
      </ConfirmDelete>
    </Stack>
  );
});

const bannerSx = {
  mx: { xs: 1, sm: 2 },
  mt: 1,
  py: 0,
  alignItems: "center",
  "& .MuiAlert-action .MuiButton-root": { whiteSpace: "nowrap" },
} as const;

/**
 * A line under the header for weekly boards: an archived board (with Restore Board), a past week
 * (with a link to this week), or this week with no Done list.
 */
export const WeekBanner = memo(function WeekBanner({ board }: { board: Board }) {
  const notify = useNotify();
  const [restoreBoard, { loading }] = useMutation(RestoreBoardMutation);

  if (board.archivedAt) {
    return (
      <Alert
        severity="info"
        sx={bannerSx}
        action={
          <Button
            color="inherit"
            size="small"
            disabled={loading}
            onClick={() =>
              restoreBoard({ variables: { boardId: board.id } })
                .then(() => notify(`Restored “${board.title}”`, "success"))
                .catch((err) => notify(errorMessage(err)))
            }
          >
            Restore Board
          </Button>
        }
      >
        This board was archived on {formatDate(board.archivedAt)}. Restore it to show it in Past
        Weeks again.
      </Alert>
    );
  }
  if (board.isPastWeek) {
    return (
      <Alert
        severity="info"
        sx={bannerSx}
        action={
          board.currentWeek && (
            <Button
              color="inherit"
              size="small"
              component={Link}
              href={`/b/${board.currentWeek.id}`}
            >
              Open This Week
            </Button>
          )
        }
      >
        This is a past week. You can still edit it
        {board.autoArchiveAt ? `; it's archived on ${formatDate(board.autoArchiveAt)}.` : "."}
      </Alert>
    );
  }
  if (board.weekly && !board.lists.some((l) => l.done)) {
    return (
      <Alert severity="warning" sx={bannerSx}>
        No list is marked Done, so every card will move to next week&apos;s board. Mark one with
        Done List in its list menu.
      </Alert>
    );
  }
  return null;
});
