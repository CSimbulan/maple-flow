"use client";

import { useApolloClient } from "@apollo/client/react";
import { getOperationAST, type DocumentNode } from "graphql";
import { useEffect, useMemo, useRef, useState } from "react";
import { boardChannelName } from "@/lib/realtime";
import {
  ArchivedCardsQuery,
  ArchivedListsQuery,
  BoardDetailQuery,
  CardFeedQuery,
} from "../operations";
import { tabId } from "./client-id";
import { mutationsInFlight, mutationsStarted } from "./mutation-tracker";
import { useRealtime } from "./realtime-context";
import { createRefetchScheduler } from "./refetch-scheduler";
import { connectAbly, connectLocal, type LiveConnection } from "./transports";

const nameOf = (doc: DocumentNode) => getOperationAST(doc)?.name?.value ?? "";

/** What a board page shows that someone else can change: refetched on their changes. */
const BOARD_QUERIES = new Set(
  [BoardDetailQuery, CardFeedQuery, ArchivedCardsQuery, ArchivedListsQuery].map(nameOf),
);

/**
 * Keeps an open board up to date with other people's changes, and (with Show Viewers on) shows
 * this user as present. Returns the ids of the other people present on the board: empty while
 * Show Viewers is off. `isBusy` says a drag or drop is under way, which refetches wait out.
 */
export function useLiveBoard({
  boardId,
  showViewers,
  isBusy,
}: {
  boardId: string;
  showViewers: boolean;
  isBusy: () => boolean;
}): string[] {
  const { mode, namespace, userId } = useRealtime();
  const client = useApolloClient();
  const [presentIds, setPresentIds] = useState<string[]>([]);
  const isBusyRef = useRef(isBusy);
  const showViewersRef = useRef(showViewers);
  const connection = useRef<LiveConnection | null>(null);

  useEffect(() => {
    isBusyRef.current = isBusy;
  }, [isBusy]);

  useEffect(() => {
    if (mode === "off") return;
    const scheduler = createRefetchScheduler({
      // Only what's on screen ("active"), so nothing warns about queries that aren't.
      run: () =>
        client.refetchQueries({
          include: "active",
          onQueryUpdated: (query) => BOARD_QUERIES.has(query.queryName ?? ""),
        }),
      isBusy: () => isBusyRef.current() || mutationsInFlight() > 0,
      changeCount: mutationsStarted,
    });
    const handlers = {
      onChanged: (origin: string | null) => {
        if (origin !== tabId()) scheduler.request();
      },
      onReconnected: () => scheduler.request(),
      onPresence: setPresentIds,
    };
    const live =
      mode === "ably"
        ? connectAbly(
            boardId,
            boardChannelName(namespace, boardId),
            showViewersRef.current,
            handlers,
          )
        : connectLocal(boardId, showViewersRef.current, handlers);
    connection.current = live;
    return () => {
      scheduler.dispose();
      live.close();
      connection.current = null;
      setPresentIds([]);
    };
  }, [mode, namespace, boardId, client]);

  useEffect(() => {
    showViewersRef.current = showViewers;
    connection.current?.setPresent(showViewers);
  }, [showViewers]);

  return useMemo(
    () => (showViewers ? [...new Set(presentIds)].filter((id) => id !== userId) : []),
    [showViewers, presentIds, userId],
  );
}
