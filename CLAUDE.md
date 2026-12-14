# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

## What this is

Maple Flow: a Trello-style app (workspaces → projects → boards → lists → cards) on Next.js 16
(App Router), GraphQL (Yoga + Pothos), Apollo Client 4, MongoDB (Mongoose 9), Auth.js 5 (beta),
Material UI 9 and dnd-kit. Package manager is **npm** (pnpm isn't installed). Repo:
`CSimbulan/maple-flow`, default branch `master`.

## Commands

```bash
npm run dev            # next dev on :3000, using MONGODB_URI from .env.local (live Atlas data)
npm run dev:memory     # next dev against a throwaway in-memory MongoDB, dev login on; PORT=… to change port
npm run dev:memory:email   # same, but really sends email through Brevo (BREVO_API_KEY in .env.local)
npm test               # Vitest: unit tests + GraphQL API tests (in-memory MongoDB)
npx vitest run test/graphql.test.ts -t "restores a card"   # one file / one test by name
npm run test:e2e       # Playwright (needs `npx playwright install chromium` once); starts dev:memory on :3100
                       # E2E_PORT=… picks another port; E2E_ABLY=1 sends live updates through the real Ably
npm run lint           # ESLint (next + prettier config)
npm run typecheck      # tsc --noEmit
npm run format         # Prettier (printWidth 100)
npm run codegen        # print schema.graphql from Pothos, then regenerate src/gql/
```

Run `npm run codegen` after changing the GraphQL schema (`src/server/graphql/`) or any operation
in `src/client/operations.ts`. `schema.graphql` and `src/gql/` are generated and committed.

### Environment

`.env.local` (template: `.env.example`): `MONGODB_URI` (Atlas; include the database name),
`AUTH_SECRET`, optional `AUTH_GITHUB_*` / `AUTH_GOOGLE_*`, `AUTH_URL`, `BREVO_API_KEY` /
`EMAIL_FROM` (email; without a key, emails are printed to the server log), `ABLY_API_KEY` (live
updates; without it development uses a built-in stand-in), and
`AUTH_DEV_LOGIN="true"` for an email-only sign-in that is ignored in production. **`npm run dev`
reads and writes the live Atlas database**; use `npm run dev:memory` (or the tests) for
experiments. `dev:memory` sets `MONGODB_URI`, `AUTH_DEV_LOGIN`, a random `AUTH_SECRET`, its own
`AUTH_URL`, an empty `BREVO_API_KEY` (unless run as `dev:memory:email`) and an empty
`ABLY_API_KEY` (unless run as `npm run dev:memory -- --ably`) in the process env, which wins over
`.env.local`. Brevo only accepts API calls from IPs authorised under Settings →
Security → Authorized IPs (or with "Block unknown IP addresses" off); a refused send is logged and
reported, never thrown, so sign-up still works.

### Dev server gotchas

- Next allows only one `next dev` per project folder (lock in `.next/dev`). Playwright's
  `webServer` starts another one, so stop the running dev server first (or run Playwright from a
  copy of the project).
- Avoid `next build` while `next dev` is running, and restart dev (optionally deleting `.next`)
  after many edits to theme/layout files: stale hot-reload state has caused hydration mismatches
  that a fresh server doesn't have.
- On Windows a running dev server locks `src/app` route folders, so moving/renaming them fails
  until it's stopped.

## Architecture

### Layers

- `src/server/graphql/` is framework-free (relative imports, no `next/*`).
  `createGraphQLServer({ getUserId })` in `yoga.ts` builds Yoga; `src/app/api/graphql/route.ts`
  plugs in Auth.js's session. Keep it that way so the API can move to a standalone server.
- `src/server/db/`: Mongoose connection, models, `cascade.ts` (permanent deletes of
  projects → boards → lists → cards) and `workspace.ts` (`ensureWorkspace`, `createOrganization`).
- `src/server/auth/`: Auth.js with JWT sessions. There's no DB adapter (it needs MongoDB driver 6;
  Mongoose 9 ships 7): the `jwt` callback calls `recordSignIn` (`accounts.ts`), which upserts the
  user by email, and stores `uid`, `sv` (session version) and `verified` in the token. Server
  components call `requireUser()`. See "Sign-in" below.
