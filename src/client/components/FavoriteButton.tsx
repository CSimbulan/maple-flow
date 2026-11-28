"use client";

import StarIcon from "@mui/icons-material/Star";
import StarBorderIcon from "@mui/icons-material/StarBorder";
import IconButton, { type IconButtonProps } from "@mui/material/IconButton";
import Tooltip from "@mui/material/Tooltip";
import { amber } from "@mui/material/colors";
import type { SxProps, Theme } from "@mui/material/styles";
import type { SyntheticEvent } from "react";
import { favoriteLabel } from "../favorites";

/** The filled star's color, with a thin dark edge so it holds up on white and on red. */
export const STARRED_SX = {
  color: amber[500],
  filter: "drop-shadow(0 0 0.5px rgba(0, 0, 0, 0.6))",
} as const;

/**
 * The yellow star for favoriting a board or workspace: an outline when not starred (in the
 * surrounding text color), filled amber when starred. Its label is also its tooltip. Clicks and
 * key presses stop here, so it can sit on top of a tile or inside a header without opening it.
 */
export function FavoriteButton({
  favorite,
  onToggle,
  name,
  size = "small",
  sx,
  className,
}: {
  favorite: boolean;
  onToggle: () => void;
  /** What's being starred, for screen readers ("Add Launch to Favorites"). */
  name: string;
  size?: IconButtonProps["size"];
  sx?: SxProps<Theme>;
  className?: string;
}) {
  const label = favoriteLabel(favorite);
  const stop = (e: SyntheticEvent) => e.stopPropagation();
  return (
    <Tooltip title={label}>
      <IconButton
        size={size}
        color="inherit"
        aria-pressed={favorite}
        aria-label={`${label}: ${name}`}
        onClick={(e) => {
          e.preventDefault(); // inside a link tile, don't follow it
          e.stopPropagation();
          onToggle();
        }}
        onKeyDown={stop}
        onPointerDown={stop}
        className={className}
        sx={sx}
      >
        {favorite ? (
          <StarIcon fontSize="inherit" sx={STARRED_SX} />
        ) : (
          <StarBorderIcon fontSize="inherit" />
        )}
      </IconButton>
    </Tooltip>
  );
}
