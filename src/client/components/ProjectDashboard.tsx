"use client";

import { useMutation } from "@apollo/client/react";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import FormControlLabel from "@mui/material/FormControlLabel";
import Paper from "@mui/material/Paper";
import Stack from "@mui/material/Stack";
import Switch from "@mui/material/Switch";
import Typography from "@mui/material/Typography";
import ListItem from "@mui/material/ListItem";
import ListItemButton from "@mui/material/ListItemButton";
import ListItemText from "@mui/material/ListItemText";
import MuiList from "@mui/material/List";
import Link from "next/link";
import { useState } from "react";
import { BRAND } from "@/brand";
import type { ProjectQuery as ProjectData } from "@/gql/graphql";
import {
  ASSIGNED_SORTS,
  ASSIGNED_SORT_LABELS,
  parseAssignedSort,
  sortAssigned,
} from "@/lib/assigned-sort";
import { BOARD_SORTS, BOARD_SORT_LABELS, parseBoardSort, sortBoards } from "@/lib/board-sort";
import { dueBucket } from "@/lib/due-buckets";
import { formatDate } from "@/lib/format-date";
import { weekRangeLabel } from "@/lib/weekly";
import { PRIORITY_LABELS } from "@/lib/priority";
import { activityGroupText, nameWithVia } from "../activity-text";
import { errorMessage, useNotify } from "../notify";
import { RestoreBoardMutation } from "../operations";
import { ActivityChart, visuallyHidden } from "./ActivityChart";
import { ActivityPart } from "./ActivityPart";
import { BoardTiles } from "./BoardTiles";
import {
  CardRow,
  DUE_FILTER_LABELS,
  Empty,
  NumberTile,
  Section,
  SortMenu,
  dueCounts,
  matchesDueFilter,
  readStored,
  scrollToSection,
  writeStored,
  type DueFilter,
} from "./dashboard";
import { PriorityIcon } from "./PriorityIcon";
import { UserAvatar } from "./UserAvatar";

type Project = NonNullable<ProjectData["project"]>;
type FeedItem = Project["recentActivity"][number];
type Person = { name: string | null; email: string };

const BOARD_SORT_KEY = "mf-project-board-sort";
const CARD_SORT_KEY = "mf-project-card-sort";
const DUE_SECTION_ID = "due-soon";

const personName = (p: Person | null) => (p ? (p.name ?? p.email) : "Someone");
const actions = (n: number) => `${n} ${n === 1 ? "action" : "actions"}`;
const cards = (n: number) => `${n} ${n === 1 ? "card" : "cards"}`;

/** Date and time, e.g. "Nov 27, 3:04 PM". */
const formatTime = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

/**
 * A project's dashboard, below its header: numbers and an activity graph, the boards, cards
 * due soon, recent activity, who's most active and open cards by priority. Everything covers
 * the whole project (every board, everyone's work).
 */
