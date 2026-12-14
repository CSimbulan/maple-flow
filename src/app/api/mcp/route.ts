import { after } from "next/server";
import { createMcpRequestHandler } from "@/server/mcp/server";

/**
 * Maple Flow's MCP server, for Claude Code and other agents. Every request needs an API token
 * (Authorization: Bearer mf_…). Live updates go out after the response, like /api/graphql.
 */
const handle = createMcpRequestHandler({ runAfterResponse: (task) => after(task) });

export { handle as GET, handle as POST, handle as DELETE };
