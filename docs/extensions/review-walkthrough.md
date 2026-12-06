# First Chatter — reviewer walkthrough & change log

Paste this into **Status → Submit For Review → Walkthrough Guide and Change Log**.

## What the extension is

First Chatter is a **panel** extension. It shows a leaderboard of the viewers who were first to chat after
each stream went live: a podium for the top three, the rest of the top eight, and live updates while the
streamer is live. It appears below the player on the channel page.

The board is produced by **Streamer Hub**, the streamer's free desktop application (Windows). The app reads
the streamer's own Twitch chat, works out who spoke first after the stream started, and publishes the board
to our backend; the panel displays it. The extension itself never reads chat and never asks viewers for
their identity.

- Review channel: **https://www.twitch.tv/zeen1_th** (the extension is active there as a panel)
- Backend: `https://streamerhub-panel.pages.dev` (Cloudflare; allowlisted in Capabilities)
- Streamer Hub: https://github.com/Zeen1th/streamer-hub/releases

## What reviewers will see

1. **On the review channel** the panel shows a populated board with sample rows (published by a test
   Streamer Hub installation so the layout is visible). This is demo data; real boards are filled from the
   channel's own chat.
2. **On a channel where the extension is activated but not connected** (for example if you activate it on
   your own channel), the panel shows a clear "Not connected" state explaining that the channel has not
   linked Streamer Hub yet. This is the intended state, not an error.
3. **English and Arabic** are supported; the panel follows the viewer's Twitch language and renders
   right-to-left for Arabic.

## Setup for a real streamer (for context)

1. The streamer installs Streamer Hub and connects their Twitch account (as they already do for its other
   tools).
2. In Streamer Hub → Settings → Connections → First-chatter board they press **Create pairing code**.
3. In Twitch → Extensions → First Chatter → **Configure** they paste that code and save. The Configure view
   confirms "Linked".
4. The app publishes the board; the panel shows it. No bot account is needed.

Reviewers cannot complete pairing without the desktop app, which is why the review channel is already
configured and populated.

## Data handling (summary)

- Stored per channel: public Twitch display names, public profile picture URLs, first-chatter counts, and
  the channel id.
- No account identifiers, no emails, no analytics, no advertising, no cookies.
- Boards are deleted when the streamer unlinks the extension or resets their board.
- Privacy policy: see the URL in Version Details.

## Change log

**0.0.1 — initial submission**
- Panel leaderboard with podium and top 8, live updates, EN/AR with RTL, empty and unlinked states.
- Pairing through the Configure view and a Streamer Hub desktop app.
- Public board served from Cloudflare, one record per channel.
