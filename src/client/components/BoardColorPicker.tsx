"use client";

import Stack from "@mui/material/Stack";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import { useState } from "react";
import {
  DARK_BOARD_COLORS,
  DARK_TEXT,
  LIGHT_BOARD_COLORS,
  boardColorGroup,
} from "@/lib/board-colors";
import { ColorSwatches } from "./ColorSwatches";

const SETS = { light: LIGHT_BOARD_COLORS, dark: DARK_BOARD_COLORS } as const;

/**
 * A board's background color: a Light / Dark toggle, then that set's ten swatches. It opens on
 * the set the current color is in.
 */
export function BoardColorPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (color: string) => void;
}) {
  const [group, setGroup] = useState<"light" | "dark">(() => boardColorGroup(value));
  return (
    <Stack spacing={1.5}>
      <ToggleButtonGroup
        exclusive
        size="small"
        value={group}
        onChange={(_e, next: "light" | "dark" | null) => next && setGroup(next)}
        aria-label="Color set"
        sx={{ alignSelf: "flex-start" }}
      >
        <ToggleButton value="light" sx={{ px: 2, textTransform: "none" }}>
          Light
        </ToggleButton>
        <ToggleButton value="dark" sx={{ px: 2, textTransform: "none" }}>
          Dark
        </ToggleButton>
      </ToggleButtonGroup>
      <ColorSwatches
        colors={SETS[group]}
        columns={5}
        value={value}
        onChange={onChange}
        checkColor={group === "light" ? DARK_TEXT : "#fff"}
      />
    </Stack>
  );
}