- `src/client/`: Apollo operations, components, drag-and-drop helpers. `src/lib/` is shared by
  both sides (fractional positions, cookie name).

### GraphQL schema (Pothos)

- `buildSchema()` creates a **fresh builder every time `schema.ts` loads**
  (`createBuilder()` in `builder.ts`). A module-level builder survived Next hot reloads and threw
  "Duplicate field" → every request 500'd. Don't move the builder back to module scope.
- `types.ts` defines object types, `schema.ts` boards/lists/cards, `workspaces.ts`
  workspaces/projects (added with `queryFields`/`mutationFields`).
- Per-request DataLoaders live in `context.ts`. After a write, resolvers return fresh docs via
  `reloadBoard` / `reloadOrg`, which clear the affected loaders.
- Mutations that change a collection return the **parent** with the new array (e.g. `createCard`
  returns the list, `moveCard` returns both lists, `restoreCard` returns card + list + board).
  The client relies on this instead of manual cache writes; arrays use `merge: false` in the
  Apollo `typePolicies` (`src/client/apollo/client.ts`).
- Validation is plain Zod inside resolvers via `parse()` → `BAD_USER_INPUT`.
- Card comments and activity live in `comments.ts` (types, `Card.comments`/`activity`, `card`
  query) and `activity.ts`. Card mutations call `logActivity` with entries from `cardChanges` /
  `creationEntries`; one call shares a `createdAt`, which the client uses to show a save's
  changes as one sentence (`groupActivity` in `src/client/activity-text.ts`). Entries copy list
  and tag names in. Reorders within a list and side effects of board-level actions (tag deletes,
  member removal, list archiving) aren't logged. Deleting cards/lists/boards must also delete
  their comments and activity (`deleteCardHistory`, `deleteBoards`).

### Sign-in (`src/server/auth/`, `src/app/auth-actions.ts`)

- Google, GitHub (when their keys are set) and email + password (`Credentials` id `password`),
  plus the dev login in development. **One account per email**: every method that proves the
  same address reaches the same user.
- The rule that keeps that safe: an email only joins accounts once it's proven. `oauth.ts`
  accepts a Google/GitHub email only if the provider verified it (GitHub via `/user/emails`).
  Password sign-ups start unconfirmed (`emailVerifiedAt: null`; a _missing_ field means a user
  from before this existed, counted as verified) and are signed in with a banner until they
  open the emailed link. Unconfirmed users can't be added to workspaces or boards
  (`confirmedEmail`). A verified OAuth sign-in on an unconfirmed account takes it over: the
  password is removed and `sessionVersion` bumped.
- `sessionVersion` ends other sessions: the `jwt` callback re-reads it (every request while
  unconfirmed, every 5 minutes otherwise) and returns null on a mismatch. Password resets and
  changes bump it; the Account page then signs the current session in again.
- Sign-up for an email that already signs in with Google/GitHub never sets a password: it emails
  a set-password link (`/reset-password`), as does Forgot Password. `/account` sets or changes it.
- **Name and avatar are set once**, when the account is created (`$setOnInsert` in
  `recordSignIn`); later sign-ins only refresh `providerImages.google/github`. A new account is
  asked once to pick an avatar (`AvatarChoiceDialog`, from `requireUser().avatarChoices`) when it
  has a provider photo (`avatarChosenAt: null`; missing = an older account, never asked); the
  Account page switches it any time (`chooseAvatar`). Pages read the name and avatar from the
  database in `requireUser`, not from the session, so they match whichever way someone signed in.
- **Linked accounts**: `linkedAccounts` records which Google/GitHub account (`key`
  `provider:providerAccountId`, unique across users) signs in to a user. A sign-in is resolved by
  that first, then by email; an email match is recorded unless a manually linked one exists.
  Link on the Account page attaches the account it comes back with even if its email differs,
  unless it already signs in to another user (`already-linked`).
- **Unlinking**: the Account page can switch Google/GitHub off (`unlinkedProviders`;
  `unlinkProvider` refuses the last way to sign in). The `signIn` callback refuses an unlinked
  provider (`allowOAuthSignIn`) unless the sign-in is a Link started on the Account page: the
  `mf-link` cookie carries a token whose hash is in `linkRequest` (10 minutes, single use), and
  a Link that comes back with another account's email is refused rather than switching accounts.
