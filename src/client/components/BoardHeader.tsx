"use client";

import { useMutation } from "@apollo/client/react";
import ArchiveOutlinedIcon from "@mui/icons-material/ArchiveOutlined";
import LocalOfferOutlinedIcon from "@mui/icons-material/LocalOfferOutlined";
import NumbersIcon from "@mui/icons-material/Numbers";
import MoreHorizIcon from "@mui/icons-material/MoreHoriz";
import StarIcon from "@mui/icons-material/Star";
import StarBorderIcon from "@mui/icons-material/StarBorder";
import PersonAddIcon from "@mui/icons-material/PersonAdd";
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
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Board } from "../board-moves";
import { useShowCardCounts } from "../card-counts";
import { formatDate } from "@/lib/format-date";
import { BOARD_BACKGROUNDS } from "../colors";
import { errorMessage, useNotify } from "../notify";
import { DeleteBoardMutation, UpdateBoardMutation } from "../operations";
import { BAR_AVATAR_SIZE } from "./AppFrame";
import { ArchiveDialog } from "./ArchiveDialog";
import { FavoriteButton, STARRED_SX } from "./FavoriteButton";
import { favoriteLabel, useToggleBoardFavorite } from "../favorites";
import { UserAvatar } from "./UserAvatar";
import { ColorSwatches } from "./ColorSwatches";
import { ConfirmDelete } from "./ConfirmDelete";
import { EditableTitle } from "./EditableTitle";
import { ShareDialog } from "./ShareDialog";
import { TagsDialog } from "./TagsDialog";

const breadcrumbLinkSx = {
  color: "inherit",
  textDecoration: "none",
  "&:hover": { textDecoration: "underline" },
} as const;

export function BoardHeader({ board }: { board: Board }) {
  const notify = useNotify();
  const router = useRouter();
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const toggleFavorite = useToggleBoardFavorite();
  const [shareOpen, setShareOpen] = useState(false);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [tagsOpen, setTagsOpen] = useState(false);
  const [showCardCounts, setShowCardCounts] = useShowCardCounts(board.id);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [updateBoard] = useMutation(UpdateBoardMutation);
  const [deleteBoard, { loading: deleting }] = useMutation(DeleteBoardMutation);
  const projectHref = board.project && `/w/${board.project.workspace.id}/p/${board.project.id}`;

  const update = (vars: { title?: string; background?: string }) =>
    updateBoard({
      variables: { id: board.id, ...vars },
      optimisticResponse: {
        updateBoard: {
          __typename: "Board",
          id: board.id,
          title: vars.title ?? board.title,
          background: vars.background ?? board.background,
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
        bgcolor: "rgba(0,0,0,0.24)",
        color: "#fff",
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
            sx={{ display: "block", px: 0.75, color: "rgba(255,255,255,0.85)" }}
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
              color="#fff"
              noWrap
              onSave={(title) => update({ title })}
            />
          </Box>
          <FavoriteButton
            favorite={board.viewerFavorite}
            name={board.title}
            onToggle={() => toggleFavorite(board)}
            sx={{ color: "#fff", fontSize: 22, flexShrink: 0 }}
          />
        </Box>
      </Box>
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
          color: "#fff",
          bgcolor: "rgba(255,255,255,0.2)",
          "&:hover": { bgcolor: "rgba(255,255,255,0.3)" },
        }}
      >
        Share
      </Button>
      <IconButton
        aria-label="Share board"
        onClick={() => setShareOpen(true)}
        sx={{
          display: { xs: "inline-flex", sm: "none" },
          color: "#fff",
          bgcolor: "rgba(255,255,255,0.2)",
        }}
      >
        <PersonAddIcon fontSize="small" />
      </IconButton>
      <IconButton
        aria-label="Board menu"
        sx={{ color: "#fff" }}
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
            <ColorSwatches
              colors={BOARD_BACKGROUNDS}
              columns={4}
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
}
