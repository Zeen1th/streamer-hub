import type { ActionTrigger } from '../rpc/contracts.ts';
import { containsWord } from './wordMatch.ts';

/**
 * Every chat command a Twitch Chat trigger answers to, cleaned and without repeats.
 * Triggers made before several commands were allowed only have `chatCommand`.
 */
export function triggerChatCommands(trigger: Pick<ActionTrigger, 'chatCommand' | 'chatCommands'>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [...(trigger.chatCommands ?? []), trigger.chatCommand ?? '']) {
    const cmd = (raw ?? '').trim();
    const key = cmd.toLowerCase();
    if (!cmd || seen.has(key)) continue;
    seen.add(key);
    out.push(cmd);
  }
  return out;
}

/** Does this chat line match one of the trigger's commands, using the trigger's match mode? */
export function chatMessageMatchesTrigger(
  trigger: Pick<ActionTrigger, 'chatCommand' | 'chatCommands' | 'matchMode'>,
  chatMessage: string,
): boolean {
  const rawMsg = chatMessage.trim().toLowerCase();
  if (!rawMsg) return false;
  const mode = trigger.matchMode || 'startsWith';
  return triggerChatCommands(trigger).some((command) => commandHits(mode, rawMsg, command.toLowerCase()));
}

/** exact: the whole line; contains: as its own word; anywhere: even inside a word; startsWith: first word. */
function commandHits(mode: NonNullable<ActionTrigger['matchMode']>, rawMsg: string, cmd: string): boolean {
  if (mode === 'exact') return rawMsg === cmd;
  if (mode === 'contains') return containsWord(rawMsg, cmd);
  if (mode === 'anywhere') return rawMsg.includes(cmd);
  return rawMsg === cmd || rawMsg.startsWith(`${cmd} `);
}

/** The chat command (of the trigger list) that a chat line used, longest first, or null when none did. */
export function matchedChatCommand(
  triggers: ReadonlyArray<Pick<ActionTrigger, 'type' | 'enabled' | 'chatCommand' | 'chatCommands' | 'matchMode'>> | undefined,
  chatMessage: string,
): string | null {
  const rawMsg = chatMessage.trim().toLowerCase();
  let best: string | null = null;
  for (const trigger of triggers ?? []) {
    if (trigger.type !== 'twitch_chat' || !trigger.enabled) continue;
    const mode = trigger.matchMode || 'startsWith';
    for (const command of triggerChatCommands(trigger)) {
      const cmd = command.toLowerCase();
      const hit = commandHits(mode, rawMsg, cmd);
      if (hit && (best === null || command.length > best.length)) best = command;
    }
  }
  return best;
}
