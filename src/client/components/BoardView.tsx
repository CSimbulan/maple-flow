"use client";

import { useMutation, useQuery } from "@apollo/client/react";
import {
  closestCenter,
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  pointerWithin,
  useSensor,
  useSensors,
  type ClientRect,
  type Collision,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import {
  arrayMove,
  horizontalListSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
} from "@dnd-kit/sortable";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Stack from "@mui/material/Stack";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  columnsOf,
  listOfCard,
  neighbors,
  optimisticMoveCard,
  optimisticMoveList,
  type Board,
  type BoardCard,
  type Columns,
} from "../board-moves";
import { useShowCardCounts } from "../card-counts";
import { boardAccent, boardTint, isLightColor } from "@/lib/board-colors";
import { CollapsedCardsProvider } from "../collapsed-cards";
import { useShowOrg } from "../current-org";
import { errorMessage, useNotify } from "../notify";
import { useLiveBoard } from "../realtime/useLiveBoard";
import {
  BoardDetailQuery,
  CreateListMutation,
  MoveCardMutation,
  MoveListMutation,
} from "../operations";
import { defaultListColor, LIST_COLORS } from "@/lib/list-colors";
import { BoardHeader, WeekBanner } from "./BoardHeader";
import { CardDialog } from "./CardDialog";
import { CardSearchDialog } from "./CardSearchDialog";
import { ColorSwatches } from "./ColorSwatches";
import { CardFace } from "./CardItem";
import { InlineAdd } from "./InlineAdd";
import { ListColumn, ListOverlay, listWidthSx } from "./ListColumn";
import { PageLoading } from "./PageLoading";

type DndKind = "card" | "list" | "drop";

/** dnd-kit ids are prefixed ("card:<id>", "list:<id>", "drop:<listId>") so the kinds can't collide. */
function parseId(id: string | number): { kind: DndKind; id: string } {
  const [kind, rest] = String(id).split(":") as [DndKind, string];
  return { kind, id: rest };
}

// Sensor options live outside the component: new option objects on each render would give every
// card new drag listeners, defeating CardFace's memo, so the whole board re-rendered on each move.
const MOUSE_SENSOR = { activationConstraint: { distance: 5 } };
// On touch screens a drag starts with a short long-press, so a quick swipe still scrolls.
const TOUCH_SENSOR = { activationConstraint: { delay: 200, tolerance: 8 } };
const KEYBOARD_SENSOR = { coordinateGetter: sortableKeyboardCoordinates };

/**
 * Where a card goes when the pointer is outside every list: the list nearest the pointer
 * horizontally, at the card nearest it vertically (or the list's drop zone when it's empty).
 * The list is chosen by the lists' columns, which don't move when a card changes lists, so the
 * card can't bounce between two lists the way picking the nearest card anywhere could (that
 * looped until React gave up with "Maximum update depth exceeded").
 */
function nearestInClosestList({
  droppableContainers,
  droppableRects,
  pointerCoordinates,
}: Parameters<CollisionDetection>[0]): Collision[] {
  if (!pointerCoordinates) return [];
  const { x, y } = pointerCoordinates;
  let column: ClientRect | null = null;
  let columnDistance = Infinity;
  for (const c of droppableContainers) {
    const rect = droppableRects.get(c.id);
    if (!rect || parseId(c.id).kind !== "list") continue;
    const distance = x < rect.left ? rect.left - x : x > rect.right ? x - rect.right : 0;
    if (distance < columnDistance) [column, columnDistance] = [rect, distance];
  }
  if (!column) return [];
  let target: UniqueIdentifier | null = null;
  let targetDistance = Infinity;
  let dropZone: UniqueIdentifier | null = null;
  for (const c of droppableContainers) {
    const rect = droppableRects.get(c.id);
    const kind = parseId(c.id).kind;
    if (!rect || kind === "list") continue;
    const centerX = rect.left + rect.width / 2;
    if (centerX < column.left || centerX > column.right) continue;
    if (kind === "drop") dropZone = c.id;
    else {
      const distance = Math.abs(rect.top + rect.height / 2 - y);
      if (distance < targetDistance) [target, targetDistance] = [c.id, distance];
    }
  }
  const id = target ?? dropZone;
  return id === null ? [] : [{ id }];
}

export function BoardView({ boardId }: { boardId: string }) {
  const { data, loading, error } = useQuery(BoardDetailQuery, { variables: { id: boardId } });

  if (loading && !data) return <PageLoading label="Loading board" />;
  if (error)
    return (
      <Alert severity="error" sx={{ m: 2 }}>
        {error.message}
      </Alert>
    );
  if (!data?.board) {
    return (
      <Alert
        severity="info"
        sx={{ m: 2 }}
        action={
          <Button component={Link} href="/home" color="inherit" size="small">
            Your Boards
          </Button>
        }
      >
        This board doesn&apos;t exist or you don&apos;t have access to it.
      </Alert>
    );
  }
  return (
    <CollapsedCardsProvider boardId={data.board.id}>
      <BoardCanvas board={data.board} />
    </CollapsedCardsProvider>
  );
}

