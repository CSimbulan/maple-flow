import { execute, parse, validate, type DocumentNode, type GraphQLError } from "graphql";
import type { TokenCaller } from "../auth/api-tokens";
import { connectDb } from "../db/connect";
import { createContext } from "../graphql/context";
import type { RunAfterResponse } from "../graphql/live";
import { schema } from "../graphql/schema";
import { tokenOperationError } from "../graphql/token-rules";
import { publishBoardChanges } from "../realtime/publish";

/** A problem to report to the agent as the tool's answer (not a server error). */
export class ToolError extends Error {}

const documents = new Map<string, DocumentNode>();

/** The operation, parsed and checked against the schema once per server. */
function document(source: string): DocumentNode {
  let doc = documents.get(source);
  if (!doc) {
    doc = parse(source);
    const errors = validate(schema, doc);
    if (errors.length > 0) throw new Error(`Invalid MCP operation: ${errors[0].message}`);
    documents.set(source, doc);
  }
  return doc;
}

const message = (error: GraphQLError) =>
  error.extensions?.code === "INTERNAL_SERVER_ERROR" || !error.extensions?.code
    ? "Something went wrong on the server."
    : error.message;

/**
 * Runs GraphQL operations as a token's user, exactly as the API would: the same permissions,
 * scope, token rules, validation and activity log. After a mutation, the boards it touched get
 * a live update (with no origin, so every open browser refetches, the user's own included).
 */
export function graphqlRunner(caller: TokenCaller, runAfterResponse: RunAfterResponse) {
  return async function run<T>(source: string, variables: Record<string, unknown> = {}) {
    await connectDb();
    const doc = document(source);
    const ctx = createContext(caller.userId, { access: caller.access, via: caller.via });
    const refused = tokenOperationError(doc, undefined, ctx);
    if (refused) throw new ToolError(refused.message);
    const result = await execute({
      schema,
      document: doc,
      variableValues: variables,
      contextValue: ctx,
    });
    const isMutation = doc.definitions.some(
      (d) => d.kind === "OperationDefinition" && d.operation === "mutation",
    );
    if (isMutation && ctx.changedBoards.size > 0) {
      const boardIds = [...ctx.changedBoards];
      runAfterResponse(() => publishBoardChanges(boardIds, null));
    }
    if (result.errors?.length) {
      const [first] = result.errors;
      if (first.extensions?.code === undefined) console.error("MCP operation failed:", first);
      throw new ToolError(message(first));
    }
    return result.data as T;
  };
}

export type RunGraphQL = ReturnType<typeof graphqlRunner>;