- **Wrong passwords**: `checkPassword` counts failures per email in `SignInFailure` (TTL); after
  `SIGN_IN_LIMIT` (10 in 15 minutes, counted for unknown emails too) it throws
  `TooManySignInAttempts` until the window ends. A right password or a reset clears it.
- **Back to the page after sign-in**: pages call `requireUser(ownPath)`, which redirects to
  `/signin?next=…`; Sign In passes `next` to every method. Only same-site paths pass
  `safeReturnPath` (`src/lib/return-path.ts`).
- Emailed links store only a SHA-256 of their token (`EmailToken`, TTL-expired, one per user and
  kind, at most one email a minute). `email.ts` sends through Brevo; without `BREVO_API_KEY` it
  logs the email and keeps it in an in-memory outbox (on `globalThis`), which tests and the
  dev-only `/api/dev/last-email` read.

### Feedback (`src/app/feedback/`, `src/server/feedback.ts`)

Modelled on Celadon's Send Feedback page. The account menu opens `/feedback?from=<page>`
(signed-in only); `areaForPath` (`src/lib/feedback.ts`) starts the Area on that page's part of
the app. The form has Type (Bug Report / Idea / Other), Area (or Not sure), Subject, Message,
Steps to Reproduce (bug reports only), "You can reply to me at …" and "Include my browser,
device and window size" (both on by default). It adds the page itself, and the user agent and
window size unless that's unticked (`shareDevice: false` makes the server drop them, and the
email says "Not shared"); the server adds `appVersion()` (commit and Vercel environment).
A report is saved in `FeedbackModel` and then emailed to `CONTACT_EMAIL` (`feedbackEmailMessage`
with name, email and user ID; reply-to is the sender only when they allow it and their email is
confirmed). A failed email is logged and leaves `emailed: false`, so the report isn't lost. 5 an
hour per person (`hitLimit("feedback:<userId>")`). It's a server action, not GraphQL, so tokens
can't send it. Update `/privacy` when the fields change.

### Naming: workspace vs organization

The API and UI say **Workspace**; MongoDB stores them as `organizations` (`OrganizationModel`,
`OrganizationDoc`) and projects reference them by `orgId`. Server helpers (`requireOrgMember`,
`orgOfBoard`) and some client files (`OrgSettings.tsx`, `current-org.tsx`) keep the old name.
Routes live under `/w/[orgId]/…`; `next.config.ts` redirects old `/o/…` links.

### Access rules (`src/server/graphql/permissions.ts`)

- Workspace members can open every board in its projects; a board's `memberIds` are its
  **guests** (invited via Share) plus, for legacy boards, the creator.
- Any member can add people, projects and boards; only the workspace owner renames/deletes it,
  removes members or deletes projects; members can leave, the owner can't.
- A board's creator (`ownerId`) and the workspace owner can delete it and remove guests
  (`viewerCanManage`).
- Anything the caller can't open is reported as `NOT_FOUND`, never `FORBIDDEN`, so ids don't
  leak. Removing someone also unassigns them from cards they can no longer open.

### API tokens and MCP (`src/server/auth/api-tokens.ts`, `graphql/token-*.ts`, `src/server/mcp/`)

- Personal API tokens (`mf_` + 32 random bytes) let Claude Code and scripts act as their owner.
  They're created, relabelled and deleted on the Account page (`ApiTokens.tsx`) through server
  actions (`src/app/token-actions.ts`), never through GraphQL, so a token can't make tokens.
  Only the SHA-256 is stored (`ApiTokenModel`); confirmed emails only; 25 per user; 120
  requests a minute per token (`hitLimit`); `lastUsedAt` is written at most once a minute.
- `tokenCallerFor(request)` reads `Authorization: Bearer`: no header → the session as before; a
  bad token → 401 (no cookie fallback); over the limit → 429. `/api/graphql` hands the caller
  to Yoga as server context (`caller`), `/api/mcp` as MCP `authInfo.extra`.
