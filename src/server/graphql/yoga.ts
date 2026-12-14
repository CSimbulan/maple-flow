import { createYoga } from "graphql-yoga";
import { CLIENT_ID_HEADER, validClientId } from "../../lib/realtime";
import { connectDb } from "../db/connect";
import { createContext } from "./context";
import { liveUpdatesPlugin, type RunAfterResponse } from "./live";
import { schema } from "./schema";

/**
 * Framework-agnostic Yoga server. `getUserId` resolves the caller from the request,
 * so the same server can move to a standalone Node process later. `runAfterResponse` sends
 * live updates once a mutation's response is on its way; by default they're sent straight
 * away without waiting (fine for a long-running server, not for serverless functions).
 */
export function createGraphQLServer(options: {
  endpoint: string;
  getUserId: (request: Request) => Promise<string | null>;
  runAfterResponse?: RunAfterResponse;
}) {
  return createYoga({
    schema,
    graphqlEndpoint: options.endpoint,
    graphiql: process.env.NODE_ENV !== "production",
    fetchAPI: { Response },
    plugins: [liveUpdatesPlugin(options.runAfterResponse ?? ((task) => void task()))],
    context: async ({ request }) => {
      await connectDb();
      return createContext(await options.getUserId(request), {
        origin: validClientId(request.headers.get(CLIENT_ID_HEADER)),
      });
    },
  });
}
