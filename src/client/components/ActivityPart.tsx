"use client";

import Box from "@mui/material/Box";
import type { TextPart } from "../activity-text";
import { PriorityIcon } from "./PriorityIcon";
import { TagChip } from "./TagChip";

/** One piece of an activity sentence: plain, bold, a tag chip, or a priority with its icon. */
export function ActivityPart({ part }: { part: TextPart }) {
  if (part.tag) {
    return (
      <Box component="span" sx={{ display: "inline-block", verticalAlign: "middle", my: 0.25 }}>
        <TagChip tag={part.tag} />
      </Box>
    );
  }
  if (part.priority) {
    return (
      <Box
        component="span"
        sx={{
          display: "inline-flex",
          alignItems: "center",
          verticalAlign: "bottom",
          fontWeight: 600,
        }}
      >
        <PriorityIcon priority={part.priority} decorative />
        {part.text}
      </Box>
    );
  }
  if (part.strong) {
    return (
      <Box component="span" sx={{ fontWeight: 600 }}>
        {part.text}
      </Box>
    );
  }
  return <span>{part.text}</span>;
}
