"use client";

import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import KeyOutlinedIcon from "@mui/icons-material/KeyOutlined";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import FormControlLabel from "@mui/material/FormControlLabel";
import MenuItem from "@mui/material/MenuItem";
import Stack from "@mui/material/Stack";
import Switch from "@mui/material/Switch";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useState, useTransition } from "react";
import {
  createTokenAction,
  deleteTokenAction,
  setTokenLabelAction,
  type TokenActionResult,
} from "@/app/token-actions";
import { formatDate } from "@/lib/format-date";
import type { ApiTokenSummary, TokenTargets } from "@/server/auth/api-tokens";
import { blueContainedSx, blueOutlinedSx } from "../buttons";
import { ConfirmDelete } from "./ConfirmDelete";

type AccessKind = "all" | "project" | "board";

const ACCESS_OPTIONS: { value: AccessKind; label: string }[] = [
  { value: "all", label: "All My Boards" },
  { value: "project", label: "One Project" },
  { value: "board", label: "One Board" },
];

/** The command that adds Maple Flow to Claude Code, for every project on this computer. */
const claudeCommand = (mcpUrl: string, token: string) =>
  `claude mcp add --transport http --scope user maple-flow ${mcpUrl} ` +
  `--header "Authorization: Bearer ${token}"`;

/** A button that copies `text` and says so for a moment. */
function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <Button
      variant="outlined"
      startIcon={<ContentCopyIcon />}
      sx={blueOutlinedSx}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setFailed(false);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        } catch {
          setFailed(true);
        }
      }}
    >
      {failed ? "Copy Failed" : copied ? "Copied" : label}
    </Button>
  );
}

