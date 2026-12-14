import { createYoga } from "graphql-yoga";
import { CLIENT_ID_HEADER, validClientId } from "../../lib/realtime";
import { connectDb } from "../db/connect";
import type { TokenAccess } from "../db/models";
import { createContext } from "./context";
import { liveUpdatesPlugin, type RunAfterResponse } from "./live";
import { schema } from "./schema";
import { tokenRulesPlugin } from "./token-rules";

/** Who a request acts as when it came with an API token (see auth/api-tokens.ts). */
export type Caller = { userId: string; access: TokenAccess; via: string | null };

/**
 * Framework-agnostic Yoga server. `getUserId` resolves the caller from the request (the app's
 * session), unless the route passes a token's `caller` in the server context. That way the same
 * server can move to a standalone Node process later. `runAfterResponse` sends live updates
 * once a mutation's response is on its way; by default they're sent straight away without
 * waiting (fine for a long-running server, not for serverless functions).
 */
export function createGraphQLServer(options: {
  endpoint: string;
  getUserId: (request: Request) => Promise<string | null>;
  runAfterResponse?: RunAfterResponse;
}) {
  return createYoga<{ caller?: Caller }>({
    schema,
    graphqlEndpoint: options.endpoint,
    graphiql: process.env.NODE_ENV !== "production",
    fetchAPI: { Response },
    plugins: [
      tokenRulesPlugin(),
      liveUpdatesPlugin(options.runAfterResponse ?? ((task) => void task())),
    ],
    context: async ({ request, caller }) => {
      await connectDb();
      const origin = validClientId(request.headers.get(CLIENT_ID_HEADER));
      if (caller) {
        return createContext(caller.userId, { origin, access: caller.access, via: caller.via });
      }
      return createContext(await options.getUserId(request), { origin });
    },
  });
}
