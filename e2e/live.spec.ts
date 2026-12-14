import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";

// Live updates through the dev server's built-in stand-in for Ably: two people on one board see
// each other's changes, and (with Show Viewers on) each other, without reloading.

/** Sign in with the dev login in a browser of its own. */
async function signIn(browser: Browser, email: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto("/signin");
  await page.getByLabel("Dev Email").fill(email);
  await page.getByRole("button", { name: "Sign In (Dev)" }).click();
  await expect(page).toHaveURL(/\/home$/);
  return page;
}

/** Drag `from` onto the middle of `to`, the way a person would. */
async function drag(page: Page, from: Locator, to: Locator) {
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 10, a.y + a.height / 2 + 10, { steps: 5 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 15 });
  await page.waitForTimeout(150);
  await page.mouse.up();
}

const cardsIn = (page: Page, list: string) =>
  page.getByLabel(`List ${list}`, { exact: true }).getByTestId("card");

test("two people on a board see each other's changes and each other", async ({ browser }) => {
  // Two people means the dev server compiles more pages on first open than other tests do.
  test.setTimeout(120_000);
  const stamp = Date.now();
  const bobEmail = `bob-${stamp}@example.test`;
  // Bob signs in once first: only people who have can be invited.
  const bob = await signIn(browser, bobEmail);
  const ann = await signIn(browser, `ann-${stamp}@example.test`);

  // Ann makes a board and invites Bob as a guest.
  await ann
    .getByRole("main")
    .getByRole("link", { name: /Personal/ })
    .click();
  await ann
    .getByRole("main")
    .getByRole("link", { name: /General/ })
    .click();
  await ann.getByText("Create New Board").click();
  await ann.getByLabel("Board Title").fill("Live board");
  await ann.getByRole("button", { name: "Create" }).click();
  await expect(ann).toHaveURL(/\/b\/[0-9a-f]{24}$/);
  await ann.getByRole("button", { name: "Share", exact: true }).click();
  await ann.getByLabel("Invite Guest by Email").fill(bobEmail);
  await ann.getByRole("button", { name: "Add", exact: true }).click();
  await expect(ann.getByText(`Invited ${bobEmail} as a guest`)).toBeVisible();
  await ann.getByRole("button", { name: "Exit" }).click();

  await bob.goto(ann.url());
  await expect(bob.getByLabel("List To do", { exact: true })).toBeVisible();

  // Ann adds a card: it shows up for Bob without a reload.
  const todo = ann.getByLabel("List To do", { exact: true });
  await todo.getByRole("button", { name: "Add Card" }).click();
  await ann.getByLabel("Card title").fill("Shared card");
  await ann.keyboard.press("Enter");
  await expect(cardsIn(bob, "To do")).toHaveText(["Shared card"]);

  // Bob drags it to Doing: it moves for Ann too.
  await drag(
    bob,
    bob.getByLabel("Drag card Shared card", { exact: true }),
    bob.getByLabel("List Doing", { exact: true }),
  );
  await expect(cardsIn(bob, "Doing")).toHaveText(["Shared card"]);
  await expect(cardsIn(ann, "Doing")).toHaveText(["Shared card"]);
  await expect(cardsIn(ann, "To do")).toHaveCount(0);

  // Nobody is shown as viewing until someone turns Show Viewers on, for everyone.
  await expect(ann.getByRole("group", { name: "Viewing Now" })).toHaveCount(0);
  await ann.getByRole("button", { name: "Board menu" }).click();
  await ann.getByRole("menuitemcheckbox", { name: /Show Viewers/ }).click();
  await ann.keyboard.press("Escape");
  await expect(ann.getByRole("group", { name: "Viewing Now" })).toBeVisible();
  await expect(bob.getByRole("group", { name: "Viewing Now" })).toBeVisible();
  await bob.getByRole("button", { name: "Board menu" }).click();
  await expect(bob.getByRole("menuitemcheckbox", { name: /Show Viewers/ })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await bob.keyboard.press("Escape");

  // When Bob leaves the board, Ann no longer sees him there.
  await bob.goto("/home");
  await expect(ann.getByRole("group", { name: "Viewing Now" })).toHaveCount(0);
});
