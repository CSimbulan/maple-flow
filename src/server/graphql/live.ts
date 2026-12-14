import { getOperationAST } from "graphql";
import type { Plugin } from "graphql-yoga";
import { publishBoardChanges } from "../realtime/publish";
import type { Context } from "./context";

/** Runs a task once the response is on its way (Next's `after` on Vercel). */
export type RunAfterResponse = (task: () => Promise<void>) => void;

/**
 * After every mutation, tell the viewers of the boards it changed (ctx.changedBoards, filled
 * by the access checks) to refetch. Queries publish nothing.
 */
export function liveUpdatesPlugin(runAfterResponse: RunAfterResponse): Plugin<Context> {
  return {
    onExecute({ args }) {
      const operation = getOperationAST(args.document, args.operationName ?? undefined);
      if (operation?.operation !== "mutation") return;
      const ctx = args.contextValue;
      return {
        onExecuteDone() {
          const boardIds = [...ctx.changedBoards];
          if (boardIds.length > 0) {
            runAfterResponse(() => publishBoardChanges(boardIds, ctx.origin));
          }
        },
      };
    },
  };
}