export function ProjectDashboard({ project, viewerId }: { project: Project; viewerId?: string }) {
  const [dueFilter, setDueFilter] = useState<DueFilter>("all");
  const [mineOnly, setMineOnly] = useState(false);
  const [cardSort, setCardSort] = useState(() => readStored(CARD_SORT_KEY, parseAssignedSort));
  const [boardSort, setBoardSort] = useState(() => readStored(BOARD_SORT_KEY, parseBoardSort));

  const filterDue = (filter: DueFilter) => {
    setDueFilter((current) => (current === filter ? "all" : filter));
    scrollToSection(DUE_SECTION_ID);
  };

  const today = new Date();
  const dueCards = project.dueCards.map((card) => ({
    card,
    bucket: dueBucket(card.dueDate, today),
  }));
  const counts = dueCounts(dueCards.map((c) => c.bucket));
  const overdueByBoard = new Map<string, number>();
  for (const { card, bucket } of dueCards) {
    if (bucket === "overdue") {
      overdueByBoard.set(card.board.id, (overdueByBoard.get(card.board.id) ?? 0) + 1);
    }
  }
  const shownCards = dueCards
    .filter(({ card, bucket }) => {
      if (!matchesDueFilter(bucket, dueFilter)) return false;
      return !mineOnly || card.assignees.some((a) => a.id === viewerId);
    })
    .map((c) => c.card);

  const boards = sortBoards(project.boards, boardSort).map((b) => {
    const overdue = overdueByBoard.get(b.id) ?? 0;
    return {
      ...b,
      caption: [
        ...(b.weekOf ? [weekRangeLabel(b.weekOf)] : []),
        b.openCardCount === 0
          ? "No cards"
          : `${cards(b.openCardCount)}${overdue > 0 ? ` · ${overdue} overdue` : ""}`,
      ],
    };
  });

  return (
    <>
      {/* At a glance: number tiles on the left, the activity graph on the right. */}
      <Box
        sx={{
          display: "grid",
          gap: 2,
          gridTemplateColumns: { xs: "1fr", md: "minmax(0, 1fr) minmax(0, 1fr)" },
          mb: 4,
        }}
      >
        <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}>
          <NumberTile label="Open Cards" value={project.openCardCount} />
          <NumberTile
            label="Overdue"
            value={counts.overdue}
            alert={counts.overdue > 0}
            selected={dueFilter === "overdue"}
            onClick={() => filterDue("overdue")}
          />
          <NumberTile
            label="Due Today"
            value={counts.today}
            selected={dueFilter === "today"}
            onClick={() => filterDue("today")}
          />
          <NumberTile
            label="Next 7 Days"
            value={counts.week}
            selected={dueFilter === "week"}
            onClick={() => filterDue("week")}
          />
        </Box>
        <Paper variant="outlined" sx={{ p: 2 }}>
          <Typography variant="subtitle2" component="h2" sx={{ mb: 0.5 }}>
            Project Activity
          </Typography>
          <ActivityChart days={project.activity} label="Project activity" />
        </Paper>
      </Box>

      <Section
        title="Boards"
        action={
          project.boards.length > 1 && (
            <SortMenu
              value={boardSort}
              options={BOARD_SORTS}
              labels={BOARD_SORT_LABELS}
              what="boards"
              onChange={(sort) => {
                setBoardSort(sort);
                writeStored(BOARD_SORT_KEY, sort);
              }}
            />
          )
        }
      >
        <BoardTiles boards={boards} projectId={project.id} />
      </Section>

      {(project.pastWeekBoards.length > 0 || project.archivedBoards.length > 0) && (
        <PastWeeks project={project} />
      )}

      <Section
        id={DUE_SECTION_ID}
        title="Due Soon"
        action={
          <>
            {dueFilter !== "all" && (
              <Chip
                size="small"
                label={`${DUE_FILTER_LABELS[dueFilter]} · Show All`}
                onDelete={() => setDueFilter("all")}
                onClick={() => setDueFilter("all")}
              />
            )}
            {project.dueCards.length > 0 && (
              <FormControlLabel
                control={
                  <Switch
                    size="small"
                    checked={mineOnly}
                    onChange={(e) => setMineOnly(e.target.checked)}
                  />
                }
                label={<Typography variant="body2">Mine only</Typography>}
                sx={{ mr: 0 }}
              />
            )}
            {project.dueCards.length > 1 && (
              <SortMenu
                value={cardSort}
                options={ASSIGNED_SORTS}
                labels={ASSIGNED_SORT_LABELS}
                what="cards due soon"
                onChange={(sort) => {
                  setCardSort(sort);
                  writeStored(CARD_SORT_KEY, sort);
                }}
              />
            )}
          </>
        }
      >
        {shownCards.length > 0 ? (
          <Stack spacing={1}>
            {sortAssigned(shownCards, cardSort).map((card) => (
              <CardRow key={card.id} card={card} />
            ))}
          </Stack>
        ) : (
          <Empty>
            {project.dueCards.length > 0 ? "No cards here." : "No cards with due dates."}
          </Empty>
        )}
      </Section>

      <Box
        sx={{
          display: "grid",
          gap: 4,
          gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "minmax(0, 2fr) minmax(0, 1fr)" },
          alignItems: "start",
        }}
      >
        <Section title="Recent Activity">
          {project.recentActivity.length > 0 ? (
            <Stack component="ul" spacing={1.5} sx={{ listStyle: "none", m: 0, p: 0 }}>
              {project.recentActivity.map((item, i) => (
                <FeedRow key={i} item={item} />
              ))}
            </Stack>
          ) : (
            <Empty>Nothing has happened here yet.</Empty>
          )}
        </Section>
        <Box>
          <Section title="Most Active">
            <MostActive people={project.topContributors} />
          </Section>
          <Section title="Cards by Priority">
            <PriorityBars rows={project.priorityCounts} />
          </Section>
        </Box>
      </Box>
    </>
  );
}

