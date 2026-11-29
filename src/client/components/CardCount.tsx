"use client";

import Box from "@mui/material/Box";
import ButtonBase from "@mui/material/ButtonBase";
import Popover from "@mui/material/Popover";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { useState } from "react";
import { PRIORITY_LABELS, countByPriority, type Priority } from "@/lib/priority";
import { PriorityIcon } from "./PriorityIcon";

const cards = (n: number) => `${n} ${n === 1 ? "card" : "cards"}`;

/**
 * A list's card count, for its header. Clicking it opens a small box with the count for each
 * priority, most urgent first, then cards with none.
 */
export function CardCount({
  listTitle,
  cards: listCards,
}: {
  listTitle: string;
  cards: readonly { priority?: Priority | null }[];
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const rows = countByPriority(listCards);
  return (
    <>
      <ButtonBase
        onClick={(e) => setAnchor(e.currentTarget)}
        aria-haspopup="dialog"
        aria-expanded={!!anchor}
        aria-label={`${cards(listCards.length)} in ${listTitle}, by priority`}
        sx={{
          flexShrink: 0,
          minWidth: 24,
          height: 22,
          px: 0.75,
          mr: 0.25,
          borderRadius: 11,
          // The theme's default text (a plain button doesn't inherit it).
          typography: "body2",
          color: "text.primary",
          bgcolor: "rgba(0,0,0,0.08)",
          "&:hover, &.Mui-focusVisible": { bgcolor: "rgba(0,0,0,0.16)" },
        }}
      >
        {listCards.length}
      </ButtonBase>
      <Popover
        open={!!anchor}
        anchorEl={anchor}
        onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
        slotProps={{
          paper: {
            role: "dialog",
            "aria-label": `Cards in ${listTitle} by priority`,
            sx: { mt: 0.5, p: 1.5, minWidth: 180 },
          },
        }}
      >
        <Typography variant="subtitle2" component="h2" sx={{ mb: 1 }}>
          Cards by Priority
        </Typography>
        <Stack component="ul" spacing={0.5} sx={{ listStyle: "none", m: 0, p: 0 }}>
          {rows.map(({ priority, count }) => (
            <Stack
              key={priority ?? "none"}
              component="li"
              direction="row"
              spacing={1}
              sx={{ alignItems: "center", color: count === 0 ? "text.secondary" : "text.primary" }}
            >
              {priority ? (
                <PriorityIcon priority={priority} decorative />
              ) : (
                <Box sx={{ width: 20, flexShrink: 0 }} />
              )}
              <Typography variant="body2" sx={{ flexGrow: 1, color: "inherit" }}>
                {priority ? PRIORITY_LABELS[priority] : "None"}
              </Typography>
              <Typography variant="body2" sx={{ fontWeight: 600, color: "inherit" }}>
                {count}
              </Typography>
            </Stack>
          ))}
        </Stack>
        <Typography
          variant="caption"
          color="text.secondary"
          component="p"
          sx={{ mt: 1, pt: 1, borderTop: 1, borderColor: "divider" }}
        >
          {cards(listCards.length)} in total
        </Typography>
      </Popover>
    </>
  );
}
