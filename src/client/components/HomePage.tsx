"use client";

import { useQuery } from "@apollo/client/react";
import WorkspacesOutlinedIcon from "@mui/icons-material/WorkspacesOutlined";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import ButtonBase from "@mui/material/ButtonBase";
import Chip from "@mui/material/Chip";
import Paper from "@mui/material/Paper";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import Link from "next/link";
import { useState } from "react";
import { BRAND } from "@/brand";
import type { HomeQuery as HomeData } from "@/gql/graphql";
import {
  ASSIGNED_SORTS,
  ASSIGNED_SORT_LABELS,
  parseAssignedSort,
  sortAssigned,
  type AssignedSort,
} from "@/lib/assigned-sort";
import { dueBucket } from "@/lib/due-buckets";
import { formatDate } from "@/lib/format-date";
import { weekRangeLabel } from "@/lib/weekly";
import { HomeQuery } from "../operations";
import { ActivityChart } from "./ActivityChart";
import { BoardTiles, StarredTile, TileGrid, tileSx } from "./BoardTiles";
import { useToggleWorkspaceFavorite } from "../favorites";
import { PageContainer, plural } from "./OrgPages";
import { PageLoading } from "./PageLoading";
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

/**
 * /home: the signed-in user's own page. Their workspaces, the boards with the most recent work,
 * the cards assigned to them, and boards shared with them as a guest.
 */
export function HomePage() {
  const { data, loading, error } = useQuery(HomeQuery, {
    // The activity graph counts days in the viewer's own time zone.
    variables: { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone },
    // Work happens elsewhere; show fresh activity each time someone comes back home.
    fetchPolicy: "cache-and-network",
  });
  // A number tile that's narrowing Assigned to Me, if any (not remembered across reloads).
  const [assignedFilter, setAssignedFilter] = useState<DueFilter>("all");
  const filterAssigned = (filter: DueFilter) => {
    setAssignedFilter((current) => (current === filter ? "all" : filter));
    scrollToSection(ASSIGNED_SECTION_ID);
  };
  const [assignedSort, setAssignedSort] = useState(() =>
    readStored(ASSIGNED_SORT_KEY, parseAssignedSort),
  );
  const toggleWorkspaceFavorite = useToggleWorkspaceFavorite();
  const chooseAssignedSort = (sort: AssignedSort) => {
    setAssignedSort(sort);
    writeStored(ASSIGNED_SORT_KEY, sort);
  };

  if (error)
    return (
      <Alert severity="error" sx={{ m: 2 }}>
        {error.message}
      </Alert>
    );
  if (loading && !data) return <PageLoading label="Loading home" />;
  if (!data) return null;

  const me = data.me;
  const firstName = (me?.name ?? me?.email ?? "").split(/[\s@]/)[0];
  const today = new Date();
  const counts = dueCounts(data.assignedCards.map((card) => dueBucket(card.dueDate, today)));
  // Favorites keep their starred order; workspace tiles take their counts from `workspaces`.
  const workspacesById = new Map(data.workspaces.map((w) => [w.id, w]));
  const favoriteWorkspaces = (me?.favoriteWorkspaces ?? []).flatMap(
    (w) => workspacesById.get(w.id) ?? [],
  );
  const favoriteBoards = me?.favoriteBoards ?? [];
  const shownCards = data.assignedCards.filter((card) =>
    matchesDueFilter(dueBucket(card.dueDate, today), assignedFilter),
  );

  return (
    <PageContainer>
      <Typography variant="h5" component="h1" sx={{ fontWeight: 700 }}>
        {firstName ? `Welcome back, ${firstName}` : "Welcome back"}
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 3 }}>
        Here&apos;s what&apos;s happening across your workspaces.
      </Typography>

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
          <NumberTile
            label="Assigned"
            value={data.assignedCardCount}
            onClick={() => filterAssigned("all")}
          />
          <NumberTile
            label="Overdue"
            value={counts.overdue}
            alert={counts.overdue > 0}
            selected={assignedFilter === "overdue"}
            onClick={() => filterAssigned("overdue")}
          />
          <NumberTile
            label="Due Today"
            value={counts.today}
            selected={assignedFilter === "today"}
            onClick={() => filterAssigned("today")}
          />
          <NumberTile
            label="Next 7 Days"
            value={counts.week}
            selected={assignedFilter === "week"}
            onClick={() => filterAssigned("week")}
          />
        </Box>
        <Paper variant="outlined" sx={{ p: 2 }}>
          <Typography variant="subtitle2" component="h2" sx={{ mb: 0.5 }}>
            Your Activity
          </Typography>
          <ActivityChart days={data.myActivity} />
        </Paper>
      </Box>

      {(favoriteWorkspaces.length > 0 || favoriteBoards.length > 0) && (
        <Section title="Favorites">
          <Stack spacing={2}>
            {favoriteWorkspaces.length > 0 && (
              <TileGrid>
                {favoriteWorkspaces.map((w) => (
                  <WorkspaceTile
                    key={w.id}
                    workspace={w}
                    onToggleFavorite={() => toggleWorkspaceFavorite(w)}
                  />
                ))}
              </TileGrid>
            )}
            {favoriteBoards.length > 0 && <BoardTiles boards={favoriteBoards} />}
          </Stack>
        </Section>
      )}

      <Section title="Workspaces">
        <TileGrid>
          {data.workspaces.map((w) => (
            <WorkspaceTile
              key={w.id}
              workspace={w}
              onToggleFavorite={() => toggleWorkspaceFavorite(w)}
            />
          ))}
        </TileGrid>
      </Section>

      <Section title="Recent Boards">
        {data.recentBoards.length > 0 ? (
          <BoardTiles
            boards={data.recentBoards.map((b) => ({
              ...b,
              caption: [
                ...(b.project ? [`${b.project.workspace.name} › ${b.project.name}`] : []),
                // Every week of a weekly board has the same title; the dates tell them apart.
                ...(b.weekOf ? [weekRangeLabel(b.weekOf)] : []),
                `Updated ${formatDate(b.lastActivityAt)}`,
              ],
            }))}
          />
        ) : (
          <Empty>No boards yet.</Empty>
        )}
      </Section>

      <Section
        id={ASSIGNED_SECTION_ID}
        title="Assigned to Me"
        action={
          <>
            {assignedFilter !== "all" && (
              <Chip
                size="small"
                label={`${DUE_FILTER_LABELS[assignedFilter]} · Show All`}
                onDelete={() => setAssignedFilter("all")}
                onClick={() => setAssignedFilter("all")}
              />
            )}
            {data.assignedCards.length > 1 && (
              <SortMenu
                value={assignedSort}
                options={ASSIGNED_SORTS}
                labels={ASSIGNED_SORT_LABELS}
                what="assigned cards"
                onChange={chooseAssignedSort}
              />
            )}
          </>
        }
      >
        {shownCards.length > 0 ? (
          <Stack spacing={1}>
            {sortAssigned(shownCards, assignedSort).map((card) => (
              <CardRow key={card.id} card={card} />
            ))}
          </Stack>
        ) : (
          <Empty>
            {data.assignedCards.length > 0 ? "No cards here." : "Nothing assigned to you."}
          </Empty>
        )}
      </Section>

      {data.sharedBoards.length > 0 && (
        <Section title="Shared with Me">
          <BoardTiles boards={data.sharedBoards} />
        </Section>
      )}
    </PageContainer>
  );
}

