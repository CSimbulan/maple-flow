"use client";

import CheckIcon from "@mui/icons-material/Check";
import Box from "@mui/material/Box";
import Skeleton from "@mui/material/Skeleton";
import Typography from "@mui/material/Typography";
import { DARK_TEXT, boardTextColor } from "@/lib/board-colors";
import type { BoardSetup } from "@/lib/board-templates";
import { TagChip } from "./TagChip";

/** Lists drawn in the preview; any more are counted in a "+N" at the end. */
const SHOWN_LISTS = 6;

/** What screen readers hear instead of the picture (the tags under it are read as they are). */
function describe(setup: BoardSetup): string {
  const lists = setup.lists.map((l) => (l.done ? `${l.title} (done)` : l.title)).join(", ");
  return `Lists: ${lists || "none"}`;
}

/**
 * A small picture of the board a template (or a board being copied) makes: its background with
 * its lists, the Done list ticked, and its tags under it. `background` overrides the setup's
 * (the one picked in the dialog). With no setup yet it shows a placeholder.
 */
export function TemplatePreview({
  setup,
  background,
}: {
  setup: BoardSetup | null;
  background: string;
}) {
  const shown = setup?.lists.slice(0, SHOWN_LISTS) ?? [];
  const more = (setup?.lists.length ?? 0) - shown.length;
  return (
    <Box>
      <Box
        role="img"
        aria-label={setup ? describe(setup) : "Board preview"}
        sx={{
          height: 96,
          borderRadius: 2,
          bgcolor: background,
          p: 1,
          display: "flex",
          gap: 0.75,
          overflow: "hidden",
        }}
      >
        {!setup && (
          <Skeleton variant="rounded" sx={{ flex: 1, bgcolor: "rgba(255,255,255,0.35)" }} />
        )}
        {shown.map((l, i) => (
          <Box
            key={i}
            sx={{
              flex: "1 1 0",
              minWidth: 0,
              maxWidth: 110,
              borderRadius: 1,
              bgcolor: "#f1f2f4",
              overflow: "hidden",
              boxShadow: 1,
            }}
          >
            <Box
              sx={{
                bgcolor: l.color,
                color: DARK_TEXT,
                px: 0.75,
                py: 0.25,
                display: "flex",
                alignItems: "center",
                gap: 0.25,
              }}
            >
              <Typography
                component="span"
                noWrap
                sx={{ fontSize: 11, fontWeight: 600, minWidth: 0, flex: 1 }}
              >
                {l.title}
              </Typography>
              {l.done && <CheckIcon sx={{ fontSize: 12, flexShrink: 0 }} />}
            </Box>
            <Box sx={{ p: 0.5, display: "grid", gap: 0.5 }}>
              {[0, 1].map((c) => (
                <Box key={c} sx={{ height: 10, borderRadius: 0.5, bgcolor: "#fff" }} />
              ))}
            </Box>
          </Box>
        ))}
        {more > 0 && (
          <Typography
            sx={{
              alignSelf: "center",
              flexShrink: 0,
              fontSize: 13,
              fontWeight: 600,
              color: boardTextColor(background),
            }}
          >
            +{more}
          </Typography>
        )}
      </Box>
      {setup && (
        <Box sx={{ mt: 1, display: "flex", flexWrap: "wrap", gap: 0.5, minHeight: 24 }}>
          {setup.tags.length > 0 ? (
            setup.tags.map((t) => <TagChip key={t.name} tag={t} />)
          ) : (
            <Typography variant="body2" color="text.secondary">
              No tags
            </Typography>
          )}
        </Box>
      )}
    </Box>
  );
}