- Each token reaches All My Boards, One Project or One Board (`access`, also on `Context`; null
  for browser sessions). Scope is enforced twice: `requireBoardAccess` / `requireProject`
  (`boardInScope` / `projectInScope` in `token-scope.ts`), and `enforceTokenScope(schema)`,
  which wraps every field returning a Workspace, Project, Board, List or Card so following
  links (card → board → project → workspace) can't leave the scope (lists filtered, nullable
  fields null, required ones `NOT_FOUND`). Scoped tokens never see a Workspace, board tokens
  never a Project. A board token follows its weekly series (`seriesId`). `canOpenBoard` stays
  scope-free because it also checks other people (assignees).
- `token-rules.ts` classifies every root field: `TOKEN_MUTATIONS` (allowed),
  `APP_ONLY_MUTATIONS` (workspace and project admin, members, sharing, favorites, settings:
  `FORBIDDEN`), `SCOPED_TOKEN_QUERIES` and `ACCOUNT_QUERIES` (account-wide reads, all-boards
  tokens only). `tokenRulesPlugin` and the MCP executor apply it. **Add every new Query or
  Mutation field to one of these lists**; `test/api-tokens.test.ts` fails until it's there.
- A token with Label Changes on sets `ctx.via` to its name; `logActivity` and `addComment`
  store it and the client shows "Name via Token" (`nameWithVia`).
- The MCP server (`@modelcontextprotocol/server` v2, stateless `createMcpHandler`) has
  `server.ts` (instructions and the `work_board` / `capture_ideas` prompts), `tools.ts` (the
  tools), `resolve.ts` (boards, lists, tags and people by id or name: case-insensitive, then
  letters and digits only, so "todo" finds "To Do"; errors list the choices) and `execute.ts`
  (runs GraphQL in-process as the caller with the token rules, then publishes live updates with
  origin null). New tools should call existing GraphQL operations, not models, so permissions,
  validation, activity and live updates come along; mark them `readOnlyHint` /
  `destructiveHint`, return compact JSON and throw `ToolError` for messages the agent reads.

### Workspace bootstrap and migration

Sign-in lands on `/`, which redirects through `startPath(userId, cookie)` in
`src/server/db/workspace.ts` (via `goToStartPage` in `src/server/start.ts`); `/boards` is an old
alias of `/`. `startPath` first runs `ensureWorkspace(userId)`: a user without a workspace gets
one named "Personal" with a "General" project, and boards from before projects existed
(`projectId: null`) move into the owner's workspace, keeping guests. Then it follows the user's
`startPage` preference (`src/lib/start-page.ts`; unset means HOME, set with the `setStartPage`
mutation, no UI yet): HOME → `/home`, LAST_WORKSPACE → the workspace in the `mf-org` cookie (if
still a member) or the first one.

`/home` is the user's own page (workspaces, recent boards, cards assigned to them, boards shared
with them). It has no current workspace: `AppFrame` sets none there, so the switcher reads
"Workspaces" and the sidebar shows only Home and Shared with Me. The logo links to `/home`.

Other lazy migrations: boards with no `tags` field get `DEFAULT_TAGS` (`src/lib/tags.ts`) the
first time their tags are read (`tagsOf` in `graphql/tags.ts`; an empty array means the user
deleted them all), and lists with no `color` get `defaultListColor(index)` when their board
loads. Cards carry `tagIds` into their board's embedded `tags`; the old color `labels` were
replaced by tags and are no longer read.

### Ordering and drag and drop

