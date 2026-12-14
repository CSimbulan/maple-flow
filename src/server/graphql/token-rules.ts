import {
  getOperationAST,
  Kind,
  type DocumentNode,
  type GraphQLError,
  type SelectionSetNode,
} from "graphql";
import type { Plugin } from "graphql-yoga";
import type { Context } from "./context";
import { forbidden } from "./errors";
import { isScoped } from "./token-scope";

// Which root fields API tokens may use. Tokens work on boards, lists, cards, tags and comments;
// workspace and project administration, sharing and personal settings stay in the app.
// Every Query and Mutation field must be in one of these sets (a test checks), so a new field is
// refused to tokens until someone decides otherwise.

/** Mutations any token may call. */
export const TOKEN_MUTATIONS = new Set([
  "addComment",
  "archiveCard",
  "archiveList",
  "createBoard",
  "createCard",
  "createList",
  "createTag",
  "deleteBoard",
  "deleteCard",
  "deleteComment",
  "deleteList",
  "deleteTag",
  "importCards",
  "moveAllCards",
  "moveCard",
  "moveCardsToBoard",
  "moveList",
  "renameList",
  "restoreBoard",
  "restoreCard",
  "restoreList",
  "setListDone",
  "setWeeklyRefresh",
  "sortList",
  "startNextWeek",
  "updateBoard",
  "updateCard",
  "updateComment",
  "updateListColor",
  "updateTag",
]);

/**
 * Mutations no token may call: workspace and project admin, sharing, saved board templates
 * (tokens can use them in createBoard), personal settings.
 */
export const APP_ONLY_MUTATIONS = new Set([
  "addBoardMember",
  "addWorkspaceMember",
  "createProject",
  "createWorkspace",
  "deleteBoardTemplate",
  "deleteProject",
  "deleteWorkspace",
  "moveProject",
  "removeBoardMember",
  "removeWorkspaceMember",
  "renameBoardTemplate",
  "renameProject",
  "renameWorkspace",
  "saveBoardTemplate",
  "setBoardFavorite",
  "setStartPage",
  "setWorkspaceFavorite",
  "transferWorkspaceOwnership",
]);

/** Queries a project or board token may use (their results are limited to its scope). */
export const SCOPED_TOKEN_QUERIES = new Set([
  "assignedCards",
  "board",
  "card",
  "me",
  "moveTargets",
  "project",
  "recentBoards",
  "sharedBoards",
]);

/** Queries about the whole account, for app requests and All My Boards tokens only. */
export const ACCOUNT_QUERIES = new Set([
  "assignedCardCount",
  "myActivity",
  "workspace",
  "workspaces",
]);

/** The names of an operation's root fields, through fragments. */
function rootFields(document: DocumentNode, selectionSet: SelectionSetNode): string[] {
  return selectionSet.selections.flatMap((selection) => {
    if (selection.kind === Kind.FIELD) return [selection.name.value];
    if (selection.kind === Kind.INLINE_FRAGMENT) {
      return rootFields(document, selection.selectionSet);
    }
    const fragment = document.definitions.find(
      (d) => d.kind === Kind.FRAGMENT_DEFINITION && d.name.value === selection.name.value,
    );
    return fragment?.kind === Kind.FRAGMENT_DEFINITION
      ? rootFields(document, fragment.selectionSet)
      : [];
  });
}

/** Why a token request can't run this operation, or null if it can (or isn't a token request). */
export function tokenOperationError(
  document: DocumentNode,
  operationName: string | null | undefined,
  ctx: Context,
): GraphQLError | null {
  if (!ctx.access) return null;
  const operation = getOperationAST(document, operationName ?? undefined);
  if (!operation) return null; // Left to validation.
  if (operation.operation === "subscription") return forbidden("API tokens can't subscribe");
  for (const name of rootFields(document, operation.selectionSet)) {
    if (name.startsWith("__")) continue; // Introspection.
    if (operation.operation === "mutation" && !TOKEN_MUTATIONS.has(name)) {
      return forbidden(`API tokens can't use ${name}. Do that in Maple Flow itself.`);
    }
    if (operation.operation === "query" && isScoped(ctx) && !SCOPED_TOKEN_QUERIES.has(name)) {
      return forbidden(
        `This token only reaches one ${ctx.access.kind}, so it can't use ${name}. ` +
          "Use a token for all your boards.",
      );
    }
  }
  return null;
}

/** Refuses operations tokens may not run (see tokenOperationError), before they execute. */
export function tokenRulesPlugin(): Plugin<Context> {
  return {
    onExecute({ args, setResultAndStopExecution }) {
      const error = tokenOperationError(args.document, args.operationName, args.contextValue);
      if (error) setResultAndStopExecution({ errors: [error] });
    },
  };
}
