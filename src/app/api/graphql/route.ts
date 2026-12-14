import { after } from "next/server";
import { tokenCallerFor } from "@/server/auth/api-tokens";
import { auth } from "@/server/auth/config";
import { createGraphQLServer } from "@/server/graphql/yoga";

const yoga = createGraphQLServer({
  endpoint: "/api/graphql",
  getUserId: async () => (await auth())?.user?.id ?? null,
  // Live updates go out after the response, without delaying it; Vercel keeps the function
  // running until they're sent.
  runAfterResponse: (task) => after(task),
});

/**
 * The app's own requests sign in with the session cookie. Scripts and agents send an API token
 * instead (`Authorization: Bearer mf_…`); a wrong or overused one is refused here, without
 * falling back to the cookie.
 */
async function handle(request: Request) {
  const token = await tokenCallerFor(request);
  if (token && "response" in token) return token.response;
  return yoga.handleRequest(request, token ? { caller: token.caller } : {});
}

export { handle as GET, handle as POST, handle as OPTIONS };