- Lists and cards have a fractional-index `position` string (`src/lib/position.ts`). Moves send
  neighbor ids (`beforeId`/`afterId`); the server computes the key (`positionIn`), rebalancing
  the group if keys collide. Compare positions with plain `<`/`>` (MongoDB's binary order), not
  `localeCompare`.
- `src/client/board-moves.ts` computes the same position for optimistic responses (unit tested).
- `BoardView.tsx`: dnd-kit with Mouse + Touch sensors (touch drag starts after a 200 ms
  long-press so swipes scroll). Drag order is local state; after a drop it's held in `pending`
  until the mutation settles. Falling back to the cache immediately made the drop animation fly
  back to the card's old spot.
- Lists and cards drag only by their grip icon (`DragHandle`, which carries dnd-kit's
  `listeners` and activator ref); clicking a card opens it. Don't put the listeners on an element
  that contains menus or dialogs: key events from portals bubble up the React tree to it and
  start a keyboard drag. The e2e test drags by the "Drag card …" grip.

### Live updates (`src/server/realtime/`, `src/client/realtime/`)

- Board page only. After a mutation, every board it touched gets a "changed" message carrying
  only the sending tab's id (`origin`), and the other browsers on that board refetch the
  board-scoped queries (`BoardDetail`, `CardFeed`, `ArchivedCards`, `ArchivedLists`).
  Workspace pages, the sidebar and Home don't update live.
- Which boards: `requireBoardAccess` adds each board it opens to `ctx.changedBoards`, so every
  board/list/card/tag/comment mutation is covered without its own call. Workspace mutations
  that change who can open boards (members, ownership, moving or deleting projects and
  workspaces) mark their boards with `markProjectBoards`; `setBoardFavorite` removes its board
  (stars are personal). New mutations that change a board some other way must add it.
- `liveUpdatesPlugin` (`graphql/live.ts`) publishes after mutations only, through
  `runAfterResponse`, which the route sets to Next's `after()` so the response isn't held up.
  The tab id comes in the `x-mf-client` header (`CLIENT_ID_HEADER`, sent by the Apollo
  HttpLink), checked by `validClientId`.
- `realtimeMode()`: `ably` with `ABLY_API_KEY`; otherwise `local` outside production, `off` in
  production. Ably channels are `<VERCEL_ENV or "local">:board:<id>` (`channelNamespace`).
  Browsers get a per-board token from `/api/realtime/token` (signed locally, `clientId` = user
  id, subscribe + presence on that channel only, after `canUserOpenBoard`). The `local` stand-in
  is an in-process bus on `globalThis` (`local-bus.ts`) streamed by `/api/realtime/local` as
  Server-Sent Events; it 404s in production.
- **Ably packages**: the server uses `@ably/pubsub-server` (`createHttpClient`) and browsers
  `@ably/pubsub-device` (`createClient`). Not the `ably` package: Ably refuses it on accounts
  billed by monthly active users (error 40168), which ours is. Device connections must carry a
  client id (the token's `clientId`). Browser tokens must not carry a server claim, so browsers
  are counted as users.
- Client: `useLiveBoard` (in `BoardCanvas`) opens one connection per open board (Ably is
  imported dynamically). `createRefetchScheduler` batches messages (300 ms), waits while a drag
  or a held drop (`drag`/`pending`) or one of the tab's own mutations is in flight
  (`mutation-tracker.ts`), and refetches once more if a message or own mutation came in
  meanwhile; refetching mid-move briefly put cards back. Reconnects refetch once.
- `CardDialog` follows live changes while unedited, shows "Someone else changed this card…"
  when edits are overtaken, and stays open, marked gone, if the card is archived, moved or
  deleted by someone else (its own Archive/Delete/Move set `leaving`/`moving` so that isn't
  shown for them).
- **Show Viewers** (`board.showViewers`, board menu, off by default, any board member can switch
  it, copied to each new week): while on, browsers enter Ably presence (or `present=1` on the
  stand-in) and the header shows the others under "Viewing Now". While off, nobody enters.

### Weekly refresh (`src/server/db/weekly.ts`, `src/lib/weekly.ts`)

- A board's Weekly Refresh (board menu → `WeeklyRefreshDialog`) starts a new board every week at
  12:00 AM on a chosen day, in the time zone of whoever turned it on. Settings live in
  `board.weekly` on the **current week only**; every week shares `seriesId` and has `weekOf`
  (its start day, YYYY-MM-DD). A past week has `endedAt` and `autoArchiveAt` (+30 days).
- Lists marked Done (`list.done`, list menu → Done List) keep their cards; every other
  unarchived card moves (same id, position and tags; its comments and activity are repointed)
  to the matching list copy, with a `CARRIED_OVER` entry whose `actorId` is null. No Done list
  means everything carries over. Dashboards' counts and feeds skip null-actor entries.
- Nothing runs on a timer. `catchUpWeeks` runs lazily from the `board` query, the
  `boardsByProject` loader, `boardsViewerCanOpen` (Home) and `sharedBoards`. `refreshBoard` is
  crash-safe without transactions: an atomic claim (`weekly.refreshingAt`, stale after 2
  minutes), the new board's id saved before it's created (`weekly.nextBoardId`), history
  repointed before cards move. Start Next Week Now (`startNextWeek`) counts as the upcoming
  refresh; missed weeks catch up with one board.
- `archivedAt` is the only board-level archive: archived boards are left out of
  `Project.boards`, Home, the sidebar counts and dashboard totals, listed in
  `Project.archivedBoards` and restored with `restoreBoard` (never auto-archived again).
  `Project.boards` also leaves out past weeks (`pastWeekBoards`); `boardCount` counts everything
  (used by delete confirmations).

### Templates (`src/lib/board-templates.ts`, `graphql/templates.ts`, `db/templates.ts`)

- A template is a `BoardSetup`: background, lists (title, color, Done mark) and tags, never
  cards. Built-in board templates (`BOARD_TEMPLATES`, at most five lists each so they take
  `LIST_COLORS` in order; the first, Software, is the old default) and workspace templates
  (`WORKSPACE_TEMPLATES`: projects with boards named by board template; Blank is one "General"
  project) live in code and are shared by both sides.
- `createBoard` takes one of `builtInTemplate` (key), `savedTemplateId` or `copyFromBoardId`
  (any board the viewer can open; its unarchived lists and tags) via `chosenSetup`; none means
  Software. `background` overrides the template's. `createBoardFrom` makes the board and lists;
  `createOrganization(name, owner, template)` builds a workspace template's projects and boards.
- Saved templates (`BoardTemplateModel`, per workspace, up to 50): Make Template in the board
  menu (`saveBoardTemplate`, workspace members only, so `Board.viewerInWorkspace` hides it from
  guests) snapshots `setupOf(board)`. `Workspace.boardTemplates` / `Project.boardTemplates` list
  them for members only; whoever saved one or the workspace owner can rename or delete it
  (workspace settings → Board Templates). Deleting a workspace deletes its templates. Saving,
  renaming and deleting are app-only for tokens; using one in `createBoard` isn't.
- Create Board (`CreateBoardDialog`) picks built-in, workspace templates or Copy Existing Board
  and previews the result (`TemplatePreview`); Create Workspace picks a workspace template.

### Client data and rendering

- Apollo lives in `AppFrame` with **one client per signed-in user** (`getApolloClient(userId)`).
  Sign-out/in is a client-side navigation, so a shared cache showed the next user the previous
  user's data.
- Client components also render on the server with a never-resolving link, so pages show their
  loading state and fetch in the browser (no SSR data).
- `/b/<id>?card=<cardId>` opens that card's dialog when the board loads (used by the home
  page's Assigned to Me); closing the dialog drops the parameter.
- Search Cards (board header field → `CardSearchDialog`) matches titles and descriptions on the
  client (`src/lib/card-search.ts`). "Show on Board" scrolls to the card (`data-card-id`,
  `scrollIntoView`) and gives it `CARD_HIGHLIGHT_CLASS`, whose fading border and `boardTint`
  background are styled by the list (`cardHighlightSx`); `onAnimationEnd` clears it.
- **Move to another board**: Move in the card dialog, and Move All Cards → Another Board in the
  list menu, open `MoveCardsDialog` (boards from `moveTargets`: every board the viewer can open
  except past weeks). The list defaults to the one named like the cards' list (any case), else
  New List with that name. `moveCardsToBoard` takes `toListId`, or `toBoardId` + `newListTitle`
  (the new list copies the source list's color and Done mark when the cards share one list). It
  keeps card ids, puts them at the bottom of the list in board order, matches tags by name and adds missing ones to the other board, unassigns people
  who can't open it, repoints comments and activity (`moveCardHistory`) and logs a `MOVED`
  entry whose `from`/`to` read "Board › List".
- **Import / Export Cards** (list menu): a JSON array of `{ title, description?, tags?,
priority?, dueDate? }` (`src/lib/card-file.ts`, shared with the `importCards` mutation). Tags go
  by name, written as `{ name, color }` (a bare name also works, as in older files). Names the
  board lacks are added to it (`newTagsFor`): in the file's color, else `nextTagColor` (first
  palette color the board isn't using, then the least used); past `MAX_TAGS` they're skipped. The
  import preview shows both, and `importCards` returns the list and the board (for its tags).
  Export builds the file in the browser; import adds at most 200 cards to the bottom of the list.
- Codegen uses the client preset with fragment masking off; import typed documents from
  `src/client/operations.ts`.
- Brand colors are in `src/brand.ts`; every color behind white text keeps ≥4.5:1 contrast.
- Board backgrounds come in two sets (`src/lib/board-colors.ts`, picked with
  `BoardColorPicker`'s Light / Dark toggle): ten pastels with dark text and ten deep colors with
  white text, all ≥4.5:1 (tested). Anything drawn on a board's color uses `boardTextColor` /
  `isLightColor` (header, tiles, Add List button), and older boards' colors count as dark.

## UI conventions

The owner's choices; follow them in new UI and ask before departing from them.

- **Title Case** for buttons, menu items, page and section headings, dialog titles, form field
  labels and tooltips ("Create Workspace", "Members & Settings", "Due Date"). Sentences
  (helper text, descriptions, notifications, the activity log), placeholders and small toggles
  ("Show more", "Newest first") stay in sentence case.
- **Short words** (a, the, and, to, by, of, from, with…): ask the owner case by case. They often
  drop them ("Add Card", "Archive List", "Invite Guest by Email", "Comments & Activity") but
  have kept some lowercase ("Restore to", "Add by Email", "Remove from Workspace").
- **No "…"** at the end of a button or menu item, even when it opens a confirmation
  ("Delete Board", not "Delete Board…").
- **Dialog buttons** (`src/client/buttons.ts`; the theme's primary is red, so set these
  explicitly): save/create is solid MUI blue (`blueContainedSx`), exit/cancel is blue outlined
  (`blueOutlinedSx`), and a destructive confirm is a red contained button labelled just
  "Delete" (`ConfirmDelete`; Leave Workspace and Remove Member also stay red). Action rows use
  `sx={{ px: 3, pb: 2 }}`. Dialogs that save as you go (Share, Archived Items, Edit Tags) have
  only an Exit button.
- **Shared pieces**: `UserAvatar` for every avatar, `ColorSwatches` for every color picker,
  `PageLoading` for a page's loading state, `MapleLogo` for the logo, `formatDate`
  (`src/lib/format-date.ts`) for dates shown to people (viewer's locale and time zone).

## Library gotchas (versions newer than most training data)

- **MUI 9**: system props (`fontWeight=`, `alignItems=` on Typography/Stack) are gone, so use `sx`.
  `color=` on `Typography component={Link}` doesn't apply; put it in `sx`. Several icons were
  renamed (`DeleteOutlined`, `PeopleOutlined`, not `…Outline`). App Router cache provider comes
  from `@mui/material-nextjs/v16-appRouter`. Render interactive MUI (Tooltip, Avatar menus) from
  client components; rendering them from server components caused hydration mismatches.
- **Apollo Client 4**: hooks come from `@apollo/client/react`.
- **Mongoose 9**: models use explicit TypeScript interfaces; `InferSchemaType` made `tsc` run out
  of memory. Use `{ returnDocument: "after" }`. `models.ts` registers models with
  `overwriteModels: true` because the file runs more than once per server (dev reloads; page code
  and API code each load a copy). Don't switch back to `deleteModel()`: it drops the model's
  collection from the connection, so after an Atlas reconnect the other copy buffers every query
  until "buffering timed out after 10000ms".
- **graphql** is pinned to 16. Vitest inlines `@pothos/*` (`vitest.config.mts`); otherwise Pothos
  loads the CJS build of graphql and the schema fails with "another module or realm".
- **Zod 4**: `z.email()`, `z.iso.date()`, `z.prettifyError()`.
- A server component can't import a plain constant from a `"use client"` module (it gets a client
  reference); shared constants go in `src/lib/`.

## Tests

- `test/graphql.test.ts` runs the real schema against mongodb-memory-server through
  `graphql()` with `createContext(userId)`; helpers `projectOf`, `orgOf`, `newBoard`,
  `addCards`, `cardId`, `errorCode` set up users Ann and Bob. The first run downloads a MongoDB
  binary.
- `e2e/board.spec.ts` signs in with the dev login, opens the General project, creates a board and
  drags cards. Label lookups need `{ exact: true }` (e.g. "List Doing" vs "Drag list Doing").
- `test/api-tokens.test.ts` covers tokens, scope, token rules and "via"; `test/mcp.test.ts`
  drives the MCP handler with a real MCP client; `e2e/api-tokens.spec.ts` creates a token on the
  Account page, changes the open board through `/api/mcp` and deletes the token.

## Deployment

- Vercel + a production Atlas database + Brevo + Ably (live updates) + a custom domain; the owner's step-by-step guide
  is `docs/DEPLOYMENT.md`, kept locally only (git-ignored, like `context/`). Vercel deploys `master` to production and each PR to a preview (with
  its own `maple-flow-preview` database).
- `missingProductionEnv()` (`src/server/env.ts`) lists unset `MONGODB_URI`, `AUTH_SECRET`,
  `AUTH_URL` (not on Vercel previews), `BREVO_API_KEY`, `EMAIL_FROM`, `CONTACT_EMAIL`,
  `ABLY_API_KEY` in production;
  `src/instrumentation.ts` logs them at startup and `/api/health` returns 503 with them (or if
  the database doesn't answer).
- Emailed links use `configuredSiteUrl()`: `AUTH_URL`, else `https://$VERCEL_URL`; request
  headers only locally. In production `sendEmail` throws without a key instead of logging.
- Sign-up and Forgot Password allow 5 per hour per visitor IP (`hitLimit` in
  `src/server/rate-limit.ts`, `RateLimit` TTL collection; IP from `x-forwarded-for`, so no limit
  locally where there's none).
- `next.config.ts` sends security headers (no framing, nosniff, referrer and permissions
  policies, HSTS in production). Branded `not-found.tsx`, `error.tsx` (Next 16 passes `retry`,
  not `reset`) and `global-error.tsx` (own `<html>`, no MUI).

- `/privacy` and `/terms` (`LegalPage` layout, readable signed out, `CONTACT_EMAIL` via
  `contactEmail()`, Canada/PIPEDA) describe what the app really stores: user fields, content and
  activity, emailed-link hashes, API tokens (hash, reach, last use, "via" label),
  wrong-password, per-IP and per-token counters, the session/`mf-org`/
  `mf-link` cookies, localStorage display prefs, live updates and Show Viewers, and Vercel,
  Atlas, Brevo, Ably, Google, GitHub as processors. Update them (and `UPDATED`) when any of that changes. Every `AuthCard` links them;
  Create Account says signing up agrees to them; the Account page has a "Your Data" section.

## Repository workflow

- **CI** (`.github/workflows/ci.yml`) runs on every PR and push to `master`: Lint & types
  (lint, typecheck, `prettier --check .`, codegen with no diff), Unit & API tests, Build (dummy
  `MONGODB_URI`/`AUTH_SECRET`), E2E (uploads the Playwright report on failure) and **CI passed**,
  which sums them up. No step uses real secrets. Run the same commands locally before pushing.
- The **"Protect master"** ruleset requires `CI passed` on a commit before it can be on `master`,
  and blocks force pushes and deleting it. Only the check is required, not a PR or review.
- The owner's flow: commit on a short-lived branch, open a PR, wait for `CI passed`, then
  fast-forward `master`, push and delete the branch. GitHub accepts the push because it's the
  same commit that passed on the PR; don't amend or rebase between the green run and the push.
- Dependabot (`.github/dependabot.yml`) opens update PRs on Mondays: minor and patch grouped,
  majors one by one, `graphql` majors ignored, Actions grouped. CodeQL runs through GitHub's
  default setup (no workflow file); findings are under Security → Code scanning.
- Node version lives in `.nvmrc` (22). E2E waits are 20 s on CI (`expect.timeout`), because the
  dev server compiles each page on first open there.
- `.gitattributes` forces LF (Prettier writes LF; Windows checkouts otherwise show every file as
  changed).
