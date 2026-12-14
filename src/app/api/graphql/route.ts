import { after } from "next/server";
import { auth } from "@/server/auth/config";
import { createGraphQLServer } from "@/server/graphql/yoga";

const yoga = createGraphQLServer({
  endpoint: "/api/graphql",
  getUserId: async () => (await auth())?.user?.id ?? null,
  // Live updates go out after the response, without delaying it; Vercel keeps the function
  // running until they're sent.
  runAfterResponse: (task) => after(task),
});

async function handle(request: Request) {
  return yoga.handleRequest(request, {});
}

export { handle as GET, handle as POST, handle as OPTIONS };