/**
 * Weekly boards' past weeks, collapsed until opened, newest first. Archived ones (30 days after
 * their week ended) are listed under "Show archived", with Restore Board.
 */
function PastWeeks({ project }: { project: Project }) {
  const notify = useNotify();
  const [open, setOpen] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  // The project's lists of past and archived boards come back with the page's query.
  const [restoreBoard, { loading }] = useMutation(RestoreBoardMutation, {
    refetchQueries: ["Project"],
  });
  const past = project.pastWeekBoards;
  const archived = project.archivedBoards;
  const tiles = past.map((b) => ({
    ...b,
    caption: [
      ...(b.weekOf ? [weekRangeLabel(b.weekOf)] : []),
      b.openCardCount === 0 ? "No cards" : cards(b.openCardCount),
    ],
  }));

  return (
    <Section
      title={`Past Weeks (${past.length})`}
      action={
        <Button
          size="small"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          endIcon={
            <ExpandMoreIcon
              sx={{ transform: open ? "rotate(180deg)" : "none", transition: "transform 150ms" }}
            />
          }
        >
          {open ? "Hide" : "Show"}
        </Button>
      }
    >
      {open && (
        <>
          {tiles.length > 0 ? (
            <BoardTiles boards={tiles} />
          ) : (
            <Empty>Every past week is archived.</Empty>
          )}
          {archived.length > 0 && (
            <Box sx={{ mt: 2 }}>
              <FormControlLabel
                control={
                  <Switch
                    size="small"
                    checked={showArchived}
                    onChange={(e) => setShowArchived(e.target.checked)}
                  />
                }
                label={<Typography variant="body2">Show archived ({archived.length})</Typography>}
              />
              {showArchived && (
                <Paper variant="outlined" sx={{ mt: 1 }}>
                  <MuiList dense disablePadding>
                    {archived.map((b, i) => (
                      <ListItem
                        key={b.id}
                        divider={i < archived.length - 1}
                        disablePadding
                        secondaryAction={
                          <Button
                            size="small"
                            disabled={loading}
                            onClick={() =>
                              restoreBoard({ variables: { boardId: b.id } })
                                .then(() => notify(`Restored “${b.title}”`, "success"))
                                .catch((err) => notify(errorMessage(err)))
                            }
                          >
                            Restore Board
                          </Button>
                        }
                      >
                        <ListItemButton component={Link} href={`/b/${b.id}`} sx={{ pr: 18 }}>
                          <ListItemText
                            primary={
                              b.weekOf ? `${b.title} · ${weekRangeLabel(b.weekOf)}` : b.title
                            }
                            secondary={b.archivedAt && `Archived ${formatDate(b.archivedAt)}`}
                          />
                        </ListItemButton>
                      </ListItem>
                    ))}
                  </MuiList>
                </Paper>
              )}
            </Box>
          )}
        </>
      )}
    </Section>
  );
}

