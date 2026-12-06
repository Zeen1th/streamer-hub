# First Chatter Twitch Panel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship a Twitch panel Extension that ranks viewers by how often they were the first person to chat after the stream went live, fed by Streamer Hub through a small serverless publisher.

**Architecture:** Streamer Hub elects the first chatter from Twitch's own message timestamps and keeps an all-time `firsts` tally in the stats store. The C# host owns a one-time pairing code and POSTs the board to a Cloudflare Worker, which stores it in KV and pushes it over Twitch PubSub; the static extension panel on Twitch's CDN reads it and updates live.

**Tech Stack:** React/TS + Zustand (web), C# .NET 8 host, Cloudflare Worker (plain ESM + `node:test`), static HTML/CSS/JS extension, Twitch Extension helper.

**Spec:** `docs/superpowers/specs/2026-12-05-twitch-panel-first-board-design.md`

## Global Constraints

- Panel is 318 px wide, 460 px tall (Twitch caps a panel at 318 × 496).
- Show 8 rows on the panel, store at most 20.
- Board is all-time; no seasons, no resets.
- First = the earliest **counted** chat line whose Twitch send time is ≥ the stream's `started_at`, credited once per `started_at`.
- A stream credits nobody unless Streamer Hub was watching (`watchingSince ≤ started_at`). No false firsts.
- The app never holds a secret; only the host talks to the Worker.
- Pairing code: 10 characters from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`.
- Chat buffer: 10 minutes, 400 entries max. Publish debounce: 5 s.
- Worker: one publish per code per 2 s, body ≤ 8 KB, ≤ 20 rows, message ≤ 5 KB, edge cache 60 s.
- Worker routes: `GET /board`, `POST /pair`, `POST /publish`, `DELETE /pair`, `DELETE /board`.
- UI copy is English and Arabic (RTL); no emoji; lucide icons in the app only.
- The owner's rule: **do not commit or push until asked.** Tasks end with tests green, not with a commit.
- No AI attribution anywhere.
- Verification: `npx tsc -b`, `npm test`, `dotnet run --project tests/StreamerHub.Task2Tests/StreamerHub.Task2Tests.csproj`, `dotnet run --project tests/StreamerHub.Task4Tests/StreamerHub.Task4Tests.csproj`.

## Review Focus

- **Clock skew / missing tag:** send time must come from Twitch's `tmi-sent-ts`, never the PC clock; lines without it fall back to receive time. Task 1's parser test and Task 2's election test pin it.
- **Missed stream start:** an app opened mid-stream, or a stream that began and ended between polls, credits nobody. Task 2's `electFirst` and `shouldCreditFirst` tests pin it.
- **"Start new stream" button:** it must not mint a second first for the same Twitch stream. Task 2's same-`started_at` test pins it.
- **Code rotation and unlinking:** an old code must stop writing after re-pairing, and Disconnect must take the public board down. Task 4's worker tests pin it.
- **Reset / backup restore:** the public board must not keep names that were just deleted. Task 6's empty-payload test and the reset wiring pin it.
- **Unlinked channel:** a reviewer installing the extension on a channel without Streamer Hub must see an explanation, not a broken empty board. Task 8's `viewState` test pins it.

---

### Task 1: Twitch send time on chat messages

**Files:**
- Modify: `core/Rpc/Contracts.cs` (ChatMessage, ~434)
- Modify: `core/Twitch/TwitchIrcClient.cs` (`TwitchPrivmsgParser.TryParse`, ~1680-1845)
- Modify: `src/rpc/contracts.ts` (ChatMessage, ~832)
- Test: `tests/StreamerHub.Task2Tests/Program.cs` (~89)

**Interfaces:**
- Produces: `ChatMessage.SentAtMs` (`long?` in C#, `sentAtMs?: number` in TS) = Twitch's `tmi-sent-ts` in epoch milliseconds, or null when the tag is absent.

- [ ] **Step 1: Write the failing assertion**

In the existing privmsg test (its line already carries `tmi-sent-ts=1724716800000`), add:

```csharp
AssertEqual("1724716800000", message.SentAtMs?.ToString() ?? "null", "twitch send time");
```

and on a line without the tag, assert `message.SentAtMs is null`.

- [ ] **Step 2: Run it to see it fail**

Run: `dotnet run --project tests/StreamerHub.Task2Tests/StreamerHub.Task2Tests.csproj`
Expected: FAIL (no `SentAtMs` member).

- [ ] **Step 3: Implement**

Add the property to `ChatMessage` and the TS interface. In `TryParse`, declare `long? sentAtMs = null;` and inside the tag loop:

```csharp
else if (key == "tmi-sent-ts" && long.TryParse(value, out var ms)) sentAtMs = ms;
```

Set `SentAtMs = sentAtMs` next to `Timestamp`.

- [ ] **Step 4: Run it to see it pass**

Run: `dotnet run --project tests/StreamerHub.Task2Tests/StreamerHub.Task2Tests.csproj`
Expected: PASS.

### Task 2: Election logic (pure)

**Files:**
- Create: `src/lib/firstChatter.ts`
- Test: `src/lib/firstChatter.test.mjs`

**Interfaces:**
- Produces:
  - `interface FirstCandidate { login: string; name: string; sentAt: number }`
  - `interface FirstBoardRow { login: string; name: string; count: number; avatarUrl?: string }` (Task 5 imports this type into `src/rpc/contracts.ts`)
  - `const FIRST_BUFFER_MS = 600_000`, `const FIRST_BUFFER_MAX = 400`
  - `pushCandidate(buffer: FirstCandidate[], candidate: FirstCandidate, now: number): void`
  - `electFirst(buffer: FirstCandidate[], startedAt: number, watchingSince: number | null): FirstCandidate | null`
  - `shouldCreditFirst(startedAt: number, firstStreamAt: number | null, watchingSince: number | null, now: number): boolean`
  - `buildFirstBoard(users: UserStatsMap, limit: number, avatarOf?: (login: string) => string | undefined): FirstBoardRow[]`

- [ ] **Step 1: Write the failing tests**

```js
// earliest message at/after the start wins; earlier lines are ignored
assert.equal(electFirst([{login:'a',name:'A',sentAt:900}, {login:'b',name:'B',sentAt:1200}], 1000, 500)?.login, 'b');
// not watching before the start: nobody is credited
assert.equal(electFirst([{login:'a',name:'A',sentAt:1200}], 1000, 1500), null);
assert.equal(electFirst([], 1000, 500), null);
// one credit per stream, never mid-stream, requires a connection
assert.equal(shouldCreditFirst(1000, null, 500, 1200), true);
assert.equal(shouldCreditFirst(1000, 1000, 500, 1200), false);
assert.equal(shouldCreditFirst(1000, null, 1500, 1700), false);
assert.equal(shouldCreditFirst(1000, null, null, 1700), false);
// board: only firsts > 0, count desc then lastSeen desc, capped, avatars looked up
const users = { a: { ...emptyUser('a'), firsts: 3, lastSeen: 1 }, b: { ...emptyUser('b'), firsts: 1, lastSeen: 2 }, c: { ...emptyUser('c'), firsts: 1, lastSeen: 3 }, d: emptyUser('d') };
assert.deepEqual(buildFirstBoard(users, 2, (l) => `https://img/${l}`).map((r) => [r.login, r.count, r.avatarUrl]),
  [['a', 3, 'https://img/a'], ['c', 1, 'https://img/c']]);
