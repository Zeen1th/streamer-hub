# Twitch panel Extension: "First Chatter" board

Date: 2026-12-05
Status: revised after builder review, awaiting owner approval

## Intent and why

The owner wants the first-chatter leaderboard visible **on the Twitch channel page itself** — the panel
area under the player — not as an OBS overlay on the video. Viewers are ranked by how many times each
was the first person to chat after the stream went live. It is a community/fun board: the data is public
display names and counts, nothing sensitive.

## Goals

- A panel Extension showing the channel's top viewers by all-time first-chatter count.
- Updates live (seconds) while the streamer's Streamer Hub is running and paired.
- Works per channel for every Streamer Hub user who activates it; channels are isolated.
- No 24/7 machine to operate: a serverless backend only.
- Streamer setup: activate the extension, paste one pairing code into the extension's Configure view.

## Non-goals

- No OBS overlay page for this board.
- No in-app Home tab and no chat command in v1 (the data model leaves room for both).
- No backfill: counting starts when this ships.
- No viewer identity, Bits, chat posting, or analytics from the extension.

## Anti-goals

- A false "first": crediting whoever speaks next just because the app noticed late.
- Shipping the extension secret or any long-lived credential in the desktop app.
- Using the Twitch Configuration Service as the live data channel for an open panel.
- Counting lurkers or chat joins; Twitch exposes neither reliably.

## Constraints

Twitch (verified):

