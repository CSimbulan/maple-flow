"use client";

// Pieces shared by the dashboard pages (home and a project's page): sections, the "at a glance"
// number tiles, sort menus and card rows.

import CheckIcon from "@mui/icons-material/Check";
import EventOutlinedIcon from "@mui/icons-material/EventOutlined";
import SortIcon from "@mui/icons-material/Sort";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import ButtonBase from "@mui/material/ButtonBase";
import ListItemIcon from "@mui/material/ListItemIcon";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import Paper from "@mui/material/Paper";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { BRAND } from "@/brand";
import type { CardRowFieldsFragment } from "@/gql/graphql";
import type { DueBucket } from "@/lib/due-buckets";
import { formatDate } from "@/lib/format-date";
import { PriorityIcon } from "./PriorityIcon";

export function Section({
  id,
  title,
  action,
  children,
}: {
  id?: string;
  title: string;
  /** A control at the right end of the heading, e.g. a sort menu. */
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Box component="section" id={id} aria-label={title} sx={{ mb: 4, scrollMarginTop: 16 }}>
      <Stack direction="row" sx={{ alignItems: "center", mb: 1.5, gap: 1, flexWrap: "wrap" }}>
        <Typography variant="h6" component="h2" sx={{ flexGrow: 1 }}>
          {title}
        </Typography>
        {action}
      </Stack>
      {children}
    </Box>
  );
}

/** A narrowing of a card list by due date, from the number tiles. */
export type DueFilter = "all" | "overdue" | "today" | "week";

export const DUE_FILTER_LABELS: Record<Exclude<DueFilter, "all">, string> = {
  overdue: "Overdue",
  today: "Due Today",
  week: "Next 7 Days",
};

/** Whether a card in `bucket` shows under `filter` ("Next 7 Days" includes today). */
export function matchesDueFilter(bucket: DueBucket, filter: DueFilter): boolean {
  if (filter === "all") return true;
  if (filter === "week") return bucket === "today" || bucket === "week";
  return bucket === filter;
}

/** How many of `buckets` are overdue, due today, and due within the next 7 days. */
export function dueCounts(buckets: DueBucket[]) {
  const counts = { overdue: 0, today: 0, week: 0 };
  for (const bucket of buckets) {
    if (bucket === "overdue") counts.overdue++;
    if (bucket === "today") counts.today++;
    if (bucket === "today" || bucket === "week") counts.week++;
  }
  return counts;
}

/**
 * Scroll the page area (AppFrame's <main>) to the section with `id`. Not scrollIntoView: that
 * would also shift the whole frame and push the top bar off screen.
 */
export function scrollToSection(id: string) {
  const section = document.getElementById(id);
  const main = section?.closest("main");
  if (section && main) {
    const top = section.getBoundingClientRect().top - main.getBoundingClientRect().top;
    main.scrollBy({ top: top - 16, behavior: "smooth" });
  }
}

const tileBoxSx = {
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  justifyContent: "space-between",
  gap: 0.5,
  p: 1.5,
  minHeight: 84,
  borderRadius: 2,
  border: 1,
  textAlign: "left",
} as const;

/**
 * One number in the "at a glance" band. With `onClick` it's a toggle that narrows a card list
 * (`selected` while it does); without, it only shows the number. `alert` shows it in red.
 */
export function NumberTile({
  label,
  value,
  alert = false,
  selected = false,
  onClick,
}: {
  label: string;
  value: number;
  alert?: boolean;
  selected?: boolean;
  onClick?: () => void;
}) {
  const content = (
    <>
      <Typography
        sx={{
          fontSize: 28,
          fontWeight: 700,
          lineHeight: 1,
          color: alert ? "error.main" : "text.primary",
        }}
      >
        {value}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        {label}
      </Typography>
    </>
  );
  if (!onClick)
    return (
      <Box sx={{ ...tileBoxSx, borderColor: "divider", bgcolor: "background.paper" }}>
        {content}
      </Box>
    );
  return (
    <ButtonBase
      onClick={onClick}
      aria-pressed={selected}
      aria-label={`${label}: ${value}`}
      sx={{
        ...tileBoxSx,
        borderColor: selected ? "primary.main" : "divider",
        outline: selected ? "1px solid" : "none",
        outlineColor: "primary.main",
        bgcolor: selected ? BRAND.warmWhite : "background.paper",
        "&:hover": { borderColor: "primary.main", bgcolor: BRAND.warmWhite },
      }}
    >
      {content}
    </ButtonBase>
  );
}

