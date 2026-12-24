# Streamer Hub: Technical & Architecture Handoff
 
**Version:** `v0.4.32` (unreleased work on main: the first-chatter panel, see 6d)
**New session? Start with section 6e** (shared chat, built but uncommitted as of its note), then 6d (first-chatter panel), 6b (where the last release session ended), 6c and 6a.  
**Repository:** [Zeen1th/streamer-hub](https://github.com/Zeen1th/streamer-hub)  
**Target Platform:** Windows 10/11 (64-bit), Microsoft WebView2 Runtime, OBS Studio 28+  

---

## 1. System Overview & Architecture

Streamer Hub is a local-first desktop companion for Twitch broadcasters. The system consists of two primary layers connected by a typed JSON-RPC communication bridge:

```
┌────────────────────────────────────────────────────────┐
│                   Desktop Host (.NET 8)                │
│                                                        │
│  - Form & WebView2 Shell (MainForm.cs)                 │
│  - Host Controller (HostController.cs)                 │
│  - Twitch IRC & Helix Client (TwitchIrcClient.cs)      │
│  - Local HTTP & WebSocket Server (ChatOverlayServer)   │
│  - Plain-text File Synchronizer & JSON Store           │
└───────────────▲────────────────────────▲───────────────┘
                │ Typed RPC (JSON/IPC)   │ WebSocket / HTTP
┌───────────────▼────────────────────────▼───────────────┐
│               Frontend & Web Endpoints                 │
│                                                        │
│  - In-App UI: React 19 + TypeScript + Tailwind         │
│  - OBS Overlay: http://127.0.0.1:49178/chat-overlay    │
│  - OBS Dock:    http://127.0.0.1:49178/obs-chat.html   │
└────────────────────────────────────────────────────────┘
```

### 1.1 Desktop Host Layer (`core/`)
- **Runtime**: .NET 8 Windows Forms, PerMonitorV2 High DPI mode, C# 12 nullable enabled.
- **WebView2 Browser**: Embedded Edge/Chromium runtime with transparent background support and hardware acceleration.
- **Local HTTP / WebSocket Server (`ChatOverlayServer.cs`)**:
  - Binds strictly to `http://127.0.0.1:49178/`.
  - Serves static build assets from `dist/` (or `wwwroot/`).
  - Broadcasts chat messages, settings changes, and clear events via WebSockets to connected OBS browser sources and custom docks.

### 1.2 Frontend Application (`src/`)
- **Framework**: React 19, TypeScript 5, Vite 6, Tailwind CSS 3.
- **State Management**: Zustand stores with localized localStorage caching:
  - `obsChatStore.ts`: Manages dock messages, dock settings, and moderation commands.
  - `chatOverlayStore.ts`: Manages canvas layers, design tokens, presets, and multi-overlay instances.
  - `autoReplyStore.ts`: Manages automated chat triggers and rule matching.
  - `sequenceStore.ts`: Manages multi-step macro sequences.
  - `connectionStore.ts`: Tracks Twitch broadcaster and bot connection states.

---

## 2. Core Features & Key Subsystems

### 2.1 OBS Streamer Chat Dock (`/obs-chat.html`) & Chat Tab
- **Purpose**: A low-latency chat client designed specifically for streamers to dock inside OBS Studio (**Docks -> Custom Browser Docks...**) or keep on a second monitor.
- **Bottom-to-Up Layout**:
  - Implemented using flex column reverse-flow geometry:
    ```tsx
    <div className="min-h-full flex flex-col justify-end">
      <div className="flex-1 min-h-0" />
      <div className="space-y-1">
        {messages.map((m) => <ChatMessageRow key={m.id} message={m} />)}
      </div>
    </div>
    ```
  - When chat is quiet, messages remain at the bottom above the input box rather than floating at the top.
  - As new messages arrive, they slide upward with `animate-chat-in` (translateY from 6px to 0px over 140ms).
- **Streamer Self-Sent Messages (`PublishSelfChatMessage`)**:
  - Twitch IRC does not echo a client's own `PRIVMSG` back to the sender.
  - In `HostController.cs`, `SendChatMessageCoreAsync` immediately broadcasts the outgoing message locally with `isSelf: true`:
    - Posted to the in-app Chat tab via `Events.TwitchChatMessage`.
    - Pushed to the WebSocket server to update all open OBS docks and overlays.
  - `autoReplyStore` ignores `isSelf: true` messages to prevent automated infinite loops.
- **Username Luminance Scaling**:
  - User-selected Twitch name colors frequently fail contrast checks on dark backgrounds.
  - `ensureReadableColor(hex)` computes relative luminance $Y = 0.2126R + 0.7152G + 0.0722B$.
  - If $Y < 0.35$, RGB values are scaled upward proportionally along their hue vector to guarantee $\ge 4.5:1$ contrast against the dark background.
- **Bilingual Font Rendering**:
  - Arabic text uses `Cairo` (`sans-serif`).
  - English and numbers use `Barlow` (`sans-serif`).
  - Mixed BiDi messages render with natural unicode bidirectional isolation.

### 2.2 Streamer Quick Moderation Tools & Robust Timeout Architecture
- Every message row features a hover action bar with 5 immediate moderation tools:
  1. **Mention** (`#38bdf8`): Copies `@username` into the chat input field.
  2. **Shoutout** (`#a855f7`): Dispatches `POST /helix/chat/shoutouts`.
  3. **Timeout 60s** (`#f59e0b`): Dispatches `POST /helix/moderation/bans` with `duration: 60`.
  4. **Ban** (`#f43f5e`): Dispatches `POST /helix/moderation/bans` without duration.
  5. **Delete** (`#ef4444`): Dispatches `DELETE /helix/moderation/chat` with `message_id`.
- **Direct User ID Resolution & Chatter Mapping**:
  - UI action buttons pass `message.userId || message.userLogin || message.username` directly, avoiding unnecessary username-to-ID network calls.
  - The host maintains an in-memory `_knownChatters` dictionary mapping `userId`, `userLogin`, `displayName`, and normalized Arabic display names from incoming IRC `PRIVMSG` tags. Non-broadcaster chatters with Arabic or non-ASCII names are resolved immediately without relying on `/helix/search/channels` (which only indexes broadcasters).
- **Automatic OAuth Token Refresh on HTTP 401**:
  - Twitch user access tokens expire after ~4 hours. While the IRC TCP connection stays open via PING/PONG, Helix HTTP calls would fail with HTTP 401 Unauthorized.
  - All Helix requests are executed through `SendHelixWithRetryAsync`, catching 401 responses, invoking `TokenRefreshRequested`, persisting the refreshed token to disk via DPAPI, updating the in-memory bearer token, and retrying the request seamlessly.
- **Resilient Moderator Timeout (`SmartModTimeoutAsync`)**:
  - Direct timeout is attempted first. If Twitch reports the user is a moderator, they are temporarily unmodded.
  - A 4-step progressive propagation delay (`[1000, 1200, 1500, 2000] ms`) accommodates Twitch edge cluster sync delays before re-attempting timeout.
  - On timeout failure, moderator status is rolled back immediately (or enqueued to `_remodManager` for persistent retry).
  - Once timed out, remodding is scheduled with a safety buffer after the timeout expires.
- **ChatClear Synchronization & CLEARCHAT Tag Fallback**:
  - `TwitchClearParser` supports standard `target-user-id` tags as well as trailing `:targetuser` IRC parameters, preventing whole-room wipes when target tags are omitted by Twitch.
  - Chat clear logic in `obsChatStore.ts` and `chatOverlayStore.ts` matches against `userId`, `username`, `userLogin`, and `displayName`, ensuring timed-out chatter messages are instantly removed regardless of display language or IRC casing.
- **Activity Logging**:
  - Failed moderation calls are logged via `Log("moderation", ...)` in `HostController.cs` and displayed in the UI Activity Log.

### 2.3 Multi-Overlay Profile Manager (`ChatOverlayBar.tsx`)
- Located above the chat overlay canvas editor in the **Overlay** tab.
- Allows streamers to maintain multiple separate overlay designs (e.g. "Default", "Gameplay Minimal", "Just Chatting Box").
- URL format:
  - Default: `http://127.0.0.1:49178/chat-overlay.html`
  - Profile: `http://127.0.0.1:49178/chat-overlay.html?id=<overlayId>`
- Provides 1-click **Copy URL**, **Copy Settings**, **Paste Settings**, **Rename**, and **Delete**.

### 2.4 One-Time Re-authentication Prompt Modal (`ReauthPromptModal.tsx`)
- **Background**: Twitch Helix `POST /helix/moderation/bans` requires the `moderator:manage:banned_users` OAuth scope. Users who authenticated on earlier releases hold tokens lacking this permission, causing bans and timeouts to fail with HTTP 403 Forbidden.
- **Behavior**:
  - Automatically mounts in `App.tsx`.
  - Checks `localStorage.getItem('streamer-hub-reauth-prompt-v0.3.0')`.
  - If missing, presents a clean, informative dialog with a direct **Re-authenticate with Twitch** action (`rpc.invoke(Channels.TwitchAuthorize)`).
  - Sets the storage key to `'true'` upon dismissal or authorization so it is shown only once.

### 2.5 AI Reply Studio & Persona Engine
- **Agent Identity & Persona Customization**:
  - AI replies feature structured persona inputs:
    - `agentName`: Identity acknowledged by the model when replying or mentioning itself.
    - `agentRole`: Personality, style, tone, and character background.
    - `agentContext`: Stream rules, lore, inside jokes, and broadcaster facts.
    - `aiInstructions`: Custom behavioral guidelines and output constraints.
  - Persisted reliably to disk through the `AutoRepliesSave` channel.
- **Arrodes (`🪞 أروديس`) Exclusive Preset**:
  - Features the omniscient silver mirror from *Lord of the Mysteries* as the primary built-in persona preset with rich Arabic and English stream context.
- **Custom Persona Presets**:
  - Saved to persistent local storage (`streamer-hub-ai-custom-presets`).
  - Supports 1-click application, instant disk flushing, and deletion.
- **Integrated AI Global Cooldowns**:
  - Master protection controls (`globalAiCooldownSeconds` and `globalAiUserCooldownSeconds`) are accessible directly inside:
    1. **AI Reply Studio (`AiReplyStudioView.tsx`)**: Full sliders, numeric inputs, and preset chips.
    2. **Reply Inspector (`CommandsView.tsx`)**: Quick-edit card when selecting any AI reply.
    3. **AI Command Toolbar (`CommandsView.tsx`)**: Top header banner when viewing `group === 'ai'`.
- **Anti-Duplicate Multi-Reply Guard**:
  - In-flight message tracking in `AutoRepliesGenerate` and frontend stores rejects duplicate trigger events during message bursts.
- **Bot Account Sender Selection**:
  - Automatic resolution between Broadcaster and Bot account tokens with debug switching support.

### 2.6 Prepared Replies, Commands & Title Changer Execution
- **Broadcaster Command Support**:
  - Previously, incoming broadcaster IRC messages were marked `isSelf = true` in `HostController.cs` and ignored by `isSenderIgnoredForAutoReply`. Broadcasters are now permitted to trigger their own commands, auto-replies, and title changer updates directly from Twitch chat.
- **Robust Command Matching (`matchesAutoReply`)**:
  - **Case-Insensitive**: Matches regardless of chatter casing (e.g. `!Discord` matches `!discord`).
  - **Command Prefix Flexibility**: Allows triggers configured with or without leading `!` (e.g., `discord` matches `!discord`, and `!discord` matches `discord`).
  - **Command Arguments**: Supports trailing parameters and mentions (e.g., `!discord @viewer`).
  - **Counter Deltas**: Supports trailing values (e.g., `!death+ 1`, `!death+1`, `!death- 2`).
- **Loop Prevention**:
  - Only synthetic messages generated locally by the app (`PublishSelfChatMessage`, `id: self-*`, `isSelf: true`) and messages originating from the connected bot account are ignored, preventing echo loops while leaving human chatters and the broadcaster fully operational.

### 2.6c Sequence If / Else Steps
- New step type `if` (`SequenceStep.ifCondition/ifOption/ifThen/ifElse`, mirrored in `core/Rpc/Contracts.cs`). It checks the result of the nearest earlier duel / streamer-duel / poll step and runs the Then (true) or Else (false) list; branches can hold any step except another If.
- The runner (`executeSequence` -> inner `runSteps`) **waits** for the game to finish (cap `IF_WAIT_CAP_MS` = 15 min). Duel outcomes come from `duelGameManager.startDuel().outcome` (win/loser/challengerWon, `no_winner`, or `null` when cancelled); polls use `waitForPollOutcome` + `evaluatePollOutcome` (winner / tie / none). No usable result (no earlier game, cancelled, mismatched condition) skips the If and logs why.
- Conditions: `duel_challenger_won`, `duel_opponent_won` (= streamer won in a streamer duel), `duel_no_winner`, `poll_winner_is` (+`ifOption`), `poll_tie`, `poll_no_votes`.
- UI: `SequenceStudioView.tsx` `EditSubActionModal` (If section + `IfBranchEditor`); Done is disabled until a game step exists above. In the sub-action list the If row shows its Then / Else steps as bullet points underneath (double-click edits). If is also in the Add dropdown and right-click menu. An If directly under a mini game / poll is *attached*: it is indented under it, a newly added If snaps in right under the nearest game, and moving or dragging the game carries its attached Ifs (`src/lib/stepGroups.ts`).

### 2.6d Duel Shield (reworked in v0.4.12)
- Timeout Duel and Streamer 1v1 steps have a "Shield" editor (roles + named viewers + replies): `duelProtectedUsers`, `duelProtectedRoles`, `duelProtectedMessage`, `duelProtectedUserMessages`. A shielded viewer is **not blocked**: the duel is played for real (coin flip or trivia). Every timeout the duel would apply goes through `DuelGameManager.timeoutUnlessShielded`; if the loser is shielded there is no timeout and the shield message is sent instead (`DEFAULT_PROTECTED_MESSAGES`, tokens `{challenger}` `{opponent}` `{protected}` `{winner}` `{loser}`). If the shielded viewer wins, the duel behaves normally. This also covers a trivia timer expiring (both players are checked) and a shielded Streamer 1v1 challenger who loses.
- Roles come from the last chat message seen per chatter (`chatterStore`), names match case-insensitively (`src/lib/shield.ts`). Each shielded viewer can have their own reply (`protectedUserMessage`); the default reply covers everyone else.
- Viewer duels can no longer target the broadcaster (use the Streamer 1v1 step).
- **Moderation step shield**: Smart Timeout, Timeout and Ban steps carry `modProtectedUsers/Roles/Message/UserMessages`. `sequenceRunner` asks the `isModerationProtected` sink (implemented in `sequenceStore`); a protected target is skipped (not an error), the optional reply is sent, and the sequence continues. The editor reuses the same shield panel as duels.

### 2.6e Commands Table & Inspector
- Table columns: Command (the item's name; counters add their `!command` underneath; reply rows use their trigger word), Type (badge, count / studio button, and trigger icons for sequences: 🪙 channel points, 💬 chat, 🔥 raid, ❤️ follow, ⚡ watch streak, ⚠ no trigger), Who, CD. Writes/Last columns were removed.
- Inspectors show only main controls: Reply = enable, studio launcher, triggers, who can use, cooldown (response type, who replies, per-user cooldown, AI limits and chatter overrides live in the studios). Counter = name, live count, actions launcher and the two output switches; file path, title template/apply/detach and keybind sit under a collapsed `MoreSettings`. Sequence = studio launcher + test run, trigger summary, cooldown (legacy trigger fields under `MoreSettings` only for sequences without a trigger list).

- Reply triggers are shown exactly as typed (no forced `!`) in the table, inspector and both reply studios. Text fields follow what is typed: `fieldDir` in `src/lib/textDirection.ts` picks RTL/LTR from the first real letter (skipping `{tokens}`, digits and emoji); the shared `Input` and every message textarea use it, and a caller can still force `dir`.

- **Sub-action menus** all render from one catalog, `src/lib/subActionCatalog.ts` (categories Chat & Twitch, Moderation, Audio & Voice, On Stream (OBS), Games & Polls, Logic & Flow, Counters, Notes; short bilingual labels, descriptions and search keywords). The Add menu, the search box and the right-click menu use `groupSubActions()`; icons/colours are in `SUB_ACTION_STYLE` in `SequenceStudioView.tsx`. A new sub-action is added to the catalog once (a test checks every step type is in it).
- **Chat overlay settings** (`ChatSettingsPanel.tsx`) are tabs (Presets, Layout & Motion, Bubble, Name & Avatar, Text & Emotes, Filters, OBS) built from `SECTION_TAB` / `SECTION_ORDER`; clicking a part on the canvas switches to its tab. New **`avatar.gap`** (space between avatar and name/message, `--co-avatar-gap`); overlays saved before it keep their old spacing because it defaults to the bubble's horizontal padding when missing (the C# side stores the settings blob untouched, so no host change). The inline-username **colon** is now its own `.co-colon` element in the header (it used to be `::after` of the name, so it followed the name's script and sat on the avatar side for Latin names on a right-to-left card); it now always sits on the side facing the message.

- **OBS pages update themselves**: an OBS browser source loads a page once and only reconnects its socket when the app restarts, so after an update it kept running the old overlay code (v0.4.16's colon and spacing fixes did not show in OBS until the source was refreshed). `ChatOverlayServer` now sends an `app-version` envelope first to every overlay page (chat overlay, OBS dock, votes, image/clip); each page compares it with `__APP_VERSION__` (defined by `vite.config.ts` from `package.json`) in `src/lib/overlayVersion.ts` and reloads once per reported version (`sessionStorage` guard, no loops; unknown versions or blocked storage never reload). Pages built before this existed ignore the unknown envelope, so they need one manual refresh (Refresh cache of current page in OBS, or Reload OBS in the app).
- **Inspector resize** follows the real layout direction (`getComputedStyle(handle).direction`), not the language: the page stays left-to-right in Arabic, and the Chat inspector used to invert its drag when the language was Arabic. Defaults are wider (Commands 380, Chat 520); widths users already dragged to are kept.

- **Counter "set to a number" command** (`!set 6000`): optional fourth command on every counter, `Counter.commands.set` (`enabled` default **off**, `commandName` default `<slug>set`, `permission` default **mod**, cooldown). Configured in the counter's Actions studio (`SetCommandCard` in `CounterActionsGridView.tsx`). `counterStore.handleChatMessage` checks it after the three fixed commands and `applySet` sets the exact value; the number comes from `parseCounterValue` (`counterRules.ts`: whole digits only, Arabic-Indic and Persian digits and thousands separators accepted, 0 to 999,999,999; anything else is ignored with a log line and does not use the cooldown). It is not part of `CounterAction` on purpose (that type also drives keybinds and sequence steps). Counters saved before it existed have no `set`; the C# `CounterConfig.Set` default and `defaultSetCommand` fill it in as disabled. Not added to sequence Counter steps or to the older `CounterConfigPanel`.

- **Counter outputs live inside the counter page** (`CounterOutputsSection.tsx`, shown under the four command cards in `CounterActionsGridView`): the OBS text file (enable, path + browse, an editable multi-line text with clickable tokens and examples, live preview, Write now + status), the Twitch title (enable, template with `{title}`, preview, apply / detach, live title) and the keyboard shortcut. The side panel keeps only the quick on/off rows and points to the counter page (the old collapsed "More settings" and the file-text field that could not be edited are gone). `renderTemplate(template, count, username, currentTitle, counterName)` supports `{count}` and its alias `{counter}`, `{name}`, `{username}`, and for titles `{title}`/`{current_title}`; `{counter}` is recognised everywhere `{count}` is (title base extraction, `hasCounterPattern`).

### 2.6f Automatic Updates & What's New
- Settings -> System -> Updates: "Install updates automatically" (default on, `localStorage` `streamer-hub-auto-update`), Check now, and a What's new button. Logic in `updateStore.ts` (`runAutoCheck`) + `src/lib/autoUpdate.ts` (`decideAutoUpdate`).
- A check runs ~8s after launch and every 6h. An update found right after launch installs after a 15s cancelable countdown (`AutoUpdateToast`); one found mid-session only shows "will install next launch", so a live stream is never restarted. The same version is not auto-retried within 24h (a failed installer relaunches the old app), and Cancel skips it for the session. Disabled in the browser preview.
- The What's New window can be reopened any time: click the version number in the title bar, or Settings -> System -> Updates -> What's new (it then lists every bundled version).
- After an update the app shows `WhatsNewDialog` once, in the user's language (RTL for Arabic). Content is bundled in `src/lib/changelog.ts` (works offline); last seen version is stored in `streamer-hub-last-seen-version`, skipped versions are all listed, and a brand-new install shows nothing.
- **Every release must add a bilingual entry to `CHANGELOG` in `src/lib/changelog.ts`** (step 1 of the release checklist below). `changelog.test.mjs` fails if the `package.json` version has no entry or the English and Arabic bullet counts differ.

### 2.6g Run Another Sequence (sub-action)
- New step type `run_sequence` (`sequenceId`, `waitForSequence`, default wait) calls another sequence as a sub-action, also usable inside If branches. The called sequence runs for the same user/input/source, ignoring its own enabled switch, triggers and cooldown, so triggerless "library" sequences work. The commands list marks such sequences with ↪ instead of the no-trigger ⚠ (`CommandRow.isCalled`).
- Loops and depth are guarded in `sequenceRunner.ts` (`callStack` on the context, `sequenceCallBlockReason`, max depth `MAX_SEQUENCE_CALL_DEPTH` = 5): a sequence already on the stack cannot be called again. A called sequence that stops early is logged, and the caller continues. With "wait" off the call is fire-and-forget.
- The older "Run Command" step used to only write a log line. It now starts the sequence whose chat trigger matches (e.g. `!sound`), with the same loop guard (`executeCommand` sink in `sequenceStore.ts`).

### 2.6h Repeating Timers (Nightbot-style messages)
- New sequence trigger `timer` (`ActionTrigger.intervalMinutes`, default 30, 1 to 1440; `minChatMessages`, default 5). A sequence with a Timer trigger runs itself on that interval, so a streamer can build socials/reminders out of several Send Chat Message steps with Wait steps between them (no chat flood). Studio -> Presets -> "Timed chat messages" creates a starter.
- Engine: `sequenceStore.tickTimers()` (called every 5s from `App.tsx`). A timer first counts from when it is first seen while Twitch is connected, fires when the interval has passed AND at least `minChatMessages` non-self chat messages arrived since its last run (`shouldFireTimer` in `src/lib/sequenceTimers.ts`), waits for chat otherwise, and restarts its interval after a Twitch reconnect instead of firing a backlog. It runs with the channel name as `{username}` and source `timer`; the sequence's own cooldown still applies and a still-running sequence is not started twice.
- In the commands list a timer shows ⏱ and "Every N min".

- Studio dropdowns (Add sub-action, Add trigger, search results, Presets) and the right-click menu are height-capped and scrollable (`fitMenuToViewport` in `SequenceStudioView.tsx`): they never run past the window or the clipping panel, which used to cut off the end of the list at high UI scale.

### 2.6i Undo / Redo (Ctrl+Z)
- Covers every command: sequences (steps, triggers, settings, add/delete), prepared & AI replies, and counter settings. Counter live counts are ignored (they keep counting) and survive an undo. History lives in memory (100 steps, cleared on restart) and starts when the saved commands finish loading (`undoManager.arm()` in `App.tsx`).
- `src/lib/undoHistory.ts` is the pure snapshot history (quick edits to the same item within 1s merge into one step, so typing a name is one undo); `src/lib/undoSnapshot.ts` serializes snapshots and labels changes; `src/store/undoStore.ts` subscribes to the three stores and applies a snapshot through `restoreSequences` / `restoreRules` / `restoreCounters`, which save what differs and delete what is gone on the host.
- Keys (Commands tab only): Ctrl+Z undo, Ctrl+Y or Ctrl+Shift+Z redo. Shortcuts read the key through `src/lib/shortcutKey.ts`: with an Arabic keyboard layout `event.key` is 'ئ' for the Z key, so comparing the typed letter silently killed Ctrl+Z/Y (and the zoom hotkeys) for bilingual users; non-Latin keys now fall back to the physical `event.code`, Latin keys are used as typed (AZERTY/Dvorak keep working). Use `shortcutKey(e)` for any new shortcut. Ignored while typing in a field (the field's own undo works) and while a dialog is open. Toolbar has Undo/Redo buttons, and `UndoToast` says what was undone. Alert Studio settings are not covered.

### 2.6j OBS Chat polish: emotes, slash commands, gifts
- **7TV (and BTTV/FFZ) everywhere**: `EmoteRegistry.cs` now loads 7TV's global set plus the channel set (channel wins; 2x webp) and re-checks every ~6 h. Providers are pushed to the chat overlay and OBS dock over the overlay WebSocket (`emotes` envelope) and to the app as `twitch/emotes` + `chat/get-emotes` (`src/store/emoteStore.ts`), so the in-app Chat tab renders third-party emotes too. Per-provider toggles are the overlay settings' `emotes` flags. Messages render inline (emote-only messages are enlarged).
- **Chat box** (`src/components/chat/ChatComposer.tsx`, used by the dock page `obs-chat.tsx` and the Chat tab): suggestions for `/commands`, `@names` (recent chatters) and `:emotes`, Tab/Enter/arrows to pick, Esc to dismiss, and an emote picker button. Logic is pure in `src/lib/chatInputAssist.ts`.
- **Slash commands** run on the host (`core/Host/ChatCommandProcessor.cs`): `/timeout|/to user [10m] [reason]`, `/untimeout`, `/ban`, `/unban`, `/clear`, `/mod`, `/unmod`, `/vip`, `/unvip`, `/shoutout|/so`, `/help`. Unknown `/x` is reported, never sent to chat; `//` and plain text pass through. The dock (`send-chat` WS) and the Chat tab (`chat/send-input`) share `HostController.HandleChatInputAsync`; sequences/auto-replies still use `twitch/send-chat-message` unchanged. Results appear as a notice line in both (`notice` envelope / `chat/notice` event).
- **Gifts strip**: `TwitchUsernoticeParser.TryParseGift` reads `subgift` / `submysterygift` (and anon*) USERNOTICEs; per-recipient notices of a bundle are skipped. Pushed as `twitch/gift` + `gift` WS envelope (last 5 replayed to a newly opened dock), shown by `GiftStrip` at the top of the dock and the Chat tab for 90 s (max 3). Bits/resubs/follows are not shown.

### 2.6k Home dashboard, widgets and leaderboards (v0.4.12)
- `src/components/tools/home/HomeView.tsx` renders a 12-column grid of widgets from `useHomeLayoutStore` (`src/store/homeLayoutStore.ts`, localStorage `streamer-hub-home-layout-v2`). Pure layout logic (defaults, presets, add/remove/resize/move/nudge, normalization) is in `src/lib/homeLayout.ts`. **Customize** turns on edit mode: drag cards (native HTML5 DnD) or use the arrows, choose a width (S/M/L/Full where the widget allows it), remove, or add from a gallery. The three profile buttons apply `LAYOUT_PRESETS`.
- Widgets live in `home/widgets/` and register in `widgetRegistry.tsx`: `pulse` (tiles, user-picked and reorderable, config `tiles`), `activity` (SVG area chart of messages/min), `feed`, `leaderboard`, `counter`, `title`, `keybinds`, `reply`, `overlay` (the last five are the old Home modules, extracted), `quickrun` (runs a sequence via `sequenceStore.runSequence`) and `checklist`. Each widget renders its own `WidgetCard` (edit chrome included) and gets `config`/`setConfig` stored on its layout item. All Home text is in `homeText.ts` (EN + AR).
- **Stats** (`src/store/statsStore.ts`, pure helpers and tests in `src/lib/stats.ts`): per-viewer tallies (messages, duel wins/losses, gifts, redemptions, points) kept both for "this stream" and all time, an event feed, and messages-per-minute buckets, persisted to localStorage (`streamer-hub-stats-v1`, saved 2 s after changes, all-time capped at 2500 viewers). Fed by `App.tsx` (chat), `statsStore` itself (follow, raid, gift, redemption, watch streak events; gifts de-duplicated by event id) and `sequenceStore.executeDuel` (duel winners). A session older than 8 h at launch is archived (all-time only). Bots (`KNOWN_BOTS`) are always hidden from leaderboards and the streamer unless "Include me" is ticked. "Post to chat" sends the top 5 through `twitch/send-chat-message`. Counting starts at the v0.4.12 install; nothing is backfilled.

### 2.6l Fluent theme and native Mica (v0.4.12)
- Settings > Appearance has a third option, **Fluent** (`ThemePreference = 'fluent'`, a *skin* on the dark base: `data-skin="fluent"` on the root and the app shell, resolved theme stays `dark`). `src/styles/fluent-skin.css` sets tokens (navy palette, Segoe UI, 7-11px radii, indigo accent unchanged) and `src/styles/fluent-skin.generated.css` re-colors the many hard-coded `bg-[#...]` classes into see-through veils. **Regenerate it with `npm run gen:skin`** (`scripts/gen-fluent-skin.mjs`) after adding hard-coded colors. Title bar, action bar and sidebar carry `data-chrome` so Fluent can make them glass.
- **Native Mica** (`core/MainForm.cs`, `TryEnableMica`): on Windows 11 22H2+ the form asks DWM for the Mica backdrop, extends the frame into the client area, turns the WebView2 background transparent and sets caption/border colors to none (otherwise a light caption band and border flash when the window is restored or re-activated; `WM_NCACTIVATE` is also passed `lParam = -1`). The host injects `window.__nativeBackdrop = 'mica'`; `App.tsx` turns that into `data-backdrop="mica"`, and Fluent then lets the page background be transparent. Other Windows versions keep the solid window. Dark/Light paint opaque backgrounds, so they look the same.
- The old `ember` theme value (never shipped) migrates to `fluent` in `settingsStore`. The title bar logo was removed.

### 2.6m Settings durability, backups and restore (v0.4.13)
- Why: a user lost every command and counter after a crash during a display driver removal. The old `SettingsStore.Load()` swallowed any read error and returned an empty document, and the next save overwrote `settings.json`.
- `core/Storage/SettingsStore.cs`: saves go through `WriteDurably` (write-through + `Flush(true)`) into `settings.json.tmp` and are then moved over `settings.json`. Before replacing, a *valid* current file is copied to `settings.json.bak` (a damaged file never overwrites it). `MaybeSnapshot` copies the file into `%APPDATA%/StreamerHub/backups/settings-<time>.json` at most every 6 h (last 8 kept) and only when there is real data (counters, replies or sequences).
- Load recovery: if `settings.json` is missing or unreadable it is moved to `settings.corrupt-<time>.json` (last 5 kept) and the first valid candidate of `.tmp`, `.bak`, newest snapshot is restored. `TakeRecoveryNotice()` (one-shot) is returned in `settings/get-state` as `recovery`; `App.tsx` shows an amber banner (`recovery.*` strings). A first run never reports anything.
- Restore button: Settings > System & Window Behavior > **Backups** (`BackupsCard.tsx`). `settings/list-backups` lists copies that hold user data (`last`, `pending`, `snapshot`, `before-restore`); `settings/restore-backup {name}` accepts only listed names, saves the current file to `backups/before-restore-<time>.json` (last 5 kept, so a restore can be undone), makes the backup live and calls `RelaunchApp()` (hidden PowerShell waits for the process to exit, then starts the exe; the form closes through `ExitForUpdate` so close-to-tray cannot keep it alive). The restart is needed because the overlay server, hotkeys and Twitch connection read settings once at startup.
- Not covered: the web side's localStorage (theme, Home layout, stats, known chatters) is not backed up. Tests: `tests/StreamerHub.Task4Tests` (recovery, listing, restore).
- **Support playbook for a user who already lost settings (pre-0.4.13 builds had no backups)**: the data may survive in a Windows restore point. Have them run `scripts/recover-settings.ps1` from an Administrator PowerShell (`powershell -ExecutionPolicy Bypass -File recover-settings.ps1`; add `-SettingsPath` if the profile differs). It checks every shadow copy and drops each `settings.json` it finds on the Desktop as `settings.from-<date>.json`; the big one (tens of KB) is the real data, ~1 KB means empty. They then quit the app from the tray, rename the current `settings.json`, copy the good file in as `settings.json` and start the app. The Previous Versions tab did not list the snapshots in the case that prompted this, so the script (mklink to each `DeviceObject`) is the reliable route. Never ask users to run a full System Restore (it does not restore AppData files and rolls back drivers).
- Do not commit user-supplied `settings.json` files (they contain the OBS WebSocket password); `/settings.json` is in `.gitignore`.

### 2.6b UI Scale & Default Window Size
- The UI scale is applied as native WebView2 page zoom (`window/set-zoom` -> `WebView2.ZoomFactor` in `HostController`), not CSS `zoom`: layout, viewport units and mouse coordinates stay consistent. The browser preview (no host) still falls back to CSS zoom. Because `innerWidth` shrinks when zoomed, auto scale multiplies it back by the applied zoom (`calculateAutoScale(appliedZoom)`).
- The Settings scale slider only shows a draft value while dragging and applies the zoom on release (`Slider` `onCommit`); re-zooming mid-drag moved the slider under the pointer and made the value jump.
- Default UI size is 110% (`DEFAULT_UI_SCALE`, custom mode) for anyone without a stored choice; "Reset" returns to 110%. The titlebar no longer shows the scale %, the theme toggle, and the action bar no longer has the Connected pill (the sidebar shows the account).
- `src/lib/uiScale.ts`: Auto scale is monitor-height based (>=2000px: 1.35x, >=1350px: 1.25x, <900px or <1600 wide: 0.9x, else 1.0x) and capped so the window keeps >=1100 CSS px of layout width (0.05 steps, never below 1.0 on large monitors).
- `MainForm.cs`: first launch opens at ~75% of the screen working area (1280x800 .. 2200x1300). Users whose saved size is still exactly 1280x800 are moved to that default once (`WindowSettings.SizeUpgraded`).

### 2.7 Alert Studio: Luma Key Video Editor & Transparent Compressor (`core/Media/AlertCompressorService.cs`)
- **Purpose**: A comprehensive video processing studio providing two dedicated workflows:
  1. **🎬 Luma Key Video Editor**: Adobe Premiere-grade luminance keying to strip solid black or white backgrounds from alerts, memes, overlays, and VFX, outputting transparent video with full alpha channel.
  2. **📦 Alert Compressor (<30MB)**: High-performance constrained quality compression keeping large alert animations under StreamElements' 30MB upload limit without losing alpha or audio.
- **Interactive Real-Time Video Editor (`AlertCompressorView.tsx`)**:
  - **Live HTML5 Canvas Shader Engine**:
    - Video frames are drawn to an interactive `<canvas>` element and processed in real time (<1.5ms per frame) during 60 FPS playback.
    - Computes ITU-R Rec. 601/709 luminance: $Y = (0.299R + 0.587G + 0.114B) / 255.0$.
    - Applies smooth transparency ramp:
      $$|Y - \text{threshold}| \le \text{tolerance} \implies \alpha = 0$$
      $$\text{tolerance} < |Y - \text{threshold}| < \text{tolerance} + \text{softness} \implies \alpha = 255 \times \frac{|Y - \text{threshold}| - \text{tolerance}}{\text{softness}}$$
    - Sliders react instantaneously during playback and when scrubbing or paused.
  - **View Modes**:
    - **Keyed Result**: Full transparency applied with the chosen preview background.
    - **Before / After Split Screen**: Interactive A/B comparison slider (25%, 50%, 75% presets) showing original untouched source on the left and luma-keyed video on the right.
    - **Original Video**: Unmodified source footage.
  - **Transparency Testing Backgrounds**:
    - Checkerboard grid (transparent indicator).
    - Green Screen (`#00FF00` chroma green).
    - Solid Black (`#000000`).
    - Solid White (`#FFFFFF`).
    - Custom Color Picker (e.g. game backdrop emulation).
  - **Playback & Frame Stepping Controls**:
    - Play / Pause (click canvas or button).
    - Timeline scrubber slider with millisecond time display.
    - Precise frame stepping buttons (`-0.1s` and `+0.1s`).
    - Continuous Loop and Audio Mute toggles.
  - **Adobe Premiere-Style Keying Controls & Presets**:
    - **Modes**: Key Out Dark (targets $Y=0.0$), Key Out Bright (targets $Y=1.0$), Custom Luminance Center ($0.0 \dots 1.0$).
    - **Threshold / Cutoff**: Luminance tolerance range made 100% transparent.
    - **Feather / Softness**: Edge blend width preventing jagged artifacts.
    - **Invert Transparency**: Flips keying mask.
    - **Key Type** (`keyType`): `luma` (brightness) or `color` (chroma, `keyColor` hex, eyedropper-pick from the preview). Color key exports via FFmpeg `colorkey`; Tolerance/Feather sliders drive both types.
    - **Rotate** (`rotation` 0/90/180/270): Lossless pixel remap (`transpose`/`hflip,vflip` before keying); canvas preview uses a matching transform.
    - **Bitrate** (`videoBitrateK`, WebM only): Auto = CRF 18; Custom sends `customMaxBitrateK` and the host uses bitrate-targeted VP9 (`-b:v`, `-maxrate 1.5x`, no CRF). ProRes ignores it.
    - **Checkerboard**: two-tone `repeating-conic-gradient` with selectable square size (8/12/20/32px).
    - **My Presets**: user-named snapshots of all keying values, rotation, format and bitrate, saved to `localStorage` (`streamerhub.alertStudio.userPresets.v1`); same name overwrites, × deletes.
    - **Compress on export** (`editorCompress`, `editorTargetMb`, WebM only): sends `targetSizeMb` with no CRF so the host computes bitrate/CRF in the same single encode as the key; custom bitrate controls hide while it is on. Export stays available after a successful export so users can tweak and re-export without re-importing; "Edit Another Video" resets.
    - **Save prompt**: every export (editor and compressor tabs) opens the native Save dialog first so the user picks the folder and can rename the file; it opens in the last used folder (`initialDirectory`) and cancelling aborts. There is no path field or opt-out.
    - **Output resolution** (`outputHeight`, null = original): presets 2160p–360p or custom height; width is derived (aspect kept, even). Host applies `scale=-2:H:flags=lanczos` after rotation and before keying.
    - **Temporary files** (`core/Media/AlertTempStore.cs`): dropped videos are staged as `{guid32}_{name}` in `%LocalAppData%/StreamerHub/TempAlerts` (or a user-chosen folder via `dialog/pick-folder`). Deleted by default (on Edit Another Video / replacing the file via `alerts/discard-temp`, on startup and on exit); "Keep temporary files" disables deletion. Settings persist host-side in `alert-temp.json` (`alerts/get-temp-settings`, `alerts/set-temp-settings`). Only guid-prefixed files are ever deleted, and exports never default into the staging folder (falls back to Videos).
    - **Seeking**: `/media` in `ChatOverlayServer.cs` honours HTTP `Range` (206/416) so the preview scrubber can seek; without it Chromium treats the video as non-seekable.
    - **Choke / Shrink Matte** (`lumaChoke`, 0–0.9): Cuts low-alpha fringe to remove halos.
    - **Matte Gamma** (`lumaGamma`, 0.3–3): Curve on the alpha edge (<1 fattens glow, >1 tightens).
    - **Overall Opacity** (`lumaOpacity`, 0–1): Scales final alpha for ghost overlays.
    - Shaping is applied after invert: $\alpha' = \text{opacity} \cdot \text{clamp}\left(\frac{\alpha - \text{choke}}{1 - \text{choke}}\right)^{\gamma}$. FFmpeg export mirrors the canvas via a single `lut=a=...` filter.
    - **1-Click Presets**: Clean Black Screen, Aggressive Dark Key, Subtle Fine Edge, Clean White Screen, Reset Defaults.
- **Custom Save Destination & Native Windows File Dialog**:
  - **Native SaveFileDialog Integration**: `Channels.DialogSaveFile` supports custom `filter` and `title`, opening Windows File Explorer to pick any destination folder and filename.
  - Custom file path text input with auto-suggested `{fileName}_lumakey.{ext}` default.
  - **Dual Export Codecs**:
    - **WebM (VP9 + yuva420p)**: Optimal for OBS Studio Browser Sources and StreamElements (<30MB, browser-compatible).
    - **MOV (Apple ProRes 4444 + yuva444p10le)**: 10-bit lossless alpha master for Adobe Premiere, After Effects, and DaVinci Resolve.
  - **Post-Export Actions**:
    - **Play Video** (`Channels.AlertsOpenFile`): Launches exported video in default media player.
    - **Open Folder** (`Channels.AlertsOpenFolder`): Highlights exported file in Windows Explorer.
- **FFmpeg Lifecycle Management**:
  - Automatically scans for `ffmpeg.exe` across application base directory, `%LocalAppData%/StreamerHub/bin`, and the system `PATH`.
  - Zero-setup background downloader (`DownloadFfmpegAsync`) fetches portable essentials build from Gyan's CDN if missing, broadcasting `alerts/download-progress` events.
- **Constrained Quality Optimization (Compressor Tab)**:
  - Automatically computes bitrate ceiling and CRF based on duration to guarantee the file stays under budget (default 28MB preset with customizable 10–50MB slider).
  - Uses `-row-mt 1 -threads 16 -cpu-used 3` for multi-threaded speed on high-core CPUs.
  - Line-buffered stderr reader dispatches `alerts/progress` events with real-time percentage, current FPS, size, encoding speed multiplier, and current seconds.
  - Safe process tree cancellation via `CancelActiveProcess()`.

### 2.8 OBS Image / Picture Action in Sequences (`obs_image`)
- **Purpose**: Triggers image/GIF popups on OBS Studio directly from sequences (channel points, commands, follows, raids).
- **OBS Local Streaming Endpoint**:
  - `ChatOverlayServer.cs` serves local images and videos through `/media?path={encodeURIComponent(path)}` with CORS headers and proper MIME type streaming, avoiding Chromium sandbox restrictions (`file:///` access blocked in HTTP browser sources).
- **Dual Display Modes**:
  - **Auto Overlay Integration**: Automatically renders in existing `/chat-overlay.html` browser sources without requiring new OBS sources.
  - **Dedicated OBS Browser Source**: Standalone `/image-overlay.html` endpoint with 1-click copy URL button.
  - **No double drawing**: `show-image` goes only to the dedicated image source when one is connected (`PublishShowImageAsync`); chat overlays show the picture only when there is no image source. Without this, a streamer with both sources in OBS saw every picture twice, once over the chat overlay (it surfaced after v0.4.14 made the shared pop-up layout work on every page).
  - **Native OBS File Copy**: Optional `obsImageDestinationPath` copies the image directly to a disk path for OBS Image Sources.
- **Customizable Dynamics**: Screen positioning (`center`, `top-center`, `bottom-center`, `top-left`, `top-right`, `bottom-left`, `bottom-right`, `fullscreen`), animations (`bounce`, `fade`, `zoom`, `slide-up`, `slide-down`, `none`), scale slider (0.2x–3.0x), and auto-dismiss duration timer.

### 2.9 Mini-Game: Timeout Duel Showdown (`duel`)
- **Purpose**: Interactive Twitch chat mini-game where viewers challenge other viewers via commands or channel points. The loser gets timed out for a customizable duration.
- **Two Lose Condition Modes**:
  - **Random (50/50 Coin Flip)**: Instant roulette. Broadcasts challenge in chat, rolls a 50/50 coin flip, announces the winner/loser, and times out the loser.
  - **AI Gaming Trivia**: Groq / OpenRouter AI (with an offline catalog of 50+ bilingual gaming questions) sends a gaming trivia question to chat with a live countdown timer.
    - Whoever answers first in chat wins the duel.
    - Loser gets timed out using `smartModTimeout`.
    - If neither player answers before the timer runs out, **BOTH players get timed out**!
- **Duel Game Engine (`duelGameManager.ts`)**:
  - Normalizes chat messages with bilingual Arabic/English regex (strips diacritics, normalizes alef variants and taa marbuta, removes punctuation, case-insensitive substring tolerance).
  - Anti-spam guard: Rejects concurrent duels until the active showdown concludes.
  - Protection guards: Rejects self-challenges and challenges targeting the broadcaster.

### 2.10 Mini-Game: Streamer 1v1 Showdown Sub-Action (`duel_streamer`)
- **Purpose**: Dedicated sequence action allowing viewers to challenge the broadcaster directly.
- **Broadcaster Defaults & Independent Configuration**:
  - Always defaults the opponent target to the broadcaster (`{broadcaster}`).
  - Independent win rate slider (0% to 100%, default 50%).
  - Separate message templates for:
    - **Streamer Won**: Message broadcast when broadcaster wins the duel.
    - **Streamer Lost**: Message broadcast when broadcaster loses the duel.
  - **Focus-Preserving Quick Tokens**: Token chips (`{streamer}`, `{broadcaster}`, `{opponent}`, `{winner}`, `{loser}`, `{points}`) insert placeholders at the cursor position without stealing input focus.

### 2.11 Per-Monitor DPI & User-Configurable UI Scaling
- **Purpose**: Ensures optimal readability across diverse streamer monitor setups (1080p, 1440p, 4K Ultrawide, secondary vertical monitors).
- **Architecture**:
  - Windows Forms shell runs in `PerMonitorV2` High DPI mode.
  - `settingsStore.ts` persists `uiScale` (default `1.0`, range `0.8` to `1.4`).
  - App shell applies CSS zoom scaling dynamically on `#root`, maintaining crisp vector typography and responsive fluid layouts.

### 2.12 Raider Clip sub-action (`obs_clip`)
- **Purpose**: a `!so`-style sequence (or a raid trigger) plays a clip from another channel on stream. Step "OBS: Show a Clip from the Raider" (`clipChannel` default `{target}`: the raider for raid sources, otherwise the name after the command). Skipped, with a log line, when there is no channel; a channel with no clips, or Twitch being down, is logged and the sequence continues (`showObsClip` sink returns `ok:false`).
- **Flow**: `sequenceRunner` resolves tokens -> `sequenceStore.showObsClip` -> RPC `chat-overlay/show-clip` (`ShowOverlayClipRequest`) -> `HostController` calls `ITwitchClient.GetClipsAsync` (Helix `GET /clips`, up to 100 clips in the chosen window, any valid token) -> `ClipSelector.Pick` (`top` / `random` / `recent`; clips that fit `clipMaxSeconds` are preferred) -> `ChatOverlayServer.PublishShowClipAsync` sends a `show-clip` envelope to the `image-overlay` target only. The response carries the play time so `clipWaitForEnd` can hold the next sub-action.
- **Browser source**: its own `/clip-overlay.html` (`src/clip-overlay.tsx`, ws target `clip-overlay`), separate from pictures and GIFs so they can be placed and layered independently in OBS. `PublishShowClipAsync` sends to the clip source when one is connected and otherwise to the image source, so setups made in v0.4.14 to v0.4.18 (which used `/image-overlay.html` for clips) keep working. The image page still handles `show-clip` for that fallback. Listed in Settings > OBS endpoints and in the clip editor. `src/overlay/ClipOverlayScene.tsx` plays the direct mp4 when `ClipSelector.DirectVideoUrl` can derive it from the thumbnail (`...-preview-480x272.jpg` -> `.mp4`, gives real volume control and an `ended` event); otherwise, or if the file fails, it falls back to Twitch's embed (`clips.twitch.tv/embed?clip=ID&parent=<page host>`, volume not controllable). It stops after the clip's duration capped by `clipMaxSeconds`. A new picture/clip replaces the one on screen; `hide-image` clears both. OBS needs "Control audio via OBS" ticked to hear it.
- **Quality**: `ClipVideoResolver` asks Twitch's web GQL endpoint (`VideoAccessToken_Clip`, the one the clip page uses; unofficial, so it can break) for the signed file list and takes the highest quality (1080p when the clip has it). Order of fallback: that file, then the 360p file derived from the thumbnail, then the embed. The embed cannot be unmuted from our side, which is why it is last.
- **Length**: `clipUseClipLength` ("Show the whole clip") lifts the cap and plays the clip's own duration; otherwise it is cut at `clipMaxSeconds`.
- **Customizable** (`ClipStepEditor.tsx`): channel, which clip, time window, max length, volume, position, animation, size (% of screen width), caption with `{channel} {clip_title} {clip_creator}` (the host fills those; `{streamer}` is already the broadcaster in the sequence token set), wait-for-end, and a Test button that plays a clip from any channel (defaults to your own).
- **Pop-up layout is inline styles** (`src/overlay/overlayLayout.ts`) because the standalone image/clip page ships no stylesheet; the picture scene now uses it too (its Tailwind classes did nothing on that page).
- **Not verified end to end**: the Helix call and the real Twitch mp4/embed playback need a live Twitch session; the overlay, editor, runner and picker are covered by tests and a browser run with a fake socket. The newer Twitch thumbnail format may not match the mp4 pattern, in which case the embed path is used.

### 2.13 Clip command sub-action (`clip_create`) and Top clippers
- Step "Twitch: Create a Clip for the Viewer" clips the live channel (`ITwitchClient.CreateClipAsync`, Helix `POST /clips`, then polls `GET /clips?id=` for up to ~12s so the link works). Needs the new **`clips:edit`** scope (`TwitchConstants.Scopes`): users connected before v0.4.15 must reconnect Twitch once, the host reports `MISSING_SCOPE` and the editor/log say so. `CHANNEL_OFFLINE` when not live.
- Twitch credits every clip to the streamer's account, so attribution is ours: `sequenceStore.createClip` calls `statsStore.recordClip` (per-viewer `UserStats.clips`, session + all time, feed event `clip`) and returns the viewer's running total. Test runs (`source: 'test'`) are not recorded. Older saved stats have no `clips` field, so code reads it with `?? 0`.
- **The step announces the clip itself** (`clipAnnounceMessage`, default `DEFAULT_CLIP_ANNOUNCE_MESSAGE`, editor switch "Post the clip in chat"; empty = silent). Steps saved before the option existed have no message: they announce by default, unless a later chat step (also inside If branches) already uses `{clip_url}`/`{clip_count}` (`laterStepPostsClip`), so older sequences that built the reply with their own chat step do not post twice. The Clip Command preset is now just this one step.
- Later steps can use `{clip_url}` and `{clip_count}` (set on the run context by the runner). On failure the step sends `clipCreateFailMessage` (default `DEFAULT_CLIP_FAIL_MESSAGE`) and stops the sequence. Studio -> Presets -> "Clip Command Preset" appends the step plus a chat reply; the user adds the `!clip` chat trigger and a cooldown.
- **Timeout gotcha**: every host call is rejected by the app after 8 s (`RpcBridge.invoke` default). Creating a clip waits for Twitch to process it, so `createClip` passes 30 s (and `showObsClip` 20 s); with the default the clip was made but the app saw `TIMEOUT AFTER 8000MS` and reported a failure (v0.4.15 to v0.4.19). The host now answers within ~8 s (polls `GET /clips?id=` once a second, 8 tries). Any new host call that waits on the network should pass its own timeout.
- **Customization**: `clipTitle` (default `Clipped by {username}`, tokens `{username}` `{streamer}`, max 100; this is where the viewer's name lives on Twitch), `clipLengthSeconds` (5 to 60, default 30), `clipHasDelay`. Sent as `title`, `duration`, `has_delay` to `POST /helix/clips`; if Twitch answers 400 the host retries without title/duration so the clip is still made.
- Home: Leaderboard widget has a **Clips** tab ("Top clippers"), the Live Feed shows "made a clip".
- Not verified end to end: the real Twitch call (needs a live stream and a reconnect with the new scope).

### 2.14 Features added in v0.4.24 to v0.4.30 (Oct to Nov 2026)
Short map of where things live; the What's New entries in `src/lib/changelog.ts` describe each release for users.
- **Several chat commands per trigger** (`src/lib/triggerCommands.ts`), **who can use a chat trigger** (`ActionTrigger.chatPermission`: everyone / subscriber / vip / moderator / broadcaster, checked in `matchesSequenceTrigger` with the sender's roles).
- **Share export/import** of commands and overlay looks (`core/Storage/ShareBundles.cs`, Settings > System; imports arrive switched off, merge never overwrites).
- **Stream Pulse follows the real live status** (`src/store/streamStatus.ts`, Helix streams). The streamer, the app's bot and known bots are excluded from leaderboards and Home totals (`isIgnoredUser` in `src/lib/stats.ts`; `statsStore.recordMessage/recordClip/recordRedemption` skip them).
- **Chat overlay "always show these messages"** (`filters.alwaysShowMessages`).
- **Command profiles** (`src/store/profileStore.ts`, profiles inside settings.json, the active one mirrored into the top-level lists the host reads) and the **Starter profile** (`src/lib/starterProfile.ts`, seeded once).
- **Timeout several viewers** from one step (`moderationMaxTargets`), **`!so skip`** (`src/lib/clipSkip.ts`, per Show Clip step: command + who), **Reset everything** (Settings > System, three confirmations; `SettingsStore.ResetToDefaults` keeps logins, backs up settings and the page storage; `index.html` wipes localStorage on the next start via `streamer-hub-reset-pending`).
- **Host keeps unknown step fields**: `SequenceStep` has `[JsonExtensionData]`. Before v0.4.29 the Smart Timeout shield (`modProtected*`) was silently dropped on save.
- **Lead moderator**: Twitch has no API to give Lead back after a smart timeout (checked Nov 2026). The app reminds the streamer (`LeadModReminder.tsx`, event `twitch/lead-mod-restore-needed`) and has a **"Lead mods" shield role** (`lead_moderator`, needs `isLeadMod` from chat badges). Optional unofficial give-back: `core/Twitch/TwitchDashboardWindow.cs` (own WebView2 profile in `%LocalAppData%\StreamerHub\TwitchDashboard`, opens Roles Manager off-screen, clicks the row's "+" (Add Role), ticks Lead Moderator, answers Yes to "Add X as a Lead Moderator?"), Settings > Twitch card `LeadModRestoreCard.tsx`, setting `LeadModAutoRestore` off by default. Tested on the real page (Nov 2026); the in-app login window was not tried in the installed app. Breaks if Twitch changes Roles Manager; then the reminder card shows the reason.
- **Category**: `twitch/search-categories`, `twitch/set-category`; `twitch/update-title` takes an optional `gameId`, so the automatic title (counter title and prepared-reply title, `titleCategory`) switches category in the same Twitch call. Picker: `src/components/ui/CategoryPicker.tsx` (also in the Home title widget, applies at once).
- **Random chat line** (`chatRandom`, `chatLinesFile`, `src/lib/randomLine.ts` deck without repeats, host `files/read-lines`).
- **Duel shield never covers the challenger** (`duelGameManager.timeoutUnlessShielded`).
- **Videos**: picture step plays .mp4/.webm/.mov (`imageVolume`, `imagePlayFullVideo`). **YouTube video requests** (`video_request` step, `src/store/videoRequestStore.ts`, `src/lib/youtubeLink.ts`, `src/lib/videoQueue.ts`, overlay `VideoOverlayScene.tsx` sends `video-ended` back over its websocket). Manual approval by default (`!approve` / `!deny`, Home "Video requests" widget), optional auto-approve, whole video or cut, queue with `!skip`. The queue lives in memory only.
- **Numbered picture sources** (`src/lib/imageSlots.ts`): new picture steps get `image-overlay.html?slot=N`, older steps stay on the main source; the page connects with `id=<slot>` and the host falls back to the main source when that slot is not open.
- **Guided tour** (`src/components/tour/`) and **"See how it works" videos** (`src/lib/featureDemos.ts`, rendered by `promo/demos/build.mjs` with HyperFrames from real-UI captures in `promo/capture/`; Arabic only).

---

## 3. Communication Channels & RPC Reference

| Channel Name | Direction | Payload | Description |
|---|---|---|---|
| `twitch/send-chat-message` | Frontend -> Host | `{ message: string }` | Sends chat message from broadcaster or bot |
| `twitch/moderation/timeout` | Frontend -> Host | `{ target: string, durationSeconds?: number, reason?: string }` | Times out a viewer via Helix API |
| `twitch/moderation/ban` | Frontend -> Host | `{ target: string, reason?: string }` | Bans a viewer via Helix API |
| `twitch/moderation/delete-message` | Frontend -> Host | `{ messageId: string }` | Deletes a message via Helix API |
| `twitch/moderation/shoutout` | Frontend -> Host | `{ target: string }` | Sends Twitch shoutout via Helix API |
| `twitch/chat-message` | Host -> Frontend | `ChatMessage` | Broadcasts incoming (and self-sent) chat messages |
| `twitch/chat-cleared` | Host -> Frontend | `{ scope: 'message' \| 'user' \| 'all', id?: string }` | Notifies clients to clear or hide messages |
| `dialog/save-file` | Frontend -> Host | `{ defaultName: string, filter?: string, title?: string }` | Native Windows SaveFileDialog picker |
| `dialog/open-file` | Frontend -> Host | `{ filter?: string, title?: string }` | Native Windows OpenFileDialog picker |
| `chat-overlay/get-url` | Frontend -> Host | `{ overlayId?: string }` | Retrieves the loopback URL for an overlay |
| `obs-chat/get-dock-url` | Frontend -> Host | `void` | Retrieves the loopback URL for the OBS chat dock |
| `alerts/get-ffmpeg-status` | Frontend -> Host | `void` | Checks availability, path, and version of FFmpeg |
| `alerts/download-ffmpeg` | Frontend -> Host | `void` | Downloads portable FFmpeg build in background |
| `alerts/inspect` | Frontend -> Host | `{ inputPath: string }` | Inspects video dimensions, FPS, duration, codecs, and alpha |
| `alerts/compress` | Frontend -> Host | `CompressAlertPayload` | Starts VP9 alpha / ProRes MOV compression or Luma Key export |
| `alerts/cancel` | Frontend -> Host | `void` | Cancels active FFmpeg encoding process |
| `alerts/open-folder` | Frontend -> Host | `{ path: string }` | Selects exported video in Windows Explorer |
| `alerts/open-file` | Frontend -> Host | `{ path: string }` | Launches exported video in default media player |
| `alerts/progress` | Host -> Frontend | `CompressionProgress` | Real-time compression percentage, FPS, size, and speed |
| `alerts/completed` | Host -> Frontend | `CompressionResult` | Outcome, original vs compressed byte sizes |
| `alerts/download-progress` | Host -> Frontend | `{ percent: number }` | Progress percentage for FFmpeg background download |

---

## 4. Directory Structure

```
├── .github/
│   └── workflows/
│       └── release.yml              # CI/CD: build Windows installer and publish GitHub release
├── assets/                          # Application icons and branding assets
├── core/                            # C# .NET 8 Windows Forms host
│   ├── AI/                          # OpenRouter & Groq API clients
│   ├── Host/
│   │   ├── HostController.cs        # Primary RPC dispatcher and coordinator
│   │   └── ChatOverlayHostBridge.cs # Bridge between storage and overlay server
│   ├── Media/
│   │   └── AlertCompressorService.cs# FFmpeg detection, download & VP9 alpha compression
│   ├── Obs/                         # Text file synchronization logic
│   ├── Overlay/
│   │   ├── ChatOverlayServer.cs     # EmbedIO/Kestrel HTTP & WebSocket server
│   │   └── ChatOverlayProtocol.cs   # WebSocket wire protocol serialization
│   ├── Rpc/                         # JSON-RPC boundary contracts & envelopes
│   ├── Storage/
│   │   └── SettingsStore.cs         # DPAPI-encrypted token store and JSON settings
│   ├── Twitch/
│   │   ├── TwitchAuth.cs            # OAuth PKCE, tokens, and Helix scopes
│   │   ├── TwitchIrcClient.cs       # Twitch IRC socket and Helix moderation client
│   │   └── TwitchUserProfileCache.cs# Avatar & color cache with disk fallback
│   ├── MainForm.cs                  # Frameless Windows Form & WebView2 wrapper
│   └── StreamerHub.csproj           # C# project definition
├── installer/
│   └── StreamerHub.iss              # Inno Setup Windows installer script
├── src/                             # React 19 TypeScript frontend
│   ├── components/
│   │   ├── commands/                # Commands, auto-replies, and sequences views
│   │   ├── layout/                  # Sidebar, action bar, and layout frames
│   │   ├── modals/
│   │   │   └── ReauthPromptModal.tsx# Version upgrade Twitch permissions prompt
│   │   ├── titlebar/                # Frameless titlebar, status, and resize handles
│   │   ├── tools/
│   │   │   ├── alerts/
│   │   │   │   └── AlertCompressorView.tsx# Alert Studio compressor with checkerboard preview
│   │   │   ├── chat/
│   │   │   │   ├── ChatCanvas.tsx   # Visual overlay canvas with drag handles
│   │   │   │   ├── ChatOverlayBar.tsx# Multi-overlay profile switcher
│   │   │   │   ├── ChatSettingsPanel.tsx# Overlay visual token properties inspector
│   │   │   │   ├── ChatView.tsx     # Overlay designer tab container
│   │   │   │   └── ObsChatView.tsx  # In-app chat reader mirroring OBS dock
│   │   │   ├── counter/             # Counters view and activity log
│   │   │   ├── home/                # Stream dashboard overview
│   │   │   └── settings/            # Settings, themes, and accounts
│   │   └── ui/                      # Reusable UI primitives (Button, Input, Switch)
│   ├── i18n/
│   │   └── translations.ts          # English & Arabic bilingual translations
│   ├── lib/                         # Pure utility functions and rule engines
│   ├── rpc/                         # Frontend RPC client and mock host harness
│   ├── store/                       # Zustand application state stores
│   ├── App.tsx                      # Root application component
│   ├── chat-overlay.html            # OBS browser source HTML entrypoint
│   ├── chat-overlay.tsx             # OBS browser source overlay renderer
│   ├── obs-chat.html                # OBS custom browser dock HTML entrypoint
│   └── obs-chat.tsx                 # OBS custom browser dock renderer
├── package.json
└── vite.config.ts
```

---

## 5. Development & Testing Workflow

### 5.1 Local Development
```pwsh
# 1. Run frontend in standalone browser mock mode (vite dev server with mock RPC host)
npm run dev

# 2. Run unit tests (Node.js test runner)
npm test

# 3. Typecheck TypeScript codebase
npx tsc -b

# 4. Run C# backend integration test suites
dotnet run --project tests/StreamerHub.Task2Tests/StreamerHub.Task2Tests.csproj
dotnet run --project tests/StreamerHub.Task3Tests/StreamerHub.Task3Tests.csproj
dotnet run --project tests/StreamerHub.Task4Tests/StreamerHub.Task4Tests.csproj
```

### 5.2 Building & Releasing
To create a production desktop build locally:
```pwsh
# Run the automated build script (builds frontend into dist/ then builds .NET solution)
.\run.bat
```

To ship a release to users:
```pwsh
# 0. Add a bilingual entry for the new version to CHANGELOG in src/lib/changelog.ts (the What's New window and a test depend on it)
# 1. Bump version in package.json, core/StreamerHub.csproj, and Titlebar.tsx
# 2. Commit and tag:
git commit -m "feat: release vX.Y.Z"
git tag -a vX.Y.Z -m "Release vX.Y.Z"

# 3. Push commit and tag:
git push origin main
git push origin vX.Y.Z
```
GitHub Actions will automatically build the Windows binaries, compile the Inno Setup installer, and publish the release with assets attached.

---

## 6a. v0.4.31 (Nov 2026): UI and UX redesign

Shipped together with everything 6b lists as waiting (lead mod give-back, developer luck, leaderboard backup/expand).
- **Navigation**: sidebar is Home, Commands, Chat + a Tools group (Live Votes, Alert Studio); `ActionBar.tsx` removed, single `Titlebar`. Command types are tabs on Commands (`CommandTypeTabs`); Chat has Overlays / Streamer chat tabs (`ChatSectionTabs.tsx`). Keybinds only in Settings. The Activity page became Settings > App > Troubleshooting log (`LogCard.tsx`); the Commands log bar is hidden unless switched on there (`toolStore.logBarVisible`).
- **Commands**: rows are `CommandCard`s with an on/off `Switch` (replies and sequences; counters show their count), big header with search and accent New command, details panel with `WhenThenCard` (`whenLines`, `stepSentence`) and Edit / Run Test; stream title sits in the empty details panel.
- **Settings**: sections `connections | appearance | ai | keybinds | backups | app | help` (old ids removed), account header and search in the nav, Windows-style `SettingRow` / `SettingGroup` / `SecondsBox` (`SettingRow.tsx`).
- **Themes**: only Dark and Fluent (`normalizeTheme` maps old Light/System/Graphite to Dark). Fluent (`fluent-skin.css` + `npm run gen:skin`) is the Windows 11 look: chrome on the native backdrop, `[data-content-layer]` on the app `main`, light accent `#a5b4fc` with dark text, WinUI switches, 4/8 px corners. Window material (Settings > Appearance, Fluent only): Acrylic (default, see-through, with a dark tint under the page), Mica, Mica Alt, via `window/set-backdrop` -> `MainForm.SetBackdrop` (DWMSBT 3/2/4). Mica is opaque by design (Microsoft docs) and all three go solid when the window is not focused.
- **Theme intro**: `ThemeIntroDialog.tsx` shows once to updaters (not new installs) after What's New and the tour, with a Dark vs Fluent preview that switches the app live.
- **Other**: Add-step menu lost Clear chat and Ban (old steps keep them), UI emoji replaced by lucide icons, Arabic "المتسلسلات" -> "السلاسل/سلسلة", sidebar fully translated, Arabic order fixes on Home and in When/Then.
- **Developer luck** (owner asked to keep this out of changelogs and out of the UI): the feature stays, its Settings card does not. `DevLuckStatus.tsx` and the `devLuck.*` strings are gone; the duel path (`src/lib/devLuck.ts` + `dev-luck/get`) is untouched, so `dev-luck.json` still decides the coin-duel odds. Do not re-add a visible status card or a changelog line.
- Concept mockups: claude.ai artifact "Streamer Hub UI Concept" (pages Concept v1 and Fluent).

## 6c. v0.4.32 (Dec 2026): folders, Home presets, viewer perks, feed subs and cheers

Released 2026-12-02 (commit `0c4064a`, tag `v0.4.32`, installer published by GitHub Actions).
- **Command folders**: `folder` field on Counter / AutoReply / CommandSequence, so folders travel with profiles, backups and shares. Folder order, empty folders and closed folders live in localStorage `streamer-hub-command-folders-v1` per profile (`src/lib/commandFolders.ts`, `src/store/commandFolderStore.ts`, `FolderSection` in `CommandsView.tsx`). New-folder button is icon-only (`FolderPlus`).
- **Home custom presets**: save the current layout as a named preset next to the built-in ones (`src/lib/homeLayout.ts`, `homeLayoutStore.ts`, localStorage `streamer-hub-home-presets-v1`, `CustomPresetsEditor` in `HomeView.tsx`).
- **Shoutout clip caption**: placement `below | above | overlay-bottom | overlay-top`, background `accent | dark | color | none` with colour and opacity (`src/lib/clipCaption.ts`, `ClipStepEditor.tsx`, `ClipOverlayScene.tsx`; step fields `clipCaption*`, payload `caption*` in TS and `core/Rpc/Contracts.cs`). Unknown values fall back to the old purple band below.
- **Viewer perks** (Settings > Connections > Viewer perks, `StreamPerksSettings.tsx`; `src/lib/streamPerks.ts`, `src/store/perksStore.ts`, host `core/Storage/PerksStore.cs` = `stream-perks.json` + `.bak`, channels `perks/load|save`):
  - First chatter of the stream: optional pin in Twitch chat (`twitch/pin-message`, Helix `PUT /helix/chat/pins`) and a shield for that stream only (hooks into `isModerationProtected` and the duel `isProtected`).
  - Timed VIP: VIP given by the app lasts N streams, then is removed.
  - Steal VIP: sequence step `moderationAction: 'steal_vip'`, target defaults to `{target}` (the name typed in the redeem). Host `core/Twitch/VipSteal.cs`, channel `twitch/moderation/steal-vip`. A mod or lead mod who steals gives up mod (owner: VIP is the lower role and they still get it); rollback on failure.
- **Live feed**: host parses USERNOTICE `sub` / `resub` (`TryParseSub`) and PRIVMSG `bits` (`TryParseCheer`, login taken from the prefix, anonymous = `ananonymouscheerer`) in `TwitchIrcClient.cs`; events `twitch/sub`, `twitch/cheer`; stats store `recordSub` / `recordCheer`; feed kinds `sub | resub | cheer`. Feed ids use a running counter (`feedSeq`) so they stay unique when the feed is full. Gifts still show once per bundle. Nothing is added while Twitch says offline; own redeems and own clips are not in the feed (owner was told; may want that changed).
- **Stream timer**: Home header shows "This stream" only when `streamLive === 'live'`, "Not live" when offline, nothing when unknown. `sessionForLiveStream` (stats.ts) sets the session start to Twitch's `startedAt` exactly and drops numbers older than 5 min before it.
- **Trigger match modes**: `contains` now means "Contains word" (`src/lib/wordMatch.ts`, Arabic aware); the old substring behaviour is `anywhere`, and old `regex` rules behave as `anywhere`.
- **Lead mod give-back**: restores run one at a time (`_leadRestoreGate`, 2 min limit per turn) and lead mods are remembered on disk (`core/Twitch/KnownLeadModsStore.cs`, `known_lead_mods.json`).
- **Arabic**: `SettingRow` title and description use `dir="auto"` + `text-start` (fixes full stops on the wrong side in every Settings row); perks card names wrapped in `<bdi dir="auto">`.
- Tests: `clipCaption`, `commandFolders`, `streamPerks`, `sequenceRunner.vip`, stats (`sessionForLiveStream`, unique feed ids), autoReplyRules / triggerCommands word matching; C# Task2 `parse_subs_resubs_and_cheers`. At ship time: 477/477 JS tests, host Release build 0 warnings.

## 6b. Where the latest session ended (2026-12-05, after v0.4.32)

**Shipped**: v0.4.32 is the latest release. `main` on GitHub = local `main` (`0c4064a`). Nothing committed is unpushed.

**Working tree**: clean except untracked `core/out/` (stray build output, safe to delete) and copies of the voice-commands design and plan in `docs/superpowers/` (they belong to the voice branch; do not commit them on main).

**Not tested on a real stream yet**
- v0.4.32: pinning the first chatter's message, the steal VIP swap (unmod / unvip / vip), timed VIP removal, subs / resubs / cheers in the feed (only mock events so far).
- Older: video requests in real OBS (sound/autoplay), numbered picture sources, category switching on a real title update, the Lead Moderator dashboard window, Arabic in the Starter profile.

**Branches**
- `feat/voice-commands` (worktree `.claude/worktrees/voice-commands`, cut from v0.4.27, unmerged, not live-tested): wake word, Whisper, Voice page, Change category step. Owner wants the wake word renamed to **"اروديس" (Arodis)** and a "now speak" sound after the wake word (open question: where the sound plays, since OBS desktop audio would put it on stream). Vosk only knows English words, so Arodis needs sound-alike phrases or a trained openWakeWord model. Merge needs conflict work against v0.4.28+.
- `feat/lead-mod-dashboard`: merged into main (kept on GitHub as a backup branch).

**Open decisions and loose ends**
- Developer luck: hidden from the UI as the owner asked (Settings card and `devLuck.*` strings removed); the feature still runs off `dev-luck.json`. Keep it out of changelogs, and never re-add the status card.
- Commands type-tab row overflows into a scrollbar when the left pane is narrow.
- Known bug: Arabic chat lines with an English name or URL in the middle show scrambled in the app chat.
- Nightbot was left as Lead Moderator from the Roles Manager test; the owner removes it.
- C# `test_edge_tts_william` fails when the online TTS service is unreachable.

**Working rules this owner expects**: no AI attribution in commits; do not commit or ship until asked ("ship" = changelog entry in `src/lib/changelog.ts` EN + AR, bump `package.json`, `core/StreamerHub.csproj`, `Titlebar.tsx`, commit, tag, push both, check `gh release view`); check UI changes visually in the `vite` preview; Arabic text through files and python patch scripts, never bash heredocs; lucide icons, no emoji in the UI.

## 6d. Twitch panel Extension: first-chatter board (deployed to Hosted Test 2026-12-06, paused before review)

The board lives **inside Twitch** as a panel Extension under the player, not as an OBS overlay. Streamer Hub
counts; a serverless backend holds the data and pushes updates; the panel draws it.

**Status right now:** built, committed as `ffb3834` and pushed to `main`; live in Twitch **Hosted Test**,
paired with the owner's channel (`88528924`, login `zeen1_th`) and active as **Panel 2** (Panel 1 is
"Your Gaming Profile"). The panel renders on the real channel page — verified with a seeded board. Not
submitted for review, so no other streamer can see or use it yet.

**Twitch side (console)**
- Extension `cqogszi7msrgtfqqunh9ltakdydmzi`, version 0.0.1, Panel + Config views, panel height 460,
  configuration "Custom/My Own Service" (identity and chat off).
- Capabilities allowlists: `https://streamerhub-panel.pages.dev/` (URL fetching) and
  `https://static-cdn.jtvnw.net/` (images). The first is mandatory: without it Twitch's CSP blocks the panel's
  fetch and the panel only shows "Board unavailable".
- Assets: `first-chatter.zip` uploaded from `extension/` (panel, config, panel-state, icon-100) with the
  Pages URL baked in.

**Backend**
- **Cloudflare Pages Function** at `https://streamerhub-panel.pages.dev` (`extension/worker/pages`, KV binding
  `PANEL_KV` = `4d1294ec395f4dde99f8a719ec3e9016`, secret `EXTENSION_SECRET` = the Extension's shared secret).
- `*.workers.dev` is blocked at TLS level on this network (handshake failure from curl, PowerShell, Node and
  Brave), which is why Pages is the deploy target. The unused Worker `streamerhub-panel` can be deleted.
- Deploy/redeploy recipe: `docs/extensions/README.md` (Pages bakes secrets at deploy time; keep
  `pages/assets` in sync with `src`).

**Review package (ready, not submitted)**
- `docs/extensions/privacy.html`, `terms.html` and `review-walkthrough.md` (what reviewers see, the two panel
  states, how pairing works, sample-data disclosure, change log).
- Hosted by GitHub Pages from `main:/docs` (`.nojekyll` added):
  `https://zeen1th.github.io/streamer-hub/extensions/privacy.html` and `.../terms.html`.

**Left to do, in order**
1. Move the version to Local Test, paste the two policy URLs into Version Details → Save, then move back to
   Hosted Test (the URLs are the last "Missing Information" item).
2. Ship the app release that contains the feature (v0.4.33: changelog EN/AR, version bump, tag, push). The
   walkthrough links the releases page, and real streamers need that build to pair.
3. Right before submitting, seed a demo board on `zeen1_th` so reviewers see a populated panel.
4. Paste `review-walkthrough.md` and the review-channel URL into Submit For Review (8–14 days).

**Not proven yet:** a real live stream crediting its first chatter, and the PubSub instant update. Everything
else (pairing, publish, panel render, allowlists, unlinked/empty states, EN/AR) is verified.

**Environment note:** `RemoteDebuggingAllowed` was enabled under
`HKLM\Software\Policies\BraveSoftware\Brave` so the owner's Brave could be driven over CDP on port 9222; remove
it when browser automation is no longer needed. Ad-hoc CDP scripts were deleted.

**How it works**
- **Counting** (`src/lib/firstChatter.ts`, `src/lib/streamCredit.ts`, `statsStore`): the earliest counted chat
  line whose Twitch `tmi-sent-ts` is at or after the stream's `started_at`, credited once per `started_at`. A
  10-minute buffer means a late live check still finds the real first; a stream that started before the app was
  connected credits nobody. Bots and the broadcaster never count. "Start new stream" cannot mint a second first.
- **Publishing** (`src/lib/firstBoardPublisher.ts`, `src/lib/boardSender.ts`, `core/Panel/FirstBoardClient.cs`):
  the web asks the host (`panel/status|create-code|publish|disconnect`); the host POSTs with the 10-character
  pairing code kept in the DPAPI vault (`%APPDATA%\StreamerHub\panel-board.bin`), never in settings JSON.
  Publishes are debounced 5 s, retried with backoff, and happen after each new first, at boot, after "Reset
  everything" and after a backup restore.
- **Settings**: Settings > Connections > "First-chatter board (Twitch panel)" — create code, check link,
  publish now, disconnect.
- **Extension** (`extension/`): `panel.html` (318×460, podium + rows, EN/AR RTL, unlinked/empty/stale states) and
  `config.html` for pairing. Listing assets in `docs/extensions/assets/`.
- Tests at the time of writing: 510/510 JS (`npm test`), `tsc` clean, host Debug build clean, Task2/Task4 C#
  suites pass (the known flaky `test_edge_tts_william` still fails without the online TTS service).

## 6e. Shared chat (built 2026-12-06, uncommitted at the time of writing)

Twitch **Shared Chat** delivers the other channel's lines into the streamer's room with `room-id` (receiving room)
and `source-room-id` (origin), plus `source-id`/`source-badges`. The parser ignored those tags, so the other
channel's viewers could run commands, count in stats and even be credited as our first chatter.

- **Detecting**: `TwitchPrivmsgParser` now reads `room-id` and `source-room-id`; `ChatMessage` carries `RoomId`,
  `SourceRoomId`, `SourceChannel` and `IsSharedChat` (shared = both tags present and different). Same fields on the
  TS side.
- **Display-only in the app**: `src/App.tsx` skips shared lines for the chatter store, stats, perks/first-chatter,
  counters, auto-replies/AI, sequences and votes. The OBS chat dock and the in-app Chat tab still show them; the
  activity log still records them.
- **Overlay**: two new per-overlay filter switches in `ChatOverlayFilterSettings` —
  **Show shared chat** (`showSharedChat`, default on) and **Show the other channel's name**
  (`showSharedSource`, default off). Both are applied by `applyChatFilters` (so the in-app preview and OBS agree)
  and edited in Chat → overlay → Filters. The "via Channel" chip is rendered in `ChatMessageCard` with
  `.co-shared` in `overlay.css`.
- **Host**: `HostController` resolves the other channel's display name once per room id with
  `CheckUserProfileAsync`, cached in `_sharedSourceNames` (best effort; a failed lookup is cached as empty). The
  very first shared line of a session can arrive before that lookup finishes and shows no chip.
- Settings survive the host round trip because the C# `ChatOverlaySettings` is `[JsonExtensionData]` passthrough.
- Tests: parser in the Task2 suite (shared/own-room/plain lines), filters + normalization in
  `chatOverlayFilters.test.mjs` and `chatOverlay.test.mjs`; JS suite 514/514 at the time of writing.
- Not committed yet and no changelog entry until it ships.

## 6f. Several bot accounts (built 2026-12-07, uncommitted at the time of writing)

- **Host:** `HostController` keeps one `BotSlot` per bot (own `TwitchIrcClient`, own token in `%AppData%/bots/<login>.bin`). The old single `bot-token.bin` is moved to the bot's own file on first connect (`ConnectSavedBotsAsync`). `settings.json` has `bots` (`login`, `showOnLeaderboard`) and `mainBot`; the first bot added becomes Main, removing Main promotes the next.
- **Sender values:** `default`, `broadcaster`, `bot` (= Main bot) and `bot:<login>` (one bot). `ResolveActiveChatSender` tries that bot, then Main, then any connected bot, then the example bot, then the streamer. Commands (`CommandSequence.senderRole`), prepared replies and AI replies all accept it; `SenderPicker.tsx` is the shared picker.
- **Channels:** `twitch/bot-forget` takes `{ login }` (none = Main), new `twitch/bot-set-main` and `twitch/bot-set-leaderboard`. Status carries `bots[]`.
- **Leaderboard:** a bot added in the app is no longer always hidden. Each bot has a Leaderboard switch (off by default); `connectionStore.hiddenBots` feeds `isIgnoredUser` in stats, Pulse, leaderboards and first chatter. Known bots (Nightbot etc.) stay hidden.
- **Adding a bot:** Twitch device login signs in whoever is logged in to the browser, so the user switches to the bot account in the browser first. Adding the streamer account as a bot is refused with a message.
- **Adding a bot in Settings** shows each step from `ConnectionStatus.botAuth` (starting, waiting with the code to type, added, failed with an error code). `twitch/bot-authorize-cancel` stops a login in progress or clears the finished message. Remove asks for confirmation (goes back after 6 s). An offline bot has Reconnect (`twitch/bot-reconnect`), which says its sign-in ran out when it is still offline after 12 s.
- **Command test bar:** when the command has its own sender, the test bar shows that account ("@bot · this command") instead of the app-wide Bot / Host switch.
- Not tested against real Twitch yet (only the browser mock and unit tests). Reconnect cannot be tried in the mock: mock bots are always online.

## 6g. "Open but does nothing" (fixed 2026-12-08, after v0.4.34)

Owner report: the app sat in the tray, connected, but caught nothing (no commands, no chat overlay, no clips). Three causes, each verified:

- **EventSub kept a stale token.** `TwitchEventSubClient` stored the access token from `Connect` and never updated it. Once a token refresh happened elsewhere and the old token expired, every reconnect got 401 on all subscriptions, and Twitch closed the unused socket after 10 s, forever (logs: 2026-09-25, 10-08, 10-15, 12-08). Now it reads `CurrentToken` (the saved token) on every welcome, refreshes once per connection on 401 (`TokenRefreshRequested`), and only resets its backoff after a subscription works. The four subscribe methods are one `SubscribeAsync`.
- **Dead connections looked connected.** Chat (`TwitchIrcClient.LoopAsync`) and EventSub waited for data with no limit, so a socket killed by sleep or a network change hung while the state stayed Connected. Chat: `WatchForSilenceAsync` sends its own PING after 90 s of quiet and closes the socket if nothing comes back within 30 s (log key `chat-stalled`). EventSub: each receive gives up after the session's keepalive time + 10 s. A refused chat login now refreshes the token once instead of reconnecting with the same token.
- **Minimized window throttled the page.** Measured in a WebView2 test: minimized, timers dropped to 1/s (and Chromium goes to 1/min after 5 min); hidden to tray stayed visible and full speed. `MainForm` now passes the Chromium flags that turn background/occlusion throttling off.

Token refresh for the streamer is now single-flight (`RefreshStreamerTokenAsync`), since Twitch refresh tokens work once. Verified against real Twitch with a throwaway harness (fake token: one refresh ask, backoff 1-2-4-8 s; anonymous chat on a quiet channel: watchdog ping answered at ~100 s, no false reconnect). Not verified: a real dropped network in the live app.

## 6h. TikTok LIVE chat (built 2026-12-17, released in v0.4.36)

The streamer's TikTok LIVE chat is merged with Twitch chat in the chat overlay and the streamer chat dock, with a
small Twitch / TikTok icon per line. Read-only: TikTok lines never reach commands, counters, auto-replies, AI,
sequences, votes, stats, leaderboards or first chatter.

- **Connection (unofficial).** TikTok has no public API for LIVE chat. `core/TikTok/TikTokLiveClient.cs` does what
  the TikTok website does, ported from TikTok-Live-Connector: `GET tiktok.com/api-live/user/room` (room id, live
  status 2 / offline 4, status code 19881007 = no such user), then asks Euler Stream
  (`api.eulerstream.com/webcast/rooms/{id}/connect`) to sign the WebSocket URL (free tier, no API key, about
  1500 calls/min shared; 429 = busy, 402 = wants a paid plan), then reads the webcast WebSocket (gzip protobuf,
  heartbeat 10 s, ack, 35 s silence = dead). No TikTok login, password or cookie from the user. Offline is
  re-checked every 30 s; errors back off 5 s → 120 s. It breaks if TikTok changes its web protocol or Euler
  Stream changes or closes its free tier.
- **Decoding.** `core/TikTok/ProtoWire.cs` (tiny protobuf reader/writer, no package) and `TikTokWebcast.cs` (chat,
  gift, follow, like, join, stream ended; field numbers from tiktok-live-proto v3). `TikTokChatMapper.cs` turns
  them into `ChatMessage` with `Platform = "tiktok"`, `UserId = "tiktok:<id>"`, `EventKind`/`EventCount`/
  `EventLabel`/`EventImageUrl`; skips running gift streaks (only the final total) and more than one like line per
  viewer per 30 s.
- **Host.** `HostController.TikTok.cs` (partial): channels `tiktok/get-status`, `tiktok/connect`,
  `tiktok/disconnect`; events `tiktok/chat-message` (a separate event, so nothing listening to Twitch chat sees it)
  and `tiktok/status-changed` (idle / checking / offline / connecting / live / error with a code). Settings key
  `tiktok` (`username`, `enabled`); it reconnects on start when enabled. Overlay lines go through
  `PublishChatOverlayMessageAsync` (max 25 lines/s). The overlay socket has a new `platforms` envelope
  (`twitch`, `tiktok`, `lang`) sent after `connected`/`disconnected` and when TikTok's state or the app language
  changes.
- **UI.** `src/lib/chatPlatforms.ts` (icon visibility, time-ordered merge with a 30 s window, event text in EN/AR,
  platform switches), `src/overlay/PlatformIcon.tsx` (SVG tiles, Simple Icons glyphs, CC0). Per overlay:
  `settings.platforms` (show TikTok, icons auto/always/hidden, before the name / before the message, one name
  colour per platform, TikTok event lines: gifts on, follows / likes / joins off). Auto icons = both platforms
  connected, or lines from both on screen. Edited in Chat → overlay → "Twitch & TikTok"; the editor's sample chat
  gets TikTok lines once a TikTok username is set. Settings → Connections → TikTok LIVE (`TikTokSettings.tsx`,
  `tiktokStore.ts`). TikTok lines have no mod actions and no reply in the dock.
- **Unchanged for Twitch-only users**: no TikTok username = no TikTok samples, no icons (auto), same filters.
- **Mock.** `npm run dev`: connect any name (`missing…` = not found, `offline…` = not live); a line every 4.5 s, or
  `__mockHost.simulateTikTokChat()` in the console.
- **Tests.** Task2 `TikTokTests.cs` (decoding from hand-built protobuf, gzip frame, mapping, username / room /
  cookie parsing); `src/lib/chatPlatforms.test.mjs` (ordering, icons, event text, defaults for old settings,
  filters). Task3/Task4 overlay tests expect the new `platforms` envelope.
- **Verified live** (2026-12-17, throwaway harness against public lives, e.g. @cnn): signing without a key, chat,
  likes, joins and follows arrive with avatars and millisecond times. **Not verified:** gifts on a real LIVE, the
  whole flow inside the WebView2 app, a TikTok LIVE that ends while connected, the owner's own account.
- **Owner decisions open:** rely on Euler Stream's free tier (or add a paid key field later); whether likes / joins
  should ever default on; OBS event lines use the app language.

## 7. Where an earlier session ended (v0.4.8 to v0.4.13)

Shipped in order: If/Else + nested display, duel protected viewers (per-viewer replies), commands table + slim inspector, 110% default scale + native WebView zoom + steady slider, auto-updates + What's New, Run Another Sequence, repeating timers, scrollable studio menus, Undo/Redo, the chat box work (slash commands, emote picker/suggestions, 7TV global, gifts strip), and v0.4.12 (customizable Home dashboard with leaderboards, the Fluent theme with native Mica, shield for Smart Timeout/Timeout/Ban, play-then-shield duels), and v0.4.13 (settings durability, automatic backups and a Restore button). Feature details are in sections 2.6b to 2.6m.

**Release checklist** (section 5.2) starts with adding a bilingual `CHANGELOG` entry in `src/lib/changelog.ts`; `changelog.test.mjs` fails otherwise.

**Tooling gotchas (this repo, Windows)**
- Long multi-line shell heredocs that contain apostrophes or emoji can fail to parse in the agent's bash tool; write such scripts with the file Write tool and run them.
- Run a debug build of the app with `STREAMERHUB_DEBUG_PORT=<port>` to drive the real WebView over the DevTools protocol (Node 22 has a built-in WebSocket). `dist/` is served when it contains `.vite/manifest.json`, so run `npx vite build` after web changes before launching the exe. Close the exe before rebuilding `core`.
- After adding hard-coded `bg-[#...]` colors run `npm run gen:skin` (Fluent theme overrides).

**Local test tips**
- `npm test` (JS) and `npx tsc -b` (types; plain `tsc --noEmit` checks nothing in this repo).
- C# tests are console projects under `tests/`. While the app is running its exe locks `core/bin`, so build tests elsewhere: `dotnet build -c Debug -p:OutDir=<dir>` then `dotnet <dir>/StreamerHub.Task4Tests.dll`.
- The browser preview (`npm run dev`, mock host) cannot exercise the host: native zoom, the auto-update install, IRC gifts and slash commands against Twitch must be checked in the real app.

**Open ideas / not done**
- Back up the rest of the web side's localStorage (theme, Home layout, known chatters) the way leaderboards are now mirrored to the host (6b).
- Leaderboards only count from the v0.4.12 install; they are not backfilled.
- The Backups restore restarts the app through a hidden PowerShell helper; it was tested on a dev machine only.
- The gifts strip only shows gifted subs (no bits, resubs, follows or raids) and is not on the viewer overlay.
- Ctrl+Z covers commands only (not Alert Studio, overlay design, or counters' live counts).
- The slash command list is fixed (no /announce, /slow, /followers, /me). Timer triggers only run while the app is connected to Twitch.
- The emote picker lists 7TV/BTTV/FFZ only (not Twitch's own emotes).

## 6i. Twitch clip requests (built 2026-12-17, released in v0.4.36)

Viewers send a Twitch clip link; it plays on stream in a queue. Separate from YouTube video requests on purpose: own command type, queue, browser source.
- **Command**: a `clip_request` step inside a sequence (the standalone tile in Create New Command was removed on 2026-12-23, the owner wants it in sequences only). The chat command and a channel points reward are the sequence's triggers. Who may request: `allowedRoles` on the step (see 6j). Settings live in `step.clipRequest` (`ClipRequestConfig`); the host keeps it through `[JsonExtensionData]`.
- **Logic** (pure, tested): `src/lib/twitchClipLink.ts` (clips.twitch.tv, twitch.tv/<ch>/clip/<slug>, m.twitch.tv, embed links) and `src/lib/clipRequestQueue.ts` (cooldown per viewer + global, mods/streamer skip cooldowns, max queue, per-viewer cap, max length, own channel only, blocked channels, duplicates, reorder, pause = clip on screen goes back to the front, restore after restart, reply placeholders `{username} {title} {position} {channel} {seconds} {max}`).
- **Store**: `src/store/clipRequestStore.ts`; queue saved in localStorage `streamer-hub-clip-requests-v1`. It does not auto-play on start: press Play.
- **Host**: `clip-request/lookup` (Helix `GET /clips?id=`, `core/Twitch/ClipLookup.cs`, `ITwitchClient.GetClipByIdAsync`, own-channel by broadcaster id, login via users lookup), `clip-request/show` (best file via `ClipVideoResolver`, then thumbnail mp4, then embed), `clip-request/stop`; event `overlay/clip-request-ended`.
- **Overlay**: `/clip-request-overlay.html` (ws target `clip-request-overlay`), reuses `ClipOverlayScene` and the caption look. `?preview=1&video=<mp4>` shows one clip without the app.
- **UI**: `ClipRequestEditor.tsx`, `ClipRequestQueuePanel.tsx` (also Home widget `clipreqs`), skip command default `!skipclip` with the `clipSkip` rules.
- **Verified**: unit tests (23 new), C# Task4 overlay routing + parser tests, mock browser run in English and Arabic (picker, editor, queue add/refuse/reorder/pause, reload keeps queue). Overlay preview page played a sample video with the caption in English and Arabic (RTL, joined letters), and played a real public clip (twitch / CrispyJollyGullHassaanChop-nPlLKGxGRcBj37e4, 720p mp4 signed through the same anonymous GQL call `ClipVideoResolver` uses) with sound. Layout stays LTR like the other widgets and editors; prose hints use `dir="auto"` so Arabic sentences align and punctuate right.
- **Not verified**: the Helix `GET /clips` lookup (needs the streamer's token), the full app path (chat -> host -> websocket -> overlay) and real OBS playback. The sequence inspector still shows the sequence-level Cooldown slider; keep it at 0 (the step has its own cooldowns).

## 6j. Fixes after testing v0.4.36 (2026-12-23, released in v0.4.37 on 2026-12-24)

- **Live state** (`src/lib/liveTracker.ts`, `src/store/streamStatus.ts`): OBS says when the stream starts (obs-websocket `StreamStateChanged`), Twitch EventSub `stream.online` and a 30 s poll are the fallback. Starts within 2 minutes of each other are one stream. The first chatter is the earliest viewer line since the start, even if the start is noticed late (`perksStore.settleFirstChatter`); the pin is retried once after 8 s. Timed VIPs still count by Twitch only.
- **OBS connection** (`core/Obs/ObsWebSocketClient.cs`): retries every 4 s while "Connect automatically" is on, so either program can start first. The switch used to change nothing; it now saves at once (`obs/websocket-set-auto-connect`). Disconnect lasts until the next Connect or app start and leaves the setting alone. If the saved port or password fails, OBS's own local config is read again.
- **EventSub bug**: the notification type was read from the wrong place since v0.2.8, so follows and title changes were handled as redemptions with an empty title ("Custom Reward"). Follow triggers never ran. Fixed in `TwitchEventSubClient`.
- **Overlays**: editing a second overlay also saved onto Main, undo was shared, and "Preview in OBS" reached every overlay. All three are per overlay now (`chatOverlayStore`, `useSettingsHistory`, `ChatOverlayServer._previews`). Settings of Main that were already overwritten cannot be recovered. Header labels use container queries, so nothing overlaps down to 960x640.
- **Clip request roles**: `ClipRequestConfig.allowedRoles` (missing = everyone, empty = streamer only, streamer always may), reply kind `notAllowed` with `{roles}`. Redemptions carry no roles, so they come from the chatter store.
- **Name changes** (`linkUserId`, `fillUserIds` in `src/lib/stats.ts`): scores carry the Twitch user id. A new login with a known id takes the scores, the first chatter spot and the timed VIP with it. Existing viewers get their id at start from the known chatters. A freed name taken by someone else does not inherit scores. Someone who renamed AND already chatted under the new name before this version stays split.
- **Live Feed**: one icon and colour per event kind (`FeedWidget.tsx`).
- **Mutes** (`core/Audio/TimedMutes.cs`, used by `ObsWebSocketClient` and `WindowsMicController`): the state is read first. What the streamer muted is never touched, overlapping mutes run to the later end, a manual unmute takes the source back, and a mute is undone when OBS comes back or the app closes. The Windows mic stands in only for a source named like a microphone and for the duel's streamer mute; any other picked source (friends, Discord) that is missing is not muted and is logged. The OBS event subscription for inputs was 32 (Filters) and is now 8 (Inputs). The old C# test that unmuted the PC's real mics is gone: tests use fakes, one only reads the real state.
- **Upgrade check** (2026-12-24): the real app ran in a sandbox on a copy of the owner's v0.4.36 data. Settings and page storage were identical afterwards, all screens opened without errors, and it connected to the real OBS. A raid counts once per raider within 30 s, whatever viewer count chat and EventSub report.
- **Not verified**: muting in real OBS, and a real Twitch stream (go-live from OBS, pin, follow events, a real rename). C# tests use a fake OBS server.
