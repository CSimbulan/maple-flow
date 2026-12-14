"use client";

import { useMutation, useQuery } from "@apollo/client/react";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import Box from "@mui/material/Box";
import IconButton from "@mui/material/IconButton";
import List from "@mui/material/List";
import ListItem from "@mui/material/ListItem";
import ListItemAvatar from "@mui/material/ListItemAvatar";
import ListItemText from "@mui/material/ListItemText";
import Skeleton from "@mui/material/Skeleton";
import Stack from "@mui/material/Stack";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { useState } from "react";
import { formatDate } from "@/lib/format-date";
import { errorMessage, useNotify } from "../notify";
import {
  DeleteBoardTemplateMutation,
  RenameBoardTemplateMutation,
  WorkspaceTemplatesQuery,
} from "../operations";
import { ConfirmDelete } from "./ConfirmDelete";
import { NameDialog } from "./NameDialog";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * Workspace settings' Board Templates: the templates saved in the workspace (Make Template on a
 * board), which whoever saved one or the workspace owner can rename or delete.
 */
export function SavedTemplates({ orgId }: { orgId: string }) {
  const notify = useNotify();
  const { data, loading } = useQuery(WorkspaceTemplatesQuery, {
    variables: { id: orgId },
    fetchPolicy: "cache-and-network",
  });
  const [renameTemplate] = useMutation(RenameBoardTemplateMutation);
  const [deleteTemplate, { loading: deleting }] = useMutation(DeleteBoardTemplateMutation);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  // Kept after the dialog closes, so its title doesn't go blank while it fades out.
  const [toDelete, setToDelete] = useState<{ id: string; name: string } | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const templates = data?.workspace?.boardTemplates ?? [];

  return (
    <>
      <Typography color="text.secondary" variant="body2" sx={{ mb: 1 }}>
        Templates saved from boards with Make Template in the board menu. Everyone here can start a
        new board from one; it gets the lists and tags, not the cards.
      </Typography>
      {loading && !data ? (
        <Skeleton variant="rounded" height={56} />
      ) : templates.length === 0 ? (
        <Typography variant="body2" sx={{ mt: 2 }}>
          No templates saved yet.
        </Typography>
      ) : (
        <List dense>
          {templates.map((t) => (
            <ListItem
              key={t.id}
              disableGutters
              secondaryAction={
                t.viewerCanManage && (
                  <Stack direction="row">
                    <Tooltip title="Rename Template">
                      <IconButton
                        aria-label={`Rename ${t.name}`}
                        onClick={() => setRenaming({ id: t.id, name: t.name })}
                      >
                        <EditOutlinedIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                    <Tooltip title="Delete Template">
                      <IconButton
                        edge="end"
                        aria-label={`Delete ${t.name}`}
                        onClick={() => {
                          setToDelete({ id: t.id, name: t.name });
                          setDeleteOpen(true);
                        }}
                      >
                        <DeleteOutlinedIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  </Stack>
                )
              }
              sx={{ pr: t.viewerCanManage ? 10 : 0 }}
            >
              <ListItemAvatar>
                {/* The template's background with a stripe per list, in the lists' colors. */}
                <Box
                  aria-hidden
                  sx={{
                    width: 40,
                    height: 40,
                    borderRadius: 1,
                    bgcolor: t.background,
                    p: 0.5,
                    display: "flex",
                    gap: 0.25,
                  }}
                >
                  {t.lists.slice(0, 5).map((l, i) => (
                    <Box
                      key={i}
                      sx={{ flex: 1, height: "60%", borderRadius: 0.25, bgcolor: l.color }}
                    />
                  ))}
                </Box>
              </ListItemAvatar>
              <ListItemText
                primary={t.name}
                secondary={
                  `${plural(t.lists.length, "list")} · ${plural(t.tags.length, "tag")} · Saved ` +
                  `${t.createdBy ? `by ${t.createdBy.name ?? t.createdBy.email} ` : ""}` +
                  `on ${formatDate(t.createdAt)}`
                }
                slotProps={{ secondary: { noWrap: true } }}
              />
            </ListItem>
          ))}
        </List>
      )}

      {renaming && (
        <NameDialog
          title="Rename Template"
          label="Template Name"
          initialValue={renaming.name}
          submitLabel="Save"
          onClose={() => setRenaming(null)}
          onSubmit={async (name) => {
            try {
              await renameTemplate({ variables: { id: renaming.id, name } });
              return true;
            } catch (err) {
              notify(errorMessage(err));
              return false;
            }
          }}
        />
      )}
      <ConfirmDelete
        open={deleteOpen}
        title={`Delete “${toDelete?.name ?? ""}”?`}
        busy={deleting}
        onClose={() => setDeleteOpen(false)}
        onConfirm={async () => {
          if (!toDelete) return;
          try {
            await deleteTemplate({ variables: { id: toDelete.id } });
            notify(`Deleted template “${toDelete.name}”`, "success");
            setDeleteOpen(false);
          } catch (err) {
            notify(errorMessage(err));
          }
        }}
      >
        Nobody will be able to start new boards from it. Boards already made from it keep their
        lists and tags.
      </ConfirmDelete>
    </>
  );
}
