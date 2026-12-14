import { createMcpHandler, McpServer, type AuthInfo } from "@modelcontextprotocol/server";
import { z } from "zod";
import { tokenCallerFor, type TokenCaller } from "../auth/api-tokens";
import type { RunAfterResponse } from "../graphql/live";
import { graphqlRunner } from "./execute";
import { registerTools } from "./tools";

// The MCP server at /api/mcp: Maple Flow's boards as tools for Claude Code and other agents.
// Stateless Streamable HTTP (the SDK's own fetch handler): every request carries an API token
// and gets a fresh server whose tools act as that token's user. Framework-free; the route plugs
// in Next's after() so live updates go out once the response has.

export const MCP_INSTRUCTIONS = `Maple Flow is a Trello-style app: boards hold lists (columns, left to right, such as "To Do", "Doing" and "Done"), and lists hold cards (top to bottom).

- Start with get_board (or list_boards to see which boards this token reaches). It returns ids for lists, cards and people.
- Boards, lists, tags and people can be given by name or id; names ignore case and spacing ("todo" finds "To Do"). Cards and comments need their ids.
- You act as the person who made this token; "me" means them. Only people who can open a board can be assigned to its cards.
- Lists marked done hold finished cards. Moving a card to another list is recorded in its activity, and everyone with the board open sees changes live.
- Workspace and project settings, sharing and members can only be changed in Maple Flow itself.`;

/** The token's caller, which handle() put in the request's auth info. */
function callerOf(authInfo: AuthInfo | undefined): TokenCaller {
  const caller = authInfo?.extra?.caller as TokenCaller | undefined;
  if (!caller) throw new Error("MCP request without a verified token");
  return caller;
}

function registerPrompts(server: McpServer) {
  server.registerPrompt(
    "work_board",
    {
      title: "Work Through a Board",
      description:
        "Take the cards waiting in one list, move each to the in-progress list as you start it, " +
        "do the work, comment on what you did and move it to the done list.",
      argsSchema: z.object({
        board: z
          .string()
          .optional()
          .describe("Board title or id (optional for a one-board token)."),
        from: z.string().optional().describe('Where the waiting cards are. Default "To Do".'),
        doing: z.string().optional().describe('The in-progress list. Default "Doing".'),
        done: z.string().optional().describe('The finished list. Default "Done".'),
      }),
    },
    ({ board, from = "To Do", doing = "Doing", done = "Done" }) => ({
      messages: [
        {
          role: "user" as const,
          content: {
            type: "text" as const,
            text: [
              `Work through the cards on the Maple Flow board${board ? ` "${board}"` : ""} using the maple-flow tools.`,
              "",
              `1. Read the board with get_board (include descriptions for the "${from}" list) and show me the cards in "${from}", top to bottom. Wait for me to confirm which to do.`,
              `2. For each card, in order: move it to "${doing}" and assign me (update_card with addAssignees ["me"]) before starting.`,
              "3. Do the work the card describes. Read it in full with get_card first. If it's unclear, ask me instead of guessing.",
              `4. When it's done, add a comment saying what you changed and anything left to check, then move it to "${done}".`,
              `5. If you can't finish a card, comment why and leave it in "${doing}".`,
            ].join("\n"),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "capture_ideas",
    {
      title: "Capture Ideas as Cards",
      description:
        "For the rest of the conversation, turn every follow-up you suggest into a card on a " +
        "board.",
      argsSchema: z.object({
        board: z
          .string()
          .optional()
          .describe("Board title or id (optional for a one-board token)."),
        list: z.string().optional().describe('The list to add cards to. Default "To Do".'),
      }),
    },
    ({ board, list = "To Do" }) => ({
      messages: [
        {
          role: "user" as const,
          content: {
            type: "text" as const,
            text: [
              `For the rest of this conversation, whenever you suggest follow-up work (a fix, an improvement, a test to add, something left undone), also create a card for it with the maple-flow create_card tool${board ? ` on the board "${board}"` : ""}, in the list "${list}".`,
              "",
              "- Title: short and specific, starting with a verb.",
              "- Description: what and why, with the files, commands or links needed to pick it up later without this conversation.",
              "- Use the board's existing tags when one fits (get_board lists them); don't create new tags.",
              "- Check search_cards first so you don't add a card that already exists.",
              "- Tell me which cards you added.",
            ].join("\n"),
          },
        },
      ],
    }),
  );
}

const unauthorized = () =>
  new Response(
    JSON.stringify({
      error: "Send an API token: Authorization: Bearer mf_… (create one on your Account page).",
    }),
    {
      status: 401,
      headers: {
        "content-type": "application/json",
        "www-authenticate": 'Bearer realm="Maple Flow"',
      },
    },
  );

/** The /api/mcp request handler. Every request needs an API token. */
export function createMcpRequestHandler(options: { runAfterResponse: RunAfterResponse }) {
  const mcp = createMcpHandler(({ authInfo }) => {
    const caller = callerOf(authInfo);
    const server = new McpServer(
      { name: "maple-flow", title: "Maple Flow", version: "1.0.0" },
      { instructions: MCP_INSTRUCTIONS },
    );
    registerTools(server, graphqlRunner(caller, options.runAfterResponse), caller);
    registerPrompts(server);
    return server;
  });

  return async function handle(request: Request): Promise<Response> {
    const token = await tokenCallerFor(request);
    if (!token) return unauthorized();
    if ("response" in token) return token.response;
    const { caller } = token;
    return mcp.fetch(request, {
      authInfo: { token: caller.tokenId, clientId: caller.tokenId, scopes: [], extra: { caller } },
    });
  };
}