function CreateTokenDialog({
  open,
  targets,
  onClose,
  onCreated,
}: {
  open: boolean;
  targets: TokenTargets;
  onClose: () => void;
  onCreated: (token: string, name: string) => void;
}) {
  const [name, setName] = useState("");
  const [kind, setKind] = useState<AccessKind>("all");
  const [projectId, setProjectId] = useState("");
  const [boardId, setBoardId] = useState("");
  const [labelChanges, setLabelChanges] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function reset() {
    setName("");
    setKind("all");
    setProjectId("");
    setBoardId("");
    setLabelChanges(false);
    setError(null);
  }

  function submit() {
    start(async () => {
      const result = await createTokenAction({
        name,
        access: { kind, projectId: projectId || undefined, boardId: boardId || undefined },
        labelChanges,
      });
      if (result?.error) return setError(result.error);
      if (result?.token) {
        onCreated(result.token, name.trim());
        reset();
      }
    });
  }

  const choices = kind === "project" ? targets.projects : targets.boards;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      maxWidth="sm"
      fullWidth
      slotProps={{ transition: { onExited: reset } }}
    >
      <DialogTitle>Create API Token</DialogTitle>
      <DialogContent>
        <Stack
          component="form"
          id="create-token"
          spacing={2.5}
          sx={{ pt: 1 }}
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          {error && <Alert severity="error">{error}</Alert>}
          <TextField
            label="Name"
            placeholder="e.g. Claude Code"
            helperText="So you can tell your tokens apart."
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            autoFocus
            slotProps={{ htmlInput: { maxLength: 60 } }}
          />
          <TextField
            select
            label="Access"
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as AccessKind);
              setProjectId("");
              setBoardId("");
            }}
            helperText={
              kind === "all"
                ? "Every board you can open, including ones added later."
                : kind === "project"
                  ? "Only this project's boards, including ones added later."
                  : "Only this board (and its next weeks, if it refreshes weekly)."
            }
          >
            {ACCESS_OPTIONS.map((o) => (
              <MenuItem key={o.value} value={o.value}>
                {o.label}
              </MenuItem>
            ))}
          </TextField>
          {kind !== "all" && (
            <TextField
              select
              required
              label={kind === "project" ? "Project" : "Board"}
              value={kind === "project" ? projectId : boardId}
              onChange={(e) =>
                kind === "project" ? setProjectId(e.target.value) : setBoardId(e.target.value)
              }
              helperText={choices.length === 0 ? `You don't have any ${kind}s yet.` : undefined}
            >
              {choices.map((c) => (
                <MenuItem key={c.id} value={c.id}>
                  {c.label}
                </MenuItem>
              ))}
            </TextField>
          )}
          <Box>
            <FormControlLabel
              control={
                <Switch
                  checked={labelChanges}
                  onChange={(e) => setLabelChanges(e.target.checked)}
                />
              }
              label="Label changes made with this token"
            />
            <Typography variant="body2" color="text.secondary" sx={{ ml: 6 }}>
              Activity and comments then read &ldquo;You via {name.trim() || "this token"}&rdquo;
              instead of just your name.
            </Typography>
          </Box>
          <Typography variant="body2" color="text.secondary">
            The token can read and change cards, lists, tags, comments and boards as you. It
            can&apos;t change workspace or project settings, members or sharing.
          </Typography>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button variant="outlined" onClick={onClose} sx={blueOutlinedSx}>
          Cancel
        </Button>
        <Button
          type="submit"
          form="create-token"
          variant="contained"
          disabled={
            pending ||
            !name.trim() ||
            (kind === "project" && !projectId) ||
            (kind === "board" && !boardId)
          }
          sx={blueContainedSx}
        >
          Create
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Shows a new token once, with ways to copy it. */
function NewTokenDialog({
  created,
  mcpUrl,
  onClose,
}: {
  created: { token: string; name: string } | null;
  mcpUrl: string;
  onClose: () => void;
}) {
  const masked = created ? `${created.token.slice(0, 9)}…` : "";
  return (
    <Dialog open={!!created} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Token Created</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <Alert severity="warning">
            Copy it now: you won&apos;t be able to see it again. Keep it secret, like a password.
          </Alert>
          <Typography variant="body2">
            To use it in Claude Code, copy the command and run it once in a terminal. It adds Maple
            Flow for every project on this computer.
          </Typography>
          <Box
            component="code"
            sx={{
              display: "block",
              p: 1.5,
              borderRadius: 1,
              bgcolor: "action.hover",
              fontSize: 13,
              overflowWrap: "anywhere",
            }}
          >
            {claudeCommand(mcpUrl, masked)}
          </Box>
          {created && (
            <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
              <CopyButton
                text={claudeCommand(mcpUrl, created.token)}
                label="Copy Claude Code Command"
              />
              <CopyButton text={created.token} label="Copy Token" />
            </Stack>
          )}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button variant="contained" onClick={onClose} sx={blueContainedSx}>
          Done
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** The Account page's API tokens: list, create, label switch and delete. */
export function ApiTokens({
  tokens,
  targets,
  mcpUrl,
  graphqlUrl,
  verified,
}: {
  tokens: ApiTokenSummary[];
  targets: TokenTargets;
  mcpUrl: string;
  graphqlUrl: string;
  verified: boolean;
}) {
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<{ token: string; name: string } | null>(null);
  const [toDelete, setToDelete] = useState<ApiTokenSummary | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const run = (action: () => Promise<TokenActionResult>, then?: () => void) =>
    start(async () => {
      const result = await action();
      setError(result?.error ?? null);
      if (!result?.error) then?.();
    });

  if (!verified) {
    return (
      <Typography variant="body2">Confirm your email first, using the link we sent you.</Typography>
    );
  }

  return (
    <Stack spacing={2}>
      {error && <Alert severity="error">{error}</Alert>}
      {tokens.length > 0 && (
        <Stack component="ul" spacing={1.5} sx={{ listStyle: "none", m: 0, p: 0 }}>
          {tokens.map((t) => (
            <Stack
              key={t.id}
              component="li"
              direction={{ xs: "column", sm: "row" }}
              spacing={{ xs: 1, sm: 2 }}
              sx={{
                alignItems: { sm: "center" },
                p: 1.5,
                border: 1,
                borderColor: "divider",
                borderRadius: 1,
              }}
            >
              <Stack direction="row" spacing={1.5} sx={{ flexGrow: 1, minWidth: 0 }}>
                <KeyOutlinedIcon color="action" sx={{ mt: 0.25 }} />
                <Box sx={{ minWidth: 0 }}>
                  <Typography sx={{ fontWeight: 600, overflowWrap: "anywhere" }}>
                    {t.name}
                  </Typography>
                  <Typography
                    variant="body2"
                    color="text.secondary"
                    sx={{ overflowWrap: "anywhere" }}
                  >
                    {t.accessLabel} · {t.prefix}…
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    Created {formatDate(t.createdAt)} ·{" "}
                    {t.lastUsedAt ? `last used ${formatDate(t.lastUsedAt)}` : "never used"}
                  </Typography>
                </Box>
              </Stack>
              <Stack
                direction="row"
                spacing={1}
                sx={{ alignItems: "center", pl: { xs: 4.5, sm: 0 } }}
              >
                <FormControlLabel
                  sx={{ mr: 0 }}
                  control={
                    <Switch
                      size="small"
                      checked={t.labelChanges}
                      disabled={pending}
                      onChange={(e) => {
                        const on = e.target.checked;
                        run(() => setTokenLabelAction(t.id, on));
                      }}
                    />
                  }
                  label={<Typography variant="body2">Label changes</Typography>}
                />
                <Button
                  size="small"
                  variant="outlined"
                  color="error"
                  disabled={pending}
                  onClick={() => {
                    setToDelete(t);
                    setConfirmOpen(true);
                  }}
                >
                  Delete
                </Button>
              </Stack>
            </Stack>
          ))}
        </Stack>
      )}
      <Box>
        <Button variant="contained" sx={blueContainedSx} onClick={() => setCreating(true)}>
          Create Token
        </Button>
      </Box>
      <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>
        Other tools can use the MCP server at <code>{mcpUrl}</code> or the GraphQL API at{" "}
        <code>{graphqlUrl}</code>, sending the token as <code>Authorization: Bearer</code>.
      </Typography>

      <CreateTokenDialog
        open={creating}
        targets={targets}
        onClose={() => setCreating(false)}
        onCreated={(token, name) => {
          setCreating(false);
          setCreated({ token, name });
        }}
      />
      <NewTokenDialog created={created} mcpUrl={mcpUrl} onClose={() => setCreated(null)} />
      <ConfirmDelete
        open={confirmOpen}
        title="Delete Token"
        busy={pending}
        onClose={() => setConfirmOpen(false)}
        onConfirm={() =>
          run(
            () => deleteTokenAction(toDelete!.id),
            () => setConfirmOpen(false),
          )
        }
      >
        &ldquo;{toDelete?.name}&rdquo; stops working straight away. Anything using it will need a
        new token.
      </ConfirmDelete>
    </Stack>
  );
}