// buffer drops entries older than the window and keeps at most 400
```

- [ ] **Step 2: Run them to see them fail**

Run: `npm test`
Expected: FAIL (`firstChatter` not found).

- [ ] **Step 3: Implement**

`electFirst`: null when `watchingSince === null || watchingSince > startedAt`; otherwise the earliest candidate with `sentAt >= startedAt`. `pushCandidate`: keep `sentAt >= now - FIRST_BUFFER_MS`, append, slice to the last `FIRST_BUFFER_MAX`. `shouldCreditFirst`: `firstStreamAt !== startedAt && watchingSince !== null && watchingSince <= startedAt && startedAt <= now`. `buildFirstBoard`: sort by `firsts` desc, `lastSeen` desc, filter `firsts > 0`, take `limit`, map to rows with `avatarOf?.(login)`.

- [ ] **Step 4: Run them to see them pass**

Run: `npm test`
Expected: PASS.

### Task 3: Stats model carries `firsts`

**Files:**
- Modify: `src/lib/stats.ts` (UserStats ~7, emptyUser ~84, UserPatch ~89, bumpUser ~92, mergeUsers ~180, StatsSnapshot ~115, parseStatsSnapshot ~138)
- Test: `src/lib/stats.test.mjs`

**Interfaces:**
- Produces: `UserStats.firsts: number` (0 when missing); `StatsSnapshot.firstStreamAt?: number | null`; `parseStatsSnapshot` normalizes both maps and the field.

- [ ] **Step 1: Write the failing tests**

```js
const parsed = parseStatsSnapshot({ allTime: { a: { login: 'a', name: 'A', messages: 1 } }, session: { startedAt: 1, users: {}, totals: {} }, feed: [], minutes: {}, giftIds: [], lastActivity: 2 }, 3);
assert.equal(parsed.allTime.a.firsts, 0);
const users = {}; bumpUser(users, 'a', 'A', { firsts: 1 }, 5); assert.equal(users.a.firsts, 1);
const base = { a: { ...emptyUser('a'), firsts: 2 } };
mergeUsers(base, { a: { ...emptyUser('a'), firsts: 3, messages: 1 } });
assert.equal(base.a.firsts, 5);
assert.equal(parseStatsSnapshot({ allTime: {}, session: { startedAt: 1, users: {}, totals: {} }, feed: [], minutes: {}, giftIds: [], lastActivity: 2, firstStreamAt: 1700 }, 3).firstStreamAt, 1700);
```

- [ ] **Step 2: Run them to see them fail**

Run: `npm test`
Expected: FAIL.

- [ ] **Step 3: Implement**

Add `firsts` to the interface, `emptyUser`, `UserPatch`'s Pick, `bumpUser` (`entry.firsts += patch.firsts ?? 0`), `mergeUsers` (`have.firsts = (have.firsts ?? 0) + (add.firsts ?? 0)`). Normalize loaded users in both maps (`firsts: typeof u.firsts === 'number' ? u.firsts : 0`) and carry `firstStreamAt: typeof parsed.firstStreamAt === 'number' ? parsed.firstStreamAt : null`.

- [ ] **Step 4: Run them to see them pass**

Run: `npm test`
Expected: PASS.

### Task 4: Worker (pairing, board, publish, delete)

**Files:**
- Create: `extension/worker/wrangler.toml`
- Create: `extension/worker/src/index.js`
- Create: `extension/worker/src/jwt.js`
- Create: `extension/worker/src/board.js`
- Create: `extension/worker/test/panel.test.mjs`
- Modify: `package.json` (test glob gains `extension/worker/*.test.mjs`)

**Interfaces:**
- Produces: `export default { async fetch(request, env, ctx) }`; for tests `signToken(claims, secret)`, `verifyToken(token, secret)`, `parseBoard(body)`, `hashCode(code)`.
- Routes and payloads as in Global Constraints; `GET /board` → `{ linked, at, rows }`; `POST /publish` → `{ ok, channelId? }` (dry run writes nothing).

- [ ] **Step 1: Write the failing tests**

```js
// GET /board with a viewer JWT returns { linked: false, at: null, rows: [] }
// POST /pair with a broadcaster JWT links a code; GET /board now reports linked
// POST /publish with the code stores rows; GET /board returns them
// re-pairing with a new code: the old code answers 401, the new one 204
// DELETE /board with the code removes board and pairing
// 21 rows, count -1, a 41-char name, and an 8 KB+ body each answer 400
// dryRun returns the channel id and leaves the board untouched
```

Use a `Map`-backed KV stub with `get`/`put`/`delete`, and a recording `fetch` stub for PubSub. Sign test JWTs with `signToken`.

- [ ] **Step 2: Run them to see them fail**

Run: `npm test`
Expected: FAIL (module missing).

- [ ] **Step 3: Implement**

`jwt.js`: base64url + HMAC-SHA256 via `crypto.subtle`; verify signature and `exp`. `board.js`: `parseBoard` (≤ 20 rows, name ≤ 40 chars, integer count 0–1,000,000). `index.js`: router; CORS only for `https://<EXTENSION_CLIENT_ID>.ext-twitch.tv`; `GET /board` reads `board:<channelId>` and answers `Cache-Control: public, max-age=60` (plus `caches.default` when available); `POST /pair` requires `role === 'broadcaster'`, stores `pair:<hash> → channelId` and `channel:<channelId> → hash`, deleting the previous hash; `POST /publish` hashes the bearer code, resolves the channel, enforces the 2 s gap, writes KV unless `dryRun`, and POSTs PubSub with a JWT carrying `channel_id`, `role: 'external'`, `pubsub_perms.send: ['broadcast']`; `DELETE /board` deletes board and both pairing keys; `DELETE /pair` requires the broadcaster JWT.

- [ ] **Step 4: Run them to see them pass**

Run: `npm test`
Expected: PASS.

### Task 5: RPC and the host publisher

**Files:**
- Modify: `core/Rpc/Envelope.cs` (~100)
- Modify: `core/Rpc/Contracts.cs` (`FirstBoardRow`, `PanelPublishRequest`)
- Modify: `src/rpc/contracts.ts` (Channels ~1050, map ~1318; imports `FirstBoardRow` from `../lib/firstChatter`)
- Modify: `src/rpc/mockHost.ts` (~1173)
- Create: `core/Panel/FirstBoardClient.cs`
- Modify: `core/Host/HostController.cs` (fields ~268, ctor ~478, `RegisterHandlers` ~582)
- Test: `tests/StreamerHub.Task4Tests/Program.cs`

**Interfaces:**
- Channels: `panel/status` → `{ paired, channelId, matches, lastPublishAt, lastError }`; `panel/create-code` → `{ ok, code? }`; `panel/publish` → `{ rows: FirstBoardRow[], at: number, dryRun?: boolean }` → `{ ok, error?, channelId? }`; `panel/disconnect` → `{ ok, error? }`.
- `FirstBoardClient(SecretVault vault, HttpClient http, string baseUrl)` with `static string GenerateCode(Random)`, `PanelState GetState()`, `Task<string> CreateCodeAsync()`, `Task<(bool Ok, string? Error, string? ChannelId)> PublishAsync(IReadOnlyList<FirstBoardRow> rows, long at, bool dryRun, CancellationToken ct)`, `Task<(bool Ok, string? Error)> DisconnectAsync(CancellationToken ct)`.
- Base URL: `STREAMERHUB_PANEL_URL` env, default `https://streamerhub-panel.workers.dev`. It must match `WORKER_URL` in the extension (Task 8).

- [ ] **Step 1: Write the failing C# test**

```csharp
AssertEqual(10, FirstBoardClient.GenerateCode(new Random(1)).Length, "code length");
AssertTrue(FirstBoardClient.GenerateCode(new Random(2)).All(c => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789".Contains(c)), "code alphabet");
```

- [ ] **Step 2: Run it to see it fail**

Run: `dotnet run --project tests/StreamerHub.Task4Tests/StreamerHub.Task4Tests.csproj`
Expected: FAIL (type missing).

- [ ] **Step 3: Implement**

`FirstBoardClient` stores `{ code, channelId, matches }` as JSON in the vault, POSTs `/publish` with `Authorization: Bearer`, maps 401 to "pairing expired", and compares the dry-run channel id with the broadcaster id already resolved by `CheckUserProfileAsync`. Register the four channels; `panel/publish` runs with a 10 s timeout. Mock host: unpaired status, fixed code `ABCD2345JK`, publish ok.

- [ ] **Step 4: Run it to see it pass**

Run: `dotnet run --project tests/StreamerHub.Task4Tests/StreamerHub.Task4Tests.csproj` and `npx tsc -b`
Expected: PASS / clean.

### Task 6: Store integration and publisher

**Files:**
- Create: `src/lib/firstBoardPublisher.ts`
- Modify: `src/store/statsStore.ts` (state ~44, `setStreamStatus` ~226, `recordMessage` ~238, `resetAll` ~352, `restoreFromJson`)
- Modify: `src/App.tsx` (~231, boot)
- Modify: `src/store/streamStatus.ts` (~29-35)
- Test: `src/lib/firstBoardPublisher.test.mjs`

**Interfaces:**
- Produces: `boardPayload(users: UserStatsMap, at: number, avatarOf?: (login: string) => string | undefined): { rows: FirstBoardRow[]; at: number }`; `shouldPublish(next: string, last: string | null): boolean`; `publishFirstBoard(users: UserStatsMap): void` (debounced 5 s, skips identical payloads); `publishEmptyBoard(): void`; `startFirstBoardSync(): void`.
- Store: `markWatching(at: number | null): void`, `observeChat(message: ChatMessage): void`.

- [ ] **Step 1: Write the failing tests**

```js
// empty users → an empty board payload, never the previous names
assert.deepEqual(boardPayload({}, 42), { rows: [], at: 42 });
// avatars are attached when known
assert.equal(boardPayload({ a: { ...emptyUser('a'), firsts: 2 } }, 42, () => 'https://img/a').rows[0].avatarUrl, 'https://img/a');
// published only when the JSON changes
assert.equal(shouldPublish('{"a":1}', '"{\\"a\\":1}"'), false);
assert.equal(shouldPublish('{"a":2}', '"{\\"a\\":1}"'), true);
// repeated credit calls inside 5 s send one RPC
```

- [ ] **Step 2: Run them to see them fail**

Run: `npm test`
Expected: FAIL.

- [ ] **Step 3: Implement**

`boardPayload` uses `buildFirstBoard(users, 20, avatarOf)` (avatars from `useChatterStore`; add a `avatarFor(login)` selector if it does not exist). `publishFirstBoard` debounces 5 s and calls `rpc.invoke(Channels.PanelPublish, { rows, at })`, ignoring errors (the settings card shows them). In the store: `watchingSince`/`firstStreamAt` state (loaded and saved with the stats); `markWatching`; `observeChat` buffers non-self, non-ignored lines and credits via `electFirst` when `shouldCreditFirst`; `setStreamStatus('live', start)` runs the same election after `sessionForLiveStream`; `resetAll` clears `firstStreamAt` and calls `publishEmptyBoard()`; `restoreFromJson` publishes the restored board. `App.tsx` calls `observeChat(message)` before `recordMessage(message)` and `startFirstBoardSync()` at boot. `streamStatus.ts` calls `markWatching(Date.now())` on connect (and at start when already connected) and `markWatching(null)` on disconnect.

- [ ] **Step 4: Run tests and typecheck**

Run: `npm test` then `npx tsc -b`
Expected: PASS / clean.

### Task 7: Settings card

**Files:**
- Create: `src/components/tools/settings/FirstBoardCard.tsx`
- Modify: `src/components/tools/settings/SettingsView.tsx` (Connections section)
- Modify: `src/i18n/translations.ts` (EN and AR blocks)

- [ ] **Step 1: Write the component and strings**

Keys: `firstBoard.title`, `.hint`, `.create`, `.codeHint`, `.codeSteps`, `.paired`, `.mismatch`, `.publishNow`, `.disconnect`, `.error`, `.copy`, `.copied`. Arabic mirrored, names wrapped in `<bdi dir="auto">`.

- [ ] **Step 2: Mount it in Settings > Connections**

Under the Viewer perks card, using `SettingGroup` / `SettingRow`.

- [ ] **Step 3: Check it visually**

Run `npm run dev`, open Settings > Connections in the preview, screenshot unpaired and paired states, fix spacing and contrast, then switch to Arabic and check the RTL layout.

### Task 8: Panel UI

**Files:**
- Create: `extension/panel.html`, `extension/panel.css`, `extension/panel.js`, `extension/panel-state.js`
- Create: `extension/panel-state.test.mjs`
- Modify: `package.json` (test glob gains `extension/*.test.mjs`)

**Interfaces:**
- `panel-state.js` produces `viewState(board: { linked?: boolean; at?: number | null; rows?: unknown[] }, now: number): 'unlinked' | 'empty' | 'stale' | 'rows'` (stale after 24 h) and `initials(name: string): string`.
- `panel.js` reads `?preview=1` (sample data, no helper) or `Twitch.ext`; fetches `${WORKER_URL}/board` with `x-extension-jwt`; `Twitch.ext.listen('broadcast')`; polls when visible and older than 5 minutes, else every 15 minutes.

- [ ] **Step 1: Write the failing state test**

```js
assert.equal(viewState({ linked: false }, 1), 'unlinked');
assert.equal(viewState({ linked: true, rows: [], at: 1 }, 2), 'empty');
assert.equal(viewState({ linked: true, rows: [{}], at: 1 }, 24 * 3600 * 1000 + 2), 'stale');
assert.equal(viewState({ linked: true, rows: [{}], at: 1 }, 2), 'rows');
assert.equal(initials('IIBARNE'), 'II');
```

- [ ] **Step 2: Run it to see it fail**

Run: `npm test`
Expected: FAIL.

- [ ] **Step 3: Implement the state module, then the panel**

318 × 460: header band, podium (2nd / 1st / 3rd with medal discs and avatars), rows 4–8, footer. Dark blue; no external fonts; no inline script. EN/AR via `context.language`, RTL with LTR names inside `<bdi>`.

- [ ] **Step 4: Run the test and check it visually**

Run `npm test`, then serve `extension/` locally and screenshot `panel.html?preview=1` in all five states at 318 px wide.

### Task 9: Config page and pairing end to end

**Files:**
- Create: `extension/config.html`, `extension/config.css`, `extension/config.js`

- [ ] **Step 1: Build the page**

One line of explanation, code input, Save (`POST /pair` with `x-extension-jwt`), linked state, Unlink (`DELETE /pair` with the JWT).

- [ ] **Step 2: Prove the flow locally**

Run `npx wrangler dev`, seed a test board, create a code from the app, paste it in the config page, publish with `STREAMERHUB_PANEL_URL=http://127.0.0.1:8787`, and confirm the panel updates live.

### Task 10: Docs, setup, verification

**Files:**
- Create: `docs/extensions/README.md`
- Create: `extension/icon.svg` and rendered `extension/icon-100.png` (also 24 and 300)
- Modify: `HANDOFF.md`

- [ ] **Step 1: Write the setup guide**

Twitch console (extension, panel anchor, config view, height 460, client id/secret/owner id), Worker deploy (`npx wrangler deploy`, `wrangler secret put EXTENSION_SECRET`), ZIP contents, Hosted Test, review checklist, pairing, troubleshooting (401 = rotated code, unlinked = paste the code).

- [ ] **Step 2: Make the icon**

A real mark, not a placeholder: render `icon.svg` at 24, 100 and 300 px and check it at each size.

- [ ] **Step 3: Update the handoff**

What shipped, where it lives, the release decision still open, worker URL, panel height.

- [ ] **Step 4: Full verification**

```pwsh
npx tsc -b
npm test
dotnet run --project tests/StreamerHub.Task2Tests/StreamerHub.Task2Tests.csproj
dotnet run --project tests/StreamerHub.Task4Tests/StreamerHub.Task4Tests.csproj
```

Expected: clean typecheck, all JS tests pass, both C# suites pass, then the Task 9 end-to-end and a panel screenshot in every state.