/** One thing that happened: who, what, and on which card, board and when. */
function FeedRow({ item }: { item: FeedItem }) {
  const person = item.comment ? item.comment.author : (item.activity?.[0]?.actor ?? null);
  const via = item.comment ? item.comment.via : (item.activity?.[0]?.via ?? null);
  return (
    <Box component="li" sx={{ display: "flex", gap: 1.5 }}>
      {/* The name is written next to it, so the photo needs no description. */}
      <UserAvatar user={person} size={28} alt="" sx={{ mt: 0.25, flexShrink: 0 }} />
      <Box sx={{ minWidth: 0, flexGrow: 1 }}>
        <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
          <Box component="span" sx={{ fontWeight: 600 }}>
            {nameWithVia(personName(person), via)}
          </Box>{" "}
          {item.comment ? (
            <>
              commented:{" "}
              <Box
                component="span"
                sx={{
                  // Long comments stop at two lines.
                  display: "-webkit-inline-box",
                  WebkitLineClamp: 2,
                  WebkitBoxOrient: "vertical",
                  overflow: "hidden",
                  verticalAlign: "top",
                }}
              >
                “{item.comment.text}”
              </Box>
            </>
          ) : (
            activityGroupText(item.activity ?? []).map((part, i) => (
              <ActivityPart key={i} part={part} />
            ))
          )}
        </Typography>
        <Typography variant="caption" color="text.secondary" component="p" noWrap>
          <Box
            component={Link}
            href={`/b/${item.card.board.id}?card=${item.card.id}`}
            sx={{ color: "text.primary", "&:hover": { textDecoration: "underline" } }}
          >
            {item.card.title}
          </Box>{" "}
          · {item.card.board.title} · <time dateTime={item.at}>{formatTime(item.at)}</time>
        </Typography>
      </Box>
    </Box>
  );
}

function MostActive({ people }: { people: Project["topContributors"] }) {
  if (people.length === 0) return <Empty>No activity in the last 14 days.</Empty>;
  return (
    <Stack component="ol" spacing={1} sx={{ listStyle: "none", m: 0, p: 0 }}>
      {people.map(({ user, count }) => (
        <Stack
          key={user.id}
          component="li"
          direction="row"
          spacing={1.5}
          sx={{ alignItems: "center" }}
        >
          <UserAvatar user={user} size={28} alt="" />
          <Typography variant="body2" noWrap sx={{ flexGrow: 1, minWidth: 0 }}>
            {personName(user)}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ flexShrink: 0 }}>
            {actions(count)}
          </Typography>
        </Stack>
      ))}
      <Typography variant="caption" color="text.secondary">
        Last 14 days
      </Typography>
    </Stack>
  );
}

/**
 * Open cards per priority as horizontal bars in one hue, each labelled with its icon, name and
 * number, scaled to the largest. A hidden table carries the numbers for screen readers.
 */
function PriorityBars({ rows }: { rows: Project["priorityCounts"] }) {
  const total = rows.reduce((n, r) => n + r.count, 0);
  if (total === 0) return <Empty>No open cards.</Empty>;
  const max = Math.max(1, ...rows.map((r) => r.count));
  const label = (priority: (typeof rows)[number]["priority"]) =>
    priority ? PRIORITY_LABELS[priority] : "None";
  return (
    <Box>
      <Stack spacing={1} aria-hidden>
        {rows.map((row) => (
          <Box
            key={row.priority ?? "none"}
            sx={{
              display: "grid",
              gridTemplateColumns: "88px minmax(0, 1fr) 28px",
              alignItems: "center",
              gap: 1,
            }}
          >
            <Stack direction="row" spacing={0.5} sx={{ alignItems: "center", minWidth: 0 }}>
              {row.priority ? (
                <PriorityIcon priority={row.priority} decorative />
              ) : (
                <Box sx={{ width: 20, flexShrink: 0 }} />
              )}
              <Typography variant="body2" noWrap>
                {label(row.priority)}
              </Typography>
            </Stack>
            <Box sx={{ height: 12, borderLeft: 1, borderColor: "divider" }}>
              <Box
                sx={{
                  height: "100%",
                  width: row.count > 0 ? `${Math.max(2, (row.count / max) * 100)}%` : 0,
                  bgcolor: BRAND.red,
                  opacity: 0.75,
                  borderRadius: "0 4px 4px 0",
                }}
              />
            </Box>
            <Typography variant="body2" color="text.secondary" sx={{ textAlign: "right" }}>
              {row.count}
            </Typography>
          </Box>
        ))}
      </Stack>
      <Box component="table" sx={visuallyHidden}>
        <caption>Open cards by priority</caption>
        <thead>
          <tr>
            <th scope="col">Priority</th>
            <th scope="col">Cards</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.priority ?? "none"}>
              <td>{label(row.priority)}</td>
              <td>{row.count}</td>
            </tr>
          ))}
        </tbody>
      </Box>
    </Box>
  );
}