type HomeWorkspace = HomeData["workspaces"][number];

/** A workspace as a tile: its name, your role and its size, with a star to favorite it. */
function WorkspaceTile({
  workspace: w,
  onToggleFavorite,
}: {
  workspace: HomeWorkspace;
  onToggleFavorite: () => void;
}) {
  return (
    <StarredTile
      favorite={w.viewerFavorite}
      name={w.name}
      onToggle={onToggleFavorite}
      starColor="text.secondary"
    >
      <ButtonBase
        component={Link}
        href={`/w/${w.id}`}
        sx={{
          ...tileSx,
          // Grow on narrow screens so the caption can wrap instead of being cut off.
          height: "auto",
          minHeight: tileSx.height,
          gap: 1,
          flexDirection: "column",
          justifyContent: "space-between",
          alignItems: "flex-start",
          border: 1,
          borderColor: "divider",
          bgcolor: "background.paper",
          "&:hover": { borderColor: "primary.main", bgcolor: BRAND.warmWhite },
        }}
      >
        <Stack
          direction="row"
          spacing={1}
          // Room on the right for the star.
          sx={{ alignItems: "center", minWidth: 0, width: "100%", pr: 4.5 }}
        >
          <WorkspacesOutlinedIcon fontSize="small" color="primary" />
          <Typography noWrap sx={{ fontWeight: 700, textAlign: "left", minWidth: 0 }}>
            {w.name}
          </Typography>
        </Stack>
        <Typography variant="caption" color="text.secondary" sx={{ textAlign: "left" }}>
          {w.viewerIsOwner ? "Owner · " : ""}
          {plural(w.members.length, "member")} · {plural(w.projects.length, "project")}
        </Typography>
      </ButtonBase>
    </StarredTile>
  );
}

const ASSIGNED_SORT_KEY = "mf-assigned-sort";
const ASSIGNED_SECTION_ID = "assigned-to-me";
