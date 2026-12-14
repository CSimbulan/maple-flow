import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

// API tokens end to end: create a token on the Account page, use it through the MCP server the
// way Claude Code would, and watch the open board follow the agent's changes live.

const cardsIn = (page: Page, list: string) =>
  page.getByLabel(`List ${list}`, { exact: true }).getByTestId("card");

/** Sign in as a new user with the dev login and create a board in their General project. */
async function newBoard(page: Page, title: string) {
  await page.goto("/signin");
  await page.getByLabel("Dev Email").fill(`agent-${Date.now()}@example.test`);
  await page.getByRole("button", { name: "Sign In (Dev)" }).click();
  await expect(page).toHaveURL(/\/home$/);
  await page
    .getByRole("main")
    .getByRole("link", { name: /Personal/ })
    .click();
  await page
    .getByRole("main")
    .getByRole("link", { name: /General/ })
    .click();
  await expect(page).toHaveURL(/\/w\/[0-9a-f]{24}\/p\/[0-9a-f]{24}$/);
  await page.getByText("Create New Board").click();
  await page.getByLabel("Board Title").fill(title);
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page).toHaveURL(/\/b\/[0-9a-f]{24}$/);
}

let nextId = 1;

/** One JSON-RPC call to the MCP server, with only the token (no session cookie). */
async function mcpCall(request: APIRequestContext, token: string, method: string, params: object) {
  const response = await request.post("/api/mcp", {
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2025-06-18",
    },
    data: { jsonrpc: "2.0", id: nextId++, method, params },
  });
  return response;
}

/** Call a tool and return its JSON result; fails the test if the tool reported an error. */
async function callTool(
  request: APIRequestContext,
  token: string,
  name: string,
  args: Record<string, unknown>,
) {
  const response = await mcpCall(request, token, "tools/call", { name, arguments: args });
  expect(response.status()).toBe(200);
  const body = await response.text();
  // Streamable HTTP answers with JSON or with one Server-Sent Event carrying the JSON.
  const json = body.trimStart().startsWith("{")
    ? body
    : body
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5))
        .join("");
  const { result } = JSON.parse(json) as {
    result: { isError?: boolean; content: { type: string; text: string }[] };
  };
  expect(result.isError, result.content[0]?.text).toBeFalsy();
  return JSON.parse(result.content[0].text) as Record<string, unknown>;
}

test("an API token lets an agent change a board while someone watches", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  await newBoard(page, "Agent board");
  const boardUrl = page.url();

  // Create a token for this board only, with its changes labelled.
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/account");
  await page.getByRole("button", { name: "Create Token" }).click();
  const dialog = page.getByRole("dialog", { name: "Create API Token" });
  await dialog.getByLabel("Name").fill("E2E agent");
  await dialog.getByRole("combobox", { name: "Access" }).click();
  await page.getByRole("option", { name: "One Board" }).click();
  await dialog.getByRole("combobox", { name: "Board", exact: true }).click();
  await page.getByRole("option", { name: "Agent board (General)" }).click();
  await dialog.getByLabel("Label changes made with this token").check();
  await dialog.getByRole("button", { name: "Create", exact: true }).click();

  const created = page.getByRole("dialog", { name: "Token Created" });
  await created.getByRole("button", { name: "Copy Token" }).click();
  await expect(created.getByRole("button", { name: "Copied" })).toBeVisible();
  const token = await page.evaluate(() => navigator.clipboard.readText());
  expect(token).toMatch(/^mf_[\w-]{43}$/);
  // The token itself is never on the page, only its first characters.
  await expect(created).not.toContainText(token);
  await created.getByRole("button", { name: "Done" }).click();
  await expect(page.getByText("Board: Agent board")).toBeVisible();

  // Back on the board, the agent adds a card and moves it; the page follows without a reload.
  await page.goto(boardUrl);
  await expect(page.getByLabel("List To do", { exact: true })).toBeVisible();

  const { created: cardId } = await callTool(request, token, "create_card", {
    list: "todo",
    title: "Written by the agent",
    assignees: ["me"],
  });
  // The card shows its assignee's avatar too, so find it by its label rather than its text.
  const card = (list: string) =>
    page
      .getByLabel(`List ${list}`, { exact: true })
      .getByLabel("Card Written by the agent", { exact: true });
  await expect(card("To do")).toBeVisible();

  await callTool(request, token, "move_card", { card: cardId, list: "Doing" });
  await expect(card("Doing")).toBeVisible();
  await expect(cardsIn(page, "To do")).toHaveCount(0);

  await callTool(request, token, "add_comment", {
    card: cardId,
    text: "Started on this.",
  });
  await page.getByLabel("Card Written by the agent", { exact: true }).click();
  await expect(page.getByText("Started on this.")).toBeVisible();
  await expect(page.getByText(/via E2E agent/).first()).toBeVisible();
  await page.keyboard.press("Escape");

  // Deleting the token on the Account page stops it straight away.
  await page.goto("/account");
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Delete Token" })
    .getByRole("button", { name: "Delete" })
    .click();
  await expect(page.getByText("Board: Agent board")).toHaveCount(0);
  const refused = await mcpCall(request, token, "tools/list", {});
  expect(refused.status()).toBe(401);
});
