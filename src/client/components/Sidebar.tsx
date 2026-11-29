"use client";

import { useMutation, useQuery } from "@apollo/client/react";
import AddIcon from "@mui/icons-material/Add";
import DashboardOutlinedIcon from "@mui/icons-material/DashboardOutlined";
import ExpandLessIcon from "@mui/icons-material/ExpandLess";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import FolderOutlinedIcon from "@mui/icons-material/FolderOutlined";
import FolderSharedOutlinedIcon from "@mui/icons-material/FolderSharedOutlined";
import HomeOutlinedIcon from "@mui/icons-material/HomeOutlined";
import PeopleOutlineIcon from "@mui/icons-material/PeopleOutlined";
import StarBorderIcon from "@mui/icons-material/StarBorder";
import WorkspacesOutlinedIcon from "@mui/icons-material/WorkspacesOutlined";
import Box from "@mui/material/Box";
import ButtonBase from "@mui/material/ButtonBase";
import Collapse from "@mui/material/Collapse";
import List from "@mui/material/List";
import ListItemButton from "@mui/material/ListItemButton";
import ListItemIcon from "@mui/material/ListItemIcon";
import ListItemText from "@mui/material/ListItemText";
import ListSubheader from "@mui/material/ListSubheader";
import Skeleton from "@mui/material/Skeleton";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, type MouseEvent, type ReactNode } from "react";
import { HOME_PATH } from "@/lib/start-page";
import { useCurrentOrg } from "../current-org";
import { useToggleBoardFavorite, useToggleWorkspaceFavorite } from "../favorites";
import { errorMessage, useNotify } from "../notify";
import {
  CreateProjectMutation,
  FavoritesQuery,
  SharedBoardsQuery,
  WorkspaceQuery,
  WorkspacesQuery,
} from "../operations";
import { useSectionOpen } from "../sidebar-sections";
import { CreateWorkspaceDialog } from "./CreateWorkspaceDialog";
import { FavoriteButton } from "./FavoriteButton";
import { NameDialog } from "./NameDialog";

/** Width of the sidebar's icon column (icon plus gap), in px. */
const SIDEBAR_ICON_WIDTH = 32;

/**
 * A sidebar heading with its icon that collapses its items (which have no icons of their own;
 * their text lines up with the heading's). Collapsed until opened; remembered per browser.
 */
function CollapsibleSection({
  section,
  title,
  icon,
  children,
}: {
  section: string;
  title: string;
  icon: ReactNode;
  children: ReactNode;
}) {
  const [open, toggle] = useSectionOpen(section);
  const contentId = `sidebar-section-${section}`;
  return (
    <>
      <ListSubheader sx={{ mt: 1, px: 0 }}>
        <ButtonBase
          onClick={toggle}
          aria-expanded={open}
          aria-controls={contentId}
          sx={{
            width: "100%",
            px: 2,
            justifyContent: "flex-start",
            font: "inherit",
            lineHeight: "inherit",
            color: "inherit",
            "&:hover": { bgcolor: "action.hover" },
            "&.Mui-focusVisible": { bgcolor: "action.focus" },
          }}
        >
          <ListItemIcon sx={{ color: "inherit" }}>{icon}</ListItemIcon>
          <Box component="span" sx={{ flexGrow: 1, textAlign: "left" }}>
            {title}
          </Box>
          {open ? <ExpandLessIcon fontSize="small" /> : <ExpandMoreIcon fontSize="small" />}
        </ButtonBase>
      </ListSubheader>
      <Collapse in={open} id={contentId}>
        <List dense disablePadding>
          {children}
        </List>
      </Collapse>
    </>
  );
}

/** The "Create …" row at the bottom of a section. */
function CreateItem({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <ListItemButton onClick={onClick} sx={{ color: "text.secondary" }}>
      <ListItemText
        inset
        primary={
          <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: 0.5 }}>
            <AddIcon sx={{ fontSize: 16 }} />
            {label}
          </Box>
        }
      />
    </ListItemButton>
  );
}

/** A board's color, before its name. */
function BoardSwatch({ color }: { color: string }) {
  return (
    <Box
      component="span"
      sx={{
        display: "inline-block",
        flexShrink: 0,
        width: 14,
        height: 14,
        borderRadius: 0.5,
        bgcolor: color,
        border: "1px solid rgba(0, 0, 0, 0.2)",
      }}
    />
  );
}