function BoardCanvas({ board }: { board: Board }) {
  const notify = useNotify();
  // Point the switcher and sidebar at this board's organization.
  useShowOrg(board.project?.workspace.id);
  const [moveCard] = useMutation(MoveCardMutation);
  const [moveList] = useMutation(MoveListMutation);
  const [createList] = useMutation(CreateListMutation);
  const [showCardCounts] = useShowCardCounts(board.id);
  // The board's color on white cards (the hover outline, the line under titles); darkened on light
  // boards so it shows.
  const accent = boardAccent(board.background);
  // A light tint of the board's color, behind a card that Search Cards is showing.
  const tint = boardTint(board.background);
  // Search Cards: the results dialog is open while this isn't null (it starts with this text).
  const [searchQuery, setSearchQuery] = useState<string | null>(null);
  const openSearch = useCallback((query: string) => setSearchQuery(query), []);
  // The card that "Show on Board" scrolled to, while its highlight fades.
  const [highlightCardId, setHighlightCardId] = useState<string | null>(null);
  const clearHighlight = useCallback(() => setHighlightCardId(null), []);
  function showCard(cardId: string) {
    setSearchQuery(null);
    // Clear first, so showing the same card again restarts its highlight.
    setHighlightCardId(null);
    requestAnimationFrame(() => setHighlightCardId(cardId));
  }
  // Bring the shown card into view: one call scrolls the card's list, the row of lists and the
  // page, each as needed.
  useEffect(() => {
    if (!highlightCardId) return;
    const card = document.querySelector(`[data-card-id="${CSS.escape(highlightCardId)}"]`);
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    card?.scrollIntoView({
      behavior: reduceMotion ? "auto" : "smooth",
      block: "center",
      inline: "center",
    });
  }, [highlightCardId]);
  // A ?card=<id> link (from the home page's Assigned to Me) opens that card when the board loads.
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const [openCardId, setOpenCardId] = useState<string | null>(() => searchParams.get("card"));
  const closeCard = () => {
    setOpenCardId(null);
    // Drop the link's ?card= so reloading the board doesn't open the card again.
    if (searchParams.has("card")) router.replace(pathname, { scroll: false });
  };
  // The list "Add Card" was clicked in, while its new-card dialog is open.
  const [newCardList, setNewCardList] = useState<{ id: string; title: string } | null>(null);
  const openNewCard = useCallback(
    (list: { id: string; title: string }) => setNewCardList({ id: list.id, title: list.title }),
    [],
  );
  // Color for the next new list: the default for its place unless one was picked.
  const [pickedListColor, setPickedListColor] = useState<string | null>(null);
  const newListColor = pickedListColor ?? defaultListColor(board.lists.length);
  // While dragging, the order lives in local state; otherwise it comes straight from the cache.
  const [drag, setDrag] = useState<{ kind: "card" | "list"; id: string; columns: Columns } | null>(
    null,
  );
  // After a drop, keep showing the dropped order until the move mutation settles. Falling back to
  // the cache right away renders one frame with the card back in its old place (the optimistic
  // update hasn't landed yet), and dnd-kit's drop animation then flies the card back there.
  const [pending, setPending] = useState<Columns | null>(null);
  const pendingMove = useRef(0);
  // The cache's order, rebuilt only when the board changes, so the lists' card arrays keep
  // their identity between renders (ListColumn is memoized on them).
  const boardColumns = useMemo(() => columnsOf(board), [board]);
  const columns = drag?.columns ?? pending ?? boardColumns;

  // Other people's changes arrive live. Refetches wait while a drag or drop is under way, so
  // cards don't move under the pointer.
  const busy = useRef(false);
  useEffect(() => {
    busy.current = drag !== null || pending !== null;
  }, [drag, pending]);
  const isBusy = useCallback(() => busy.current, []);
  const viewerIds = useLiveBoard({ boardId: board.id, showViewers: board.showViewers, isBusy });
  const viewers = useMemo(
    () => board.members.filter((m) => viewerIds.includes(m.id)),
    [board.members, viewerIds],
  );

  /** Show `dropped` until `move` settles; a newer drop takes over from an older one. */
  function holdUntilSettled(dropped: Columns, move: Promise<unknown>) {
    const token = ++pendingMove.current;
    setPending(dropped);
    move
      .catch((err) => notify(errorMessage(err)))
      .finally(() => {
        if (pendingMove.current === token) setPending(null);
      });
  }

  const listsById = useMemo(() => new Map(board.lists.map((l) => [l.id, l])), [board.lists]);
  const cardsById = useMemo(
    () => new Map<string, BoardCard>(board.lists.flatMap((l) => l.cards.map((c) => [c.id, c]))),
    [board.lists],
  );

  const sensors = useSensors(
    useSensor(MouseSensor, MOUSE_SENSOR),
    useSensor(TouchSensor, TOUCH_SENSOR),
    useSensor(KeyboardSensor, KEYBOARD_SENSOR),
  );

  // What a dragged card was last over, and whether it just moved into another list. Moving it
  // reshapes both lists, and until the browser lays them out again the card can seem to be over
  // a card in the list it just left; moving it back would loop until React gives up ("Maximum
  // update depth exceeded"). So right after a move the card stays where it is for a frame.
  const lastOverId = useRef<UniqueIdentifier | null>(null);
  const movedToNewList = useRef(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      movedToNewList.current = false;
    });
    return () => cancelAnimationFrame(frame);
  }, [drag?.columns]);

  /** Lists only collide with lists; cards collide with cards and list drop zones (for empty lists). */
  const collisionDetection: CollisionDetection = useCallback((args) => {
    if (parseId(args.active.id).kind === "list") {
      return closestCenter({
        ...args,
        droppableContainers: args.droppableContainers.filter((c) => parseId(c.id).kind === "list"),
      });
    }
    const stay = () => (lastOverId.current === null ? [] : [{ id: lastOverId.current }]);
    if (movedToNewList.current) return stay();
    const targets = args.droppableContainers.filter((c) => parseId(c.id).kind !== "list");
    // The keyboard has no pointer: it moves to the nearest card.
    const hits = args.pointerCoordinates
      ? pointerWithin({ ...args, droppableContainers: targets })
      : closestCorners({ ...args, droppableContainers: targets });
    // Outside every list (above or below them, in a gap, off the board): the nearest list.
    const result = hits.length > 0 ? hits : nearestInClosestList(args);
    if (result.length === 0) return stay();
    lastOverId.current = result[0].id;
    return result;
  }, []);

  function onDragStart({ active }: DragStartEvent) {
    lastOverId.current = active.id;
    movedToNewList.current = false;
    const { kind, id } = parseId(active.id);
    // Start from what's on screen, which may still be a previous drop that hasn't settled.
    if (kind === "card" || kind === "list") setDrag({ kind, id, columns });
  }

  // Moving a card into another list happens during the drag, so the target list makes room.
  function onDragOver({ active, over }: DragOverEvent) {
    if (!over) return;
    const activeId = parseId(active.id);
    if (activeId.kind !== "card") return;
    const target = parseId(over.id);
    setDrag((d) => {
      if (!d) return d;
      const from = listOfCard(d.columns, activeId.id);
      const to = target.kind === "card" ? listOfCard(d.columns, target.id) : target.id;
      if (!from || !to || from === to || !d.columns.cards[to]) return d;
      const toCards = [...d.columns.cards[to]];
      const index = target.kind === "card" ? toCards.indexOf(target.id) : toCards.length;
      toCards.splice(index, 0, activeId.id);
      movedToNewList.current = true;
      return {
        ...d,
        columns: {
          ...d.columns,
          cards: {
            ...d.columns.cards,
            [from]: d.columns.cards[from].filter((c) => c !== activeId.id),
            [to]: toCards,
          },
        },
      };
    });
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    const current = drag;
    setDrag(null);
    if (!current || !over) return;
    const target = parseId(over.id);

    if (current.kind === "list") {
      const order = current.columns.listIds;
      const from = order.indexOf(current.id);
      const to = target.kind === "list" ? order.indexOf(target.id) : -1;
      if (to === -1 || from === to) return;
      const listIds = arrayMove(order, from, to);
      const { beforeId, afterId } = neighbors(listIds, current.id);
      holdUntilSettled(
        { ...current.columns, listIds },
        moveList({
          variables: { id: current.id, beforeId, afterId },
          optimisticResponse: optimisticMoveList(board, current.id, beforeId, afterId),
        }),
      );
      return;
    }

    const cardId = parseId(active.id).id;
    const listId = listOfCard(current.columns, cardId);
    if (!listId) return;
    let ids = current.columns.cards[listId];
    if (target.kind === "card" && target.id !== cardId && ids.includes(target.id)) {
      ids = arrayMove(ids, ids.indexOf(cardId), ids.indexOf(target.id));
    }
    const { beforeId, afterId } = neighbors(ids, cardId);
    const original = board.lists.find((l) => l.cards.some((c) => c.id === cardId));
    const unchanged =
      original?.id === listId &&
      JSON.stringify(
        neighbors(
          original.cards.map((c) => c.id),
          cardId,
        ),
      ) === JSON.stringify({ beforeId, afterId });
    if (unchanged) return;
    holdUntilSettled(
      { ...current.columns, cards: { ...current.columns.cards, [listId]: ids } },
      moveCard({
        variables: { id: cardId, toListId: listId, beforeId, afterId },
        optimisticResponse: optimisticMoveCard(board, cardId, listId, beforeId, afterId),
      }),
    );
  }

  const activeCard = drag?.kind === "card" ? cardsById.get(drag.id) : undefined;
  const activeList = drag?.kind === "list" ? listsById.get(drag.id) : undefined;
  // The open card as last seen. If someone else archives, moves or deletes it, the dialog stays
  // (marked as gone) instead of vanishing with whatever was being typed.
  const liveOpenCard = openCardId ? cardsById.get(openCardId) : undefined;
  const [lastOpenCard, setLastOpenCard] = useState<BoardCard | undefined>(liveOpenCard);
  if (liveOpenCard && liveOpenCard !== lastOpenCard) setLastOpenCard(liveOpenCard);
  const openCard = liveOpenCard ?? (lastOpenCard?.id === openCardId ? lastOpenCard : undefined);

  return (
    <Box
      sx={{
        flexGrow: 1,
        minHeight: 0,
        display: "flex",
        flexDirection: "column",
        bgcolor: board.background,
      }}
    >
      <BoardHeader board={board} viewers={viewers} onSearch={openSearch} />
      <WeekBanner board={board} />
      <DndContext
        sensors={sensors}
        collisionDetection={collisionDetection}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDragEnd={onDragEnd}
        onDragCancel={() => setDrag(null)}
      >
        <Stack
          direction="row"
          spacing={1.5}
          sx={{
            flexGrow: 1,
            minHeight: 0,
            overflowX: "auto",
            p: 1.5,
            alignItems: "flex-start",
            // Phones snap to one list per swipe; snapping is off while dragging so auto-scroll works.
            scrollSnapType: { xs: drag ? "none" : "x mandatory", sm: "none" },
            WebkitOverflowScrolling: "touch",
          }}
        >
          <SortableContext
            items={columns.listIds.map((id) => `list:${id}`)}
            strategy={horizontalListSortingStrategy}
          >
            {columns.listIds.map((id) => {
              const list = listsById.get(id);
              return list ? (
                <ListColumn
                  key={id}
                  list={list}
                  cardIds={columns.cards[id] ?? []}
                  cardsById={cardsById}
                  accent={accent}
                  boardId={board.id}
                  lists={board.lists}
                  tags={board.tags}
                  onOpenCard={setOpenCardId}
                  onAddCard={openNewCard}
                  showCount={showCardCounts}
                  tint={tint}
                  highlightCardId={
                    highlightCardId && columns.cards[id]?.includes(highlightCardId)
                      ? highlightCardId
                      : undefined
                  }
                  onHighlightDone={clearHighlight}
                />
              ) : null;
            })}
          </SortableContext>
          <Box sx={listWidthSx}>
            <InlineAdd
              variant="dark"
              onLightBoard={isLightColor(board.background)}
              label="Add List"
              placeholder="Enter list title"
              submitLabel="Add List"
              onAdd={(title) =>
                createList({ variables: { boardId: board.id, title, color: newListColor } })
                  // The next list starts on the next default color.
                  .then(() => setPickedListColor(null))
                  .catch((err) => {
                    notify(errorMessage(err));
                    throw err; // keeps the composer open to retry
                  })
              }
            >
              <ColorSwatches
                colors={LIST_COLORS}
                value={newListColor}
                onChange={setPickedListColor}
                checkColor="text.primary"
              />
            </InlineAdd>
          </Box>
        </Stack>
        <DragOverlay>
          {activeCard ? (
            // The overlay is sized to the dragged card, so fill it.
            <Box sx={{ width: "100%" }}>
              <CardFace card={activeCard} accent={accent} dragging />
            </Box>
          ) : activeList ? (
            <ListOverlay list={activeList} />
          ) : null}
        </DragOverlay>
      </DndContext>
      {/* Before the card dialog, so a card opened from the results shows on top of them. */}
      {searchQuery !== null && (
        <CardSearchDialog
          board={board}
          initialQuery={searchQuery}
          onOpenCard={setOpenCardId}
          onShowCard={showCard}
          onClose={() => setSearchQuery(null)}
        />
      )}
      {openCard && (
        <CardDialog
          key={openCard.id}
          card={openCard}
          gone={!liveOpenCard}
          members={board.members}
          tags={board.tags}
          moveFrom={{
            boardId: board.id,
            listTitle: board.lists.find((l) => l.id === openCard.listId)?.title ?? "",
          }}
          onClose={closeCard}
        />
      )}
      {newCardList && (
        <CardDialog
          newInList={newCardList}
          members={board.members}
          tags={board.tags}
          onClose={() => setNewCardList(null)}
        />
      )}
    </Box>
  );
}
