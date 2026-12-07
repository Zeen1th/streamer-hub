import { AlertCircle } from 'lucide-react';
import type { SenderChoice } from '../../rpc/contracts';
import { t, type Language } from '../../i18n/translations';
import { useConnectionStore } from '../../store/connectionStore';
import { SegmentedControl } from '../ui/SegmentedControl';
import { cn } from '../../lib/cn';

interface SenderPickerProps {
  value: SenderChoice | undefined;
  onChange: (value: SenderChoice) => void;
  lang: Language;
  className?: string;
}

/**
 * Who sends a command's or reply's chat lines: the default sender, the streamer, the Main bot, or (with two bots or
 * more) one bot in particular. A bot that is picked by name but offline or removed falls back to the Main bot.
 */
export function SenderPicker({ value, onChange, lang, className }: SenderPickerProps) {
  const twitchChannel = useConnectionStore((s) => s.twitchChannel);
  const bots = useConnectionStore((s) => s.bots);
  const activeChatSender = useConnectionStore((s) => s.activeChatSender);
  const activeChatSenderLogin = useConnectionStore((s) => s.activeChatSenderLogin);

  const current: SenderChoice = value ?? 'default';
  const main = bots.find((b) => b.isMain);
  const anyConnected = bots.some((b) => b.connected);
  const pinned = current.startsWith('bot:') ? current.slice(4).toLowerCase() : null;
  const pinnedBot = pinned ? bots.find((b) => b.login.toLowerCase() === pinned) : undefined;

  const defaultName = activeChatSender === 'bot' ? (activeChatSenderLogin || main?.login || 'Bot') : (twitchChannel || 'Streamer');
  const warning = pinned
    ? !pinnedBot
      ? t(lang, 'sender.botMissing', { name: pinned })
      : !pinnedBot.connected
        ? t(lang, 'sender.botOffline', { name: pinnedBot.login })
        : null
    : current === 'bot' && !anyConnected
      ? t(lang, 'autoReplies.senderBotOffline')
      : null;

  return (
    <div className={cn('flex flex-col gap-2', className)}>
      <SegmentedControl<'default' | 'broadcaster' | 'bot'>
        value={pinned ? ('' as 'bot') : (current as 'default' | 'broadcaster' | 'bot')}
        onChange={(next) => onChange(next)}
        options={[
          { value: 'default', label: t(lang, 'autoReplies.senderDefault', { sender: defaultName }) },
          { value: 'broadcaster', label: `${t(lang, 'autoReplies.senderBroadcaster')}${twitchChannel ? ` (@${twitchChannel})` : ''}` },
          { value: 'bot', label: `${t(lang, 'sender.mainBot')}${main ? ` (@${main.login})` : ''}` },
        ]}
      />

      {bots.length > 1 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="me-1 font-sans text-[11px] text-muted">{t(lang, 'sender.specificBot')}</span>
          {bots.map((bot) => {
            const selected = pinned === bot.login.toLowerCase();
            return (
              <button
                key={bot.login}
                type="button"
                aria-pressed={selected}
                onClick={() => onChange(selected ? 'bot' : `bot:${bot.login.toLowerCase()}`)}
                className={cn(
                  'inline-flex h-[26px] items-center gap-1.5 rounded-[3px] border px-2 font-sans text-[11px] font-medium transition-colors duration-150',
                  selected
                    ? 'border-[#3d4856] bg-[#2e3338] text-white'
                    : 'border-[#2a323a] bg-[#161c22] text-[#8a94a0] hover:bg-[#20272e] hover:text-[#f0f3fa]',
                )}
              >
                <span aria-hidden className={cn('size-1.5 rounded-full', bot.connected ? 'bg-emerald-500' : 'bg-white/25')} />
                <span dir="ltr">@{bot.login}</span>
              </button>
            );
          })}
        </div>
      )}

      {warning && (
        <span className="inline-flex w-fit items-center gap-1 rounded border border-amber-500/25 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] text-amber-400">
          <AlertCircle size={11} aria-hidden />
          {warning}
        </span>
      )}
    </div>
  );
}