- Extension front ends are iframes hosted by Twitch; panel is limited to 318 × 496 px
  (https://dev.twitch.tv/docs/extensions/designing/panel-extension-guidelines). The bundle is a zip
  uploaded to Twitch; inline scripts are not allowed under the hosting CSP; every HTML file loads the
  helper.
- Extensions cannot read chat (https://discuss.dev.twitch.com/t/listening-to-a-broadcaster-designated-moderators-chat-messages/63200/5),
  so the count stays in Streamer Hub.
- Live updates go through PubSub: `POST /helix/extensions/pubsub`, max 100 messages/min per extension +
  channel, 5 KB each, authenticated by an EBS-signed JWT with `role: "external"`, `channel_id` and
  `pubsub_perms.send: ["broadcast"]`
  (https://dev.twitch.tv/docs/api/reference/extensions#send-extension-pubsub-message).
- The Configuration Service is 5 KB per segment and is delivered on startup, not pushed to open panels
  (https://dev.twitch.tv/docs/extensions/building#using-the-configuration-service).
- Local/Hosted Test is visible only to test accounts and Twitch staff; the public sees the extension only
  after review and release (https://dev.twitch.tv/docs/extensions/life-cycle).
- Activation is per broadcaster and done by them.
- Viewer JWTs are HS256-signed with the extension shared secret; only the backend trusts their claims.
- No client secret or app access token is needed: PubSub needs the extension secret plus the client ID.

Streamer Hub (current behaviour, from the builder review):

- The app learns "live" from a Helix poll every 60 s (`src/store/streamStatus.ts`); there is no
  `stream.online` EventSub subscription.
- While it believes the channel offline, chat lines are discarded by `statsStore.recordMessage`.
- Chat lines carry receive time, not Twitch's `tmi-sent-ts`, in `ChatMessage.Timestamp` today.
- The Home "Start new stream" button starts a new app session, not a new Twitch stream.

## Approaches considered

- **A. Panel + Worker with KV + PubSub (chosen).** One small serverless service holds the secret, stores
  the per-channel snapshot, and pushes live updates. No machine to operate.
- **B. Panel + Configuration Service as the store.** Rejected: active panels are not reliably pushed new
  configuration, so the board would only refresh on page load; 5 KB and versioning add friction for no gain.
- **C. No backend at all.** Impossible: no chat access and nowhere to persist shared data.
- **D. OBS overlay.** Rejected by the owner — they want it inside Twitch.
- **E. Streamer's PC as host via a tunnel.** Rejected: PC and tunnel up 24/7, per-user setup, HTTPS and
  CORS complications.

## Design

### What counts as "first"

The credited viewer is the first **counted** chat message whose Twitch send time is at or after the
stream's `started_at`, counted once per Twitch stream (not per app session, so "Start new stream" cannot
grant a second first).

Because live is discovered up to 60 s late, the app keeps a rolling buffer of recent chat (10 minutes,
bounded, in memory) and elects the earliest buffered message at/after `started_at` when the stream is
confirmed. This is why the host must parse `tmi-sent-ts` into a new `ChatMessage.SentAtMs` (fallback to
receive time when the tag is missing): both sides then use Twitch's clock, immune to PC clock skew.

To be credited, the app must have been connected to chat before the stream started
(`chatConnectedSince <= started_at`). If Streamer Hub was opened mid-stream, or the stream began and ended
between polls, that stream credits nobody — no false firsts. A quiet start is fine: the first message after
`started_at` is credited whenever it arrives, as long as the app was watching.

Ignored exactly like the leaderboards: bots, the broadcaster, the app's own messages and ignored users.
Independent of the existing first-chatter perk; the perk keeps working unchanged.

### Repo layout

- `extension/` — static bundle: `panel.html`, `panel.js`, `panel.css`, `config.html`, `config.js`,
  `config.css`, `icon-*.png`.
- `extension/worker/` — Cloudflare Worker (TypeScript + `wrangler.toml`).
- `src/lib/firstChatter.ts` (+ `.test.mjs`) — buffer election and board building, pure.
- App integration: stats store, host RPC, settings card.
- `docs/extensions/README.md` — setup and review checklist.

### Counting in the app

- `UserStats` gains `firsts: number` (all-time and session); missing values migrate to 0.
- `statsStore` keeps the rolling buffer (login, display name, `sentAt`, ignored flags) even while the app
  believes the channel offline, and credits at most one first per `started_at`, persisted with the stats so
  a mid-stream reload cannot double count.
- A new `started_at` (new stream) opens a new election window.

### Publishing (app → Worker)

- Payload: top 20 by `firsts` — login, display name, avatar URL when the app already has it, count — plus
  `at`.
- The web app asks the host to publish (RPC `panel/publish`) after a first changes, debounced ≥ 5 s, once
  after startup when paired, and after "Reset everything" or a backup restore (publishing the empty or
  restored board).
- The **host** owns the pairing code and makes the HTTPS call: no CORS, retries continue while the page
  reloads, matching how the host already calls GitHub.
- Host retry with backoff, capped; the last error is exposed to the settings card.

### Pairing, rotation, unlinking

1. Settings > Connections > "First-chatter board": "Create pairing code" generates a random 10-character
   code (unambiguous alphabet), stores it on the host, and shows it once.
2. The streamer opens Extensions → this extension → Configure, pastes the code, saves.
3. Config calls `POST /pair` with `x-extension-jwt`; the Worker verifies the JWT, requires
   `role=broadcaster` and config mode, stores the mapping, and **revokes the channel's previous code**.
4. The app verifies with a `dryRun` publish and compares the returned channel id with its own broadcaster
   id (the host already resolves this via `CheckUserProfileAsync`).
5. "Disconnect" (and any rotation) calls `DELETE /board` authenticated **by the code**, which deletes the
   pairing and the published board. The app can never hold a broadcaster extension JWT, so `DELETE /pair`
   stays a Twitch-side/console path only; the code-authenticated delete is the real one.

Codes are write credentials: anyone holding one can overwrite that channel's board (public, low stakes).
Rotation and delete exist so a leaked code can be retired.

### Worker API

- `GET /board` — `x-extension-jwt`; verify, cache 60 s at the edge, return
  `{ linked: boolean, at: number|null, rows: [] }` from `board:<channelId>`.
- `GET /pair` — JWT (broadcaster); `{ paired: boolean }` for the Configure view.
- `POST /pair` — JWT (broadcaster, config mode), body `{ code }`; replace the channel's mapping, delete the
  old hash; 204.
- `POST /publish` — `Authorization: Bearer <code>`, body `{ rows, at, dryRun? }`; validate, write KV, send
  PubSub broadcast, 204.
- `DELETE /board` — `Authorization: Bearer <code>`; delete pairing and board; 204.
- Limits: ≤ 20 rows, name ≤ 40 chars, count 0–1,000,000, body ≤ 8 KB, one publish per code per 2 s.
- CORS only for `https://<clientId>.ext-twitch.tv`.
- Secrets: `EXTENSION_SECRET`, `EXTENSION_CLIENT_ID` in Worker env only.
- KV: `pair:<sha256(code)> → channelId`, `channel:<channelId> → { hash, at }`,
  `board:<channelId> → { at, rows }`.

### Panel UI (318 × 460)

- Header band with the board name; podium for 2nd, 1st, 3rd with medals and avatars; rows 4–8; small
  "Streamer Hub" footer.
- States: loading skeleton; **unlinked** ("This channel hasn't connected Streamer Hub"); linked but empty
  ("No firsts yet"); unavailable with retry; stale (> 24 h) note.
- Fixed dark blue panel in the reference's style; language from `onContext` (English/Arabic with RTL);
  reduced motion respected.
- Live: `Twitch.ext.listen('broadcast')` updates rows with a brief highlight for the new entry. Polling is
  a fallback only: on becoming visible when older than 5 minutes, otherwise every 15 minutes while visible.
- CSP-safe: no inline script, no external fonts, CSS in its own file.

### Config UI

One line explaining the flow, code input + Save, current link state, and Unlink (calls the Worker with the
JWT from the config view).

### Failure handling

- App or host offline: last snapshot stays; panel shows the stale note.
- Worker down: panel shows "unavailable" with retry; the app retries later.
- Pairing revoked or reset: publish returns 401; the settings card says "Pairing expired — create a new
  code".
- Reset everything / backup restore: publish the new (possibly empty) board right away, so the public board
  never shows deleted data.

### Security and privacy

- Secrets only in the Worker; JWT verified server-side; pairing requires broadcaster role; writes need the
  code.
- Only public Twitch display names, avatars and counts are stored; payload is escaped in the panel.
- No analytics, no viewer identity requests.

### Scale and free tier

- Workers free: ~100k requests/day; KV free: ~100k reads/day, 1k writes/day (confirm when planning).
- Reads collapse with the 60 s edge cache and the 15-minute fallback poll; writes are one per new first.
- Past the cap the Worker returns errors and every panel shows "unavailable" until the daily reset; the
  plan must state this and keep the fallback poll coarse enough for a small community.

### Twitch setup (owner, once)

1. Register the Extension: panel anchor only, configuration view, no Bits, no chat capabilities.
2. Panel height, Worker domain, upload the bundle.
3. Local/Hosted Test with test accounts. Release only (if the owner chooses it): review with privacy
   policy, ToS, screenshots, support email, then each broadcaster activates it and pairs.

## Tests

- Unit: election (message before/after `started_at`, quiet start, mid-stream start, bots, broadcaster,
  reload, new stream, "Start new stream" button), top-20 trim, payload validation, stale rule, escaping.
- Worker: routes with a KV stub and a known JWT secret (pairing rotation, delete, auth failures, rate limit).
- Panel: static preview from sample JSON, checked visually in dark/light and EN/AR, including the unlinked
  state.
- App: `npx tsc -b` and the full `npm test` suite stay green; one C# parser test for `tmi-sent-ts`.

## Rollout

- Extension 1.0.0; app version and changelog only when shipped, per the owner's rules.
- No changelog line while the extension is in testing.

## Calls made (owner can veto)

- All-time counts, no seasons.
- Top 8 shown, 20 stored.
- Fixed dark blue look, not the viewer's Twitch light theme.
- Avatars when the app has them, initials otherwise.
- English and Arabic.
- Publishing through the C# host rather than browser `fetch`.
- No in-app Home tab in v1.
- Skip a stream when the app cannot prove it was watching before the start (owner approved).

## Open decisions

- **Release scope** (owner is deciding): public Twitch release, or Hosted Test only for now. Nothing in
  the build changes until the review step — listing copy, privacy policy, screenshots and the submission
  are release-only work, so the plan builds the same product either way.

## Left to the builder

- Cloudflare account, worker name, `wrangler` config.
- Panel height (460 vs 496).
- Where the privacy policy and screenshots are hosted (GitHub Pages from this repo by default).
- Test wiring for the Worker (node:test with a KV stub is the default).
