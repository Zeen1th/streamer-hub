// Publishes the first-chatter board to the host, which forwards it to the Twitch Extension backend. One payload per
// change, debounced; a failed publish stays pending and is retired with backoff instead of being marked as sent.

import { rpc } from '../rpc';
import { Channels } from '../rpc/contracts';
import { useChatterStore } from '../store/chatterStore';
import { createBoardSender } from './boardSender';
import { boardPayload } from './firstChatter';
import type { UserStatsMap } from './stats';

const sender = createBoardSender({
  send: (payload) => rpc.invoke(Channels.PanelPublish, payload),
});

/** Avatars the app already knows from chat, keyed by login; anything else falls back to initials on the panel. */
function avatarLookup(): (login: string) => string | undefined {
  const avatars = new Map<string, string | undefined>();
  for (const chatter of useChatterStore.getState().getAllChatters()) {
    if (chatter.login) avatars.set(chatter.login.toLowerCase(), chatter.avatarUrl);
  }
  return (login) => avatars.get(login.toLowerCase());
}

export function publishFirstBoard(users: UserStatsMap): void {
  const payload = boardPayload(users, Date.now(), avatarLookup());
  sender.publish(payload.rows, payload.at);
}

/** Used after "Reset everything" and after restoring a backup, so the public board never keeps deleted names. */
export function publishEmptyBoard(): void {
  sender.publish([], Date.now());
}

/** The settings card's "Publish now": sends immediately and reports whether the host accepted it. */
export async function publishBoardNow(users: UserStatsMap): Promise<{ ok: boolean }> {
  const payload = boardPayload(users, Date.now(), avatarLookup());
  sender.publish(payload.rows, payload.at);
  return { ok: await sender.flush() };
}