/**
 * On hover, shows the full name as the browser's tooltip when it's cut off with "…" (and no
 * tooltip when it fits). Checked on each hover, since the sidebar's width can change.
 */
const showFullNameIfCutOff = (name: string) => (e: MouseEvent<HTMLElement>) => {
  const el = e.currentTarget;
  el.title = el.scrollWidth > el.clientWidth ? name : "";
};

/** A row's name, cut off with "…" when long, after an optional board swatch. */
function RowName({ name, swatch }: { name: string; swatch?: string }) {
  return (
    <Box component="span" sx={{ display: "flex", alignItems: "center", gap: 1, minWidth: 0 }}>
      {swatch && <BoardSwatch color={swatch} />}
      <Box
        component="span"
        onMouseEnter={showFullNameIfCutOff(name)}
        sx={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
      >
        {name}
      </Box>
    </Box>
  );
}

/** The filled star on a favorited row; clicking it removes the favorite. */
function RowStar({ name, onToggle }: { name: string; onToggle: () => void }) {
  return (
    <FavoriteButton
      favorite
      name={name}
      onToggle={onToggle}
      sx={{ fontSize: 18, p: 0.5, mr: -1, flexShrink: 0 }}
    />
  );
}

/**
 * Home, favorites, every workspace, the current workspace's pages and projects, then boards
 * shared with the viewer.
 */
export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const router = useRouter();
  const notify = useNotify();
  const { orgId } = useCurrentOrg();
  const { data, loading } = useQuery(WorkspaceQuery, {
    variables: { id: orgId ?? "" },
    skip: !orgId,
  });
  const { data: workspacesData } = useQuery(WorkspacesQuery);
  const { data: shared } = useQuery(SharedBoardsQuery);
  const { data: favorites } = useQuery(FavoritesQuery);
  const toggleBoardFavorite = useToggleBoardFavorite();
  const toggleWorkspaceFavorite = useToggleWorkspaceFavorite();
  const favoriteWorkspaces = favorites?.me?.favoriteWorkspaces ?? [];
  const favoriteBoards = favorites?.me?.favoriteBoards ?? [];
  const [creatingProject, setCreatingProject] = useState(false);
  const [creatingWorkspace, setCreatingWorkspace] = useState(false);
  const [createProject] = useMutation(CreateProjectMutation);

  const org = data?.workspace;
  // Starred workspaces first, as in the top-bar switcher; otherwise oldest first.
  const workspaces = [...(workspacesData?.workspaces ?? [])].sort(
    (a, b) => Number(b.viewerFavorite) - Number(a.viewerFavorite),
  );
  const sharedBoards = shared?.sharedBoards ?? [];
  const item = (href: string, exact = false) => ({
    component: Link,
    href,
    onClick: onNavigate,
    selected: exact ? pathname === href : pathname.startsWith(href),
  });

  return (
    <Box
      component="nav"
      aria-label="Workspace"
      sx={{
        overflowY: "auto",
        height: "100%",
        // A narrower icon column than MUI's 56px, so rows sit closer to the left edge. Rows
        // without an icon are inset by the same width, lining up with their section's title.
        "& .MuiListItemIcon-root": { minWidth: SIDEBAR_ICON_WIDTH },
        "& .MuiListItemText-inset": { pl: `${SIDEBAR_ICON_WIDTH}px` },
      }}
    >
      <List dense>
        <ListItemButton {...item(HOME_PATH, true)}>
          <ListItemIcon>
            <HomeOutlinedIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText primary="Home" />
        </ListItemButton>

        {(favoriteWorkspaces.length > 0 || favoriteBoards.length > 0) && (
          <CollapsibleSection
            section="favorites"
            title="Favorites"
            icon={<StarBorderIcon fontSize="small" />}
          >
            {favoriteWorkspaces.map((w) => (
              <ListItemButton key={w.id} {...item(`/w/${w.id}`, true)}>
                <ListItemText inset primary={<RowName name={w.name} />} />
                <RowStar name={w.name} onToggle={() => toggleWorkspaceFavorite(w)} />
              </ListItemButton>
            ))}
            {favoriteBoards.map((b) => (
              <ListItemButton key={b.id} {...item(`/b/${b.id}`)}>
                <ListItemText inset primary={<RowName name={b.title} swatch={b.background} />} />
                <RowStar name={b.title} onToggle={() => toggleBoardFavorite(b)} />
              </ListItemButton>
            ))}
          </CollapsibleSection>
        )}

        {workspacesData && (
          <CollapsibleSection
            section="workspaces"
            title="Workspaces"
            icon={<WorkspacesOutlinedIcon fontSize="small" />}
          >
            {workspaces.map((w) => (
              <ListItemButton
                key={w.id}
                component={Link}
                href={`/w/${w.id}`}
                onClick={onNavigate}
                // The workspace you're in, wherever in it you are.
                selected={w.id === orgId}
              >
                <ListItemText inset primary={<RowName name={w.name} />} />
                {w.viewerFavorite && (
                  <RowStar name={w.name} onToggle={() => toggleWorkspaceFavorite(w)} />
                )}
              </ListItemButton>
            ))}
            <CreateItem label="Create Workspace" onClick={() => setCreatingWorkspace(true)} />
          </CollapsibleSection>
        )}

        {orgId && !org && loading && (
          <Box sx={{ px: 2, py: 1 }}>
            <Skeleton width="70%" />
            <Skeleton width="50%" />
          </Box>
        )}
        {org && (
          <>
            <ListSubheader
              onMouseEnter={showFullNameIfCutOff(org.name)}
              sx={{
                mt: 1,
                fontWeight: 700,
                color: "text.primary",
                lineHeight: "40px",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {org.name}
            </ListSubheader>
            <ListItemButton {...item(`/w/${org.id}`, true)}>
              <ListItemIcon>
                <DashboardOutlinedIcon fontSize="small" />
              </ListItemIcon>
              <ListItemText primary="Overview" />
            </ListItemButton>
            <ListItemButton {...item(`/w/${org.id}/settings`)}>
              <ListItemIcon>
                <PeopleOutlineIcon fontSize="small" />
              </ListItemIcon>
              <ListItemText primary="Members & Settings" />
            </ListItemButton>

            <CollapsibleSection
              section="projects"
              title="Projects"
              icon={<FolderOutlinedIcon fontSize="small" />}
            >
              {org.projects.map((p) => (
                <ListItemButton key={p.id} {...item(`/w/${org.id}/p/${p.id}`)}>
                  <ListItemText
                    inset
                    primary={<RowName name={p.name} />}
                    secondary={`${p.boards.length} board${p.boards.length === 1 ? "" : "s"}`}
                  />
                </ListItemButton>
              ))}
              <CreateItem label="Create Project" onClick={() => setCreatingProject(true)} />
            </CollapsibleSection>
          </>
        )}

        {sharedBoards.length > 0 && (
          <CollapsibleSection
            section="shared"
            title="Shared with Me"
            icon={<FolderSharedOutlinedIcon fontSize="small" />}
          >
            {sharedBoards.map((b) => (
              <ListItemButton key={b.id} {...item(`/b/${b.id}`)}>
                <ListItemText inset primary={<RowName name={b.title} swatch={b.background} />} />
                {b.viewerFavorite && (
                  <RowStar name={b.title} onToggle={() => toggleBoardFavorite(b)} />
                )}
              </ListItemButton>
            ))}
          </CollapsibleSection>
        )}
      </List>

      {creatingWorkspace && (
        <CreateWorkspaceDialog onClose={() => setCreatingWorkspace(false)} onCreated={onNavigate} />
      )}
      {creatingProject && org && (
        <NameDialog
          title="Create Project"
          label="Project Name"
          onClose={() => setCreatingProject(false)}
          onSubmit={async (name) => {
            try {
              const { data } = await createProject({ variables: { workspaceId: org.id, name } });
              if (data) {
                onNavigate?.();
                router.push(`/w/${org.id}/p/${data.createProject.project.id}`);
              }
              return true;
            } catch (err) {
              notify(errorMessage(err));
              return false;
            }
          }}
        />
      )}
    </Box>
  );
}