/** A value remembered in this browser under `key`, or `parse(null)`'s default. */
export function readStored<T>(key: string, parse: (value: string | null) => T): T {
  try {
    return parse(localStorage.getItem(key));
  } catch {
    // On the server, or storage is blocked.
    return parse(null);
  }
}

/** Remember `value` under `key` in this browser, if storage allows. */
export function writeStored(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Can't save (private window, full storage): it still applies until the page reloads.
  }
}

/** A button showing the current order, with a menu of the orders; the current one is checked. */
export function SortMenu<T extends string>({
  value,
  options,
  labels,
  what,
  onChange,
}: {
  value: T;
  options: readonly T[];
  labels: Record<T, string>;
  /** What's being sorted, for screen readers ("assigned cards"). */
  what: string;
  onChange: (sort: T) => void;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  return (
    <>
      <Button
        size="small"
        color="inherit"
        startIcon={<SortIcon />}
        onClick={(e) => setAnchor(e.currentTarget)}
        aria-haspopup="menu"
        aria-label={`Sort ${what}: ${labels[value]}`}
      >
        {labels[value]}
      </Button>
      <Menu
        anchorEl={anchor}
        open={!!anchor}
        onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
      >
        {options.map((sort) => (
          <MenuItem
            key={sort}
            selected={sort === value}
            onClick={() => {
              setAnchor(null);
              onChange(sort);
            }}
          >
            <ListItemIcon>{sort === value && <CheckIcon fontSize="small" />}</ListItemIcon>
            {labels[sort]}
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <Typography color="text.secondary">{children}</Typography>;
}

/** Start of today in the viewer's time zone, to tell overdue cards apart. */
function startOfToday() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

/** One card: its title and priority, due date, and where it is. Opens on its board. */
export function CardRow({ card }: { card: CardRowFieldsFragment }) {
  // Due dates are calendar days stored as midnight UTC; compare the day, not the moment.
  const due = card.dueDate ? new Date(card.dueDate.slice(0, 10) + "T00:00:00") : null;
  const overdue = due !== null && due < startOfToday();
  return (
    <Paper
      variant="outlined"
      component={Link}
      href={`/b/${card.board.id}?card=${card.id}`}
      sx={{
        display: "flex",
        alignItems: "center",
        gap: 1.5,
        px: 1.5,
        py: 1,
        color: "inherit",
        textDecoration: "none",
        // The board's color as a stripe on the left, to tell boards apart at a glance.
        borderLeft: 4,
        borderLeftColor: card.board.background,
        "&:hover": { borderColor: "primary.main", borderLeftColor: card.board.background },
      }}
    >
      <Box sx={{ minWidth: 0, flexGrow: 1 }}>
        <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
          {card.title}
        </Typography>
        <Typography variant="caption" color="text.secondary" noWrap component="p">
          {card.board.title} › {card.list.title}
        </Typography>
      </Box>
      {due && (
        <Stack
          direction="row"
          spacing={0.5}
          sx={{
            alignItems: "center",
            flexShrink: 0,
            color: overdue ? "error.main" : "text.secondary",
          }}
        >
          <EventOutlinedIcon sx={{ fontSize: 16 }} aria-hidden />
          <Typography variant="caption" sx={{ color: "inherit", fontWeight: overdue ? 600 : 400 }}>
            {overdue ? "Overdue · " : ""}
            {formatDate(due)}
          </Typography>
        </Stack>
      )}
      {card.priority && <PriorityIcon priority={card.priority} />}
    </Paper>
  );
}
