# First Chatter — Twitch panel Extension

A Twitch **panel** (the area under the player) that ranks viewers by how often they were the first person to
chat after a stream went live. Streamer Hub counts the firsts; this folder holds the extension and the small
backend it talks to.

## Current deployment (2026-12-06, paused before review)

- Backend: `https://streamerhub-panel.pages.dev` (Cloudflare Pages Function; the Workers deployment exists but
  `*.workers.dev` is blocked on this network).
- Twitch: version 0.0.1 in **Hosted Test**, paired on the owner's channel (`zeen1_th`) and active as Panel 2.
- Review package: [`privacy.html`](privacy.html), [`terms.html`](terms.html), [`review-walkthrough.md`](review-walkthrough.md),
  hosted at `https://zeen1th.github.io/streamer-hub/extensions/privacy.html` and `.../terms.html`.
- Not submitted. Still needed: the two policy URLs in Version Details, an app release that contains the
  feature, and a seeded demo board before submitting.

```
extension/
  panel.html|css|js|state.js   the panel viewers see (318 x 460)
  config.html|css|js           the Configure view the broadcaster uses to pair
  icon.svg, icon-100.png, ...  listing icon
  worker/                      Cloudflare Worker: pairing, board storage, PubSub
```

## What it needs

- A Twitch developer account with an Extension registered (Client ID, secret, owner ID).
- A Cloudflare account for the Worker (free tier is enough: the board is one KV write per new first).
- A Streamer Hub build that has Settings > Connections > First-chatter board (this repo).

## 1. Deploy the backend

The backend runs as a **Cloudflare Pages Function** (`_worker.js` in `extension/worker/pages/assets`), served at
`https://streamerhub-panel.pages.dev`. A Workers deployment of the same code exists too, but `*.workers.dev` is
blocked at the network level in some regions (TLS handshake failure), while the `pages.dev` hostname works.

```pwsh
cd extension/worker/pages
npx wrangler kv namespace create PANEL_KV        # once; paste the id into this folder's wrangler.toml
npx wrangler pages project create streamerhub-panel --production-branch main
npx wrangler pages secret put EXTENSION_SECRET --project-name streamerhub-panel
npx wrangler pages deploy assets --project-name streamerhub-panel
```

Pages bakes secrets at deploy time: **redeploy after changing `EXTENSION_SECRET`**. Keep the runtime files in
`pages/assets` in sync with `src` after edits:

```pwsh
Copy-Item extension/worker/src/*.js extension/worker/pages/assets -Force
```

Then point the app and the extension at the deployed URL:

- `extension/panel.js` and `extension/config.js`: `WORKER_URL`.
- `core/Panel/FirstBoardClient.cs`: `DefaultBaseUrl` (or set the `STREAMERHUB_PANEL_URL` environment variable).

All three must be the same host.

## 2. Register the Extension

In the [Twitch developer console](https://dev.twitch.tv/console/extensions):

1. Create the extension; add the **Panel** view (height 460) and the **Config** view.
2. No Bits, no chat capabilities. Configuration is handled by our own service.
3. Upload a zip of this folder's static files (HTML/CSS/JS/PNG). Exclude the `worker` folder and every
   `*.test.mjs` file — they are not extension assets.
4. If the console has an allowlist for backend/connect domains, add the Worker's host (for example
   `streamerhub-panel.<account>.workers.dev`); Twitch's hosted iframe blocks an unlisted host and the panel
   would only show "Board unavailable". Hosted Test is the quickest way to confirm it.
5. Submit with a privacy policy, terms, screenshots and a support email. Upload the icon at 100 × 100.

Until the extension passes review it is visible only to test accounts added in the console. That is enough
for Hosted Test with the streamer's own channel.

## 3. Pair a channel

1. Streamer Hub → Settings → Connections → **First-chatter board (Twitch panel)** → *Create pairing code*.
2. Twitch dashboard → Extensions → First Chatter → **Configure** → paste the code → Save.
3. Back in the app, *Check link* proves the pairing (the Worker answers with the channel id), then the current
   board is published. The code is a write credential stored in the Windows secret vault; creating a new code
   asks the Worker to unpublish the old one before it is replaced.

## 4. What the panel shows

- Top 8 by all-time first-chatter count: podium for 1st–3rd, rows 4–8.
- A custom dark navy look, English and Arabic (RTL), avatars when the app knows them.
- States: not linked, nobody yet, available, stale (older than 24 h), unavailable.
- Live updates arrive over PubSub; a visible panel also polls every 15 minutes as a fallback.

## Counting rules (in Streamer Hub)

- First = the earliest counted chat line whose **Twitch** send time (`tmi-sent-ts`) is at or after the
  stream's `started_at`, credited once per stream.
- The app must have been connected to chat before the stream started. Opened mid-stream → nobody is
  credited for that stream (no false firsts).
- Bots, the broadcaster and the app's own messages never count.
- The app republishes after "Reset everything" and after restoring a backup, so deleted names leave the
  public board.

## Listing assets

`docs/extensions/assets/` holds the images the Twitch console asks for in **Version Details**:

| File | Size | Used for |
| --- | --- | --- |
| `logo-100.png` | 100 × 100 | Logo / icon |
| `discovery-300x200.png` | 300 × 200, opaque | Discovery image |
| `screenshot-1024x768.png` | 1024 × 768 (4:3) | Main screenshot |
| `screenshot-pairing-1024x768.png` | 1024 × 768 | Pairing screenshot |
| `taskbar-24.png` | 24 × 24, transparent | Taskbar Icon (Version Details) |

The taskbar icon is a gold "1" medal rather than the trophy: at 24 px the trophy turns into an unreadable
blob, and the medal stays legible. It is drawn in VectorCraft (see `R:\Apps\ArtCrafts\VectorCraft`), not
downscaled from the logo.

They are rendered from `extension/brand.html` with the real panel and Configure page in iframes (open it
through a local server; a screenshot of each `#logo`, `#discovery`, `#shot` and `#shot2` element is the asset).
Re-render after changing the panel so the listing stays truthful. `brand.html` is not part of the upload zip.

## Troubleshooting

| Symptom | Cause |
| --- | --- |
| Panel says "Not connected" | The channel never pasted a code in Configure. |
| Settings shows `PAIRING EXPIRED` | The code was rotated (new code created) or the Worker KV was cleared. Pair again. |
| Panel says "Board unavailable" | Worker down or unreachable; it recovers on its own. |
| Board stale after a reset | Publish now from Settings, or wait for the next first. |
| `403` when saving a code | Only the channel owner can pair from Configure. |

## Limits

- 20 rows stored, 8 shown; body ≤ 8 KB; names ≤ 40 characters.
- One publish per code per 2 seconds; PubSub 100 messages/min and 5 KB per message.
- Responses are not cached by the Worker; the panel reads once on load, follows PubSub, and polls every
  15 minutes while visible as a fallback.
