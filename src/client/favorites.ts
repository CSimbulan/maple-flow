"use client";

import { useApolloClient, useMutation } from "@apollo/client/react";
import { errorMessage, useNotify } from "./notify";
import { SetBoardFavoriteMutation, SetWorkspaceFavoriteMutation } from "./operations";

type Starrable = { id: string; viewerFavorite: boolean };

/**
 * Flip an item's star in the cache right away (so every star for it updates at once), run the
 * mutation, and put the star back if it fails. The mutation's response also brings the viewer's
 * new favorites lists for the sidebar and home page.
 */
function useToggle(
  typename: "Board" | "Workspace",
  run: (id: string, favorite: boolean) => Promise<unknown>,
) {
  const client = useApolloClient();
  const notify = useNotify();
  return async (item: Starrable) => {
    const favorite = !item.viewerFavorite;
    const cacheId = client.cache.identify({ __typename: typename, id: item.id });
    const set = (value: boolean) =>
      client.cache.modify({ id: cacheId, fields: { viewerFavorite: () => value } });
    set(favorite);
    try {
      await run(item.id, favorite);
    } catch (err) {
      set(!favorite);
      notify(errorMessage(err));
    }
  };
}

/** Returns a function that stars an unstarred board, or unstars a starred one. */
export function useToggleBoardFavorite() {
  const [mutate] = useMutation(SetBoardFavoriteMutation);
  return useToggle("Board", (boardId, favorite) => mutate({ variables: { boardId, favorite } }));
}

/** Returns a function that stars an unstarred workspace, or unstars a starred one. */
export function useToggleWorkspaceFavorite() {
  const [mutate] = useMutation(SetWorkspaceFavoriteMutation);
  return useToggle("Workspace", (workspaceId, favorite) =>
    mutate({ variables: { workspaceId, favorite } }),
  );
}

/** "Add to Favorites" or "Remove from Favorites", for buttons and menu items. */
export const favoriteLabel = (favorite: boolean) =>
  favorite ? "Remove from Favorites" : "Add to Favorites";
