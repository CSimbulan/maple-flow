"use client";

import { useMutation } from "@apollo/client/react";
import UploadFileIcon from "@mui/icons-material/UploadFile";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import Typography from "@mui/material/Typography";
import { useRef, useState } from "react";
import { parseCardFile, type CardFileCard } from "@/lib/card-file";
import { blueContainedSx, blueOutlinedSx } from "../buttons";
import { errorMessage, useNotify } from "../notify";
import { ImportCardsMutation } from "../operations";

/** How many of the file's card titles the preview lists before "and N more". */
const PREVIEW = 8;

/**
 * Import Cards (list menu): pick a JSON file in the Export Cards format (src/lib/card-file.ts),
 * see what's in it, then add its cards to the bottom of the list.
 */
export function ImportCardsDialog({
  list,
  boardTags,
  onClose,
}: {
  list: { id: string; title: string };
  /** The board's tags: names in the file that aren't among them are skipped. */
  boardTags: readonly { name: string }[];
  onClose: () => void;
}) {
  const notify = useNotify();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; cards: CardFileCard[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [importCards, { loading }] = useMutation(ImportCardsMutation);

  async function choose(picked: File | undefined) {
    if (!picked) return;
    setFile(null);
    setError(null);
    if (picked.size > 5 * 1024 * 1024) {
      setError("That file is too big. Card files are usually a few kilobytes.");
      return;
    }
    const result = parseCardFile(await picked.text());
    if ("error" in result) setError(result.error);
    else setFile({ name: picked.name, cards: result.cards });
  }

  // Tag names in the file that this board doesn't have (matched like the server: any case).
  const known = new Set(boardTags.map((t) => t.name.trim().toLowerCase()));
  const unknownTags = [
    ...new Set(
      (file?.cards ?? [])
        .flatMap((c) => c.tags ?? [])
        .filter((name) => !known.has(name.trim().toLowerCase())),
    ),
  ];

  async function save() {
    if (!file) return;
    try {
      await importCards({ variables: { listId: list.id, cards: file.cards } });
      const n = file.cards.length;
      notify(`Imported ${n} ${n === 1 ? "card" : "cards"} into “${list.title}”`, "success");
      onClose();
    } catch (err) {
      notify(errorMessage(err));
    }
  }

  const count = file?.cards.length ?? 0;
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>Import Cards</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Choose a JSON file of cards, like one from Export Cards. They&apos;re added to the bottom
          of “{list.title}”.
        </Typography>
        <input
          ref={input}
          type="file"
          accept="application/json,.json"
          hidden
          aria-label="Card file"
          onChange={(e) => {
            void choose(e.target.files?.[0]);
            // Choosing the same file again (after fixing it) still fires onChange.
            e.target.value = "";
          }}
        />
        <Button
          variant="outlined"
          startIcon={<UploadFileIcon />}
          onClick={() => input.current?.click()}
          sx={blueOutlinedSx}
        >
          {file ? "Choose Another File" : "Choose File"}
        </Button>

        {error && (
          <Alert severity="error" sx={{ mt: 2 }}>
            {error}
          </Alert>
        )}
        {file && (
          <Box sx={{ mt: 2 }}>
            <Typography variant="subtitle2">
              {file.name}: {count} {count === 1 ? "card" : "cards"}
            </Typography>
            {/* Bullets inside each line: noWrap's clipping hides ones drawn outside it. */}
            <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 1, listStylePosition: "inside" }}>
              {file.cards.slice(0, PREVIEW).map((c, i) => (
                <Typography component="li" variant="body2" key={i} noWrap>
                  {c.title}
                </Typography>
              ))}
            </Box>
            {count > PREVIEW && (
              <Typography variant="body2" color="text.secondary">
                and {count - PREVIEW} more
              </Typography>
            )}
            {unknownTags.length > 0 && (
              <Alert severity="info" sx={{ mt: 1.5 }}>
                This board has no {unknownTags.length === 1 ? "tag" : "tags"} named{" "}
                {unknownTags.map((t) => `“${t}”`).join(", ")}, so{" "}
                {unknownTags.length === 1 ? "it's" : "they're"} skipped. Add{" "}
                {unknownTags.length === 1 ? "it" : "them"} with Edit Tags first to keep{" "}
                {unknownTags.length === 1 ? "it" : "them"}.
              </Alert>
            )}
          </Box>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button variant="outlined" onClick={onClose} sx={blueOutlinedSx}>
          Cancel
        </Button>
        <Button variant="contained" onClick={save} disabled={!file || loading} sx={blueContainedSx}>
          {count > 0 ? `Import ${count} ${count === 1 ? "Card" : "Cards"}` : "Import"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
