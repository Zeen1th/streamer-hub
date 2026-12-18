import { useEffect, useState } from 'react';
import { AtSign, Info, Loader2, LogOut, Plug, ShieldCheck } from 'lucide-react';
import { t } from '../../../i18n/translations';
import type { TikTokStatus } from '../../../rpc/contracts';
import { useSettingsStore } from '../../../store/settingsStore';
import { useTikTokStore } from '../../../store/tiktokStore';
import { PlatformIcon } from '../../../overlay/PlatformIcon';
import { Button } from '../../ui/Button';
import { SettingGroup, SettingRow } from './SettingRow';

type Lang = 'en' | 'ar';

/** The coloured dot and short word for each connection state. */
function statusLook(status: TikTokStatus, enabled: boolean, lang: Lang): { dot: string; label: string } {
  switch (status.state) {
    case 'live':
      return { dot: 'bg-emerald-400', label: t(lang, 'tiktok.state.live') };
    case 'connecting':
    case 'checking':
      return { dot: 'bg-sky-400 animate-pulse', label: t(lang, `tiktok.state.${status.state}`) };
    case 'offline':
      return { dot: 'bg-amber-400', label: t(lang, 'tiktok.state.offline') };
    case 'error':
      return { dot: 'bg-rose-500', label: t(lang, 'tiktok.state.error') };
    default:
      return { dot: 'bg-white/30', label: enabled ? t(lang, 'tiktok.state.checking') : t(lang, 'tiktok.state.idle') };
  }
}

/** One plain sentence for the row under the status word. */
function statusDetail(status: TikTokStatus, lang: Lang): string {
  // Isolated so the @handle keeps its shape inside an Arabic sentence
  const name = status.username ? `\u2066@${status.username}\u2069` : '';
  switch (status.state) {
    case 'live':
      return t(lang, 'tiktok.detail.live', { name });
    case 'offline':
      return t(lang, 'tiktok.detail.offline', { name });
    case 'checking':
    case 'connecting':
      return t(lang, 'tiktok.detail.connecting', { name });
    case 'error': {
      const code = status.error ?? 'network';
      const known = ['user-not-found', 'rate-limited', 'sign-failed', 'network'].includes(code) ? code : 'network';
      return t(lang, `tiktok.error.${known}`, { name });
    }
    default:
      return t(lang, 'tiktok.detail.idle');
  }
}

/**
 * Settings > Connections > TikTok LIVE: the streamer's @username, Connect / Disconnect and where the
 * connection stands. Read-only: TikTok chat is shown in the chat overlay and the streamer chat, and never
 * runs commands, counters, leaderboards or stats.
 */
export function TikTokSettings() {
  const language = useSettingsStore((s) => s.language);
  const lang: Lang = language === 'ar' ? 'ar' : 'en';
  const { username, enabled, status, busy, lastError, connect, disconnect } = useTikTokStore();
  const [draft, setDraft] = useState(username);

  // Fill the box once the saved name arrives from the host
  useEffect(() => {
    setDraft((current) => (current === '' ? username : current));
  }, [username]);

  const look = statusLook(status, enabled, lang);
  const active = enabled || status.state !== 'idle';
  const canConnect = draft.trim().replace(/^@/, '').length > 0 && !busy;

  return (
    <SettingGroup>
      <h2 className="mb-1.5 flex items-center gap-2 font-sans text-[13.5px] font-semibold text-ink">
        <PlatformIcon platform="tiktok" size="18px" title="" />
        {t(lang, 'tiktok.title')}
      </h2>

      <SettingRow
        icon={<AtSign size={18} />}
        title={t(lang, 'tiktok.username')}
        description={t(lang, 'tiktok.usernameHint')}
      >
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (canConnect) void connect(draft);
          }}
        >
          <span className="relative inline-flex items-center">
            <span className="pointer-events-none absolute start-2.5 text-[13px] text-muted" aria-hidden>
              @
            </span>
            <input
              dir="ltr"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder={t(lang, 'tiktok.usernamePlaceholder')}
              aria-label={t(lang, 'tiktok.username')}
              spellCheck={false}
              autoComplete="off"
              className="h-[32px] w-[200px] rounded-[4px] border border-white/[0.09] bg-white/[0.05] ps-6 pe-2.5 font-mono text-[13px] text-ink outline-none placeholder:text-muted/70 focus:border-accent"
            />
          </span>
          {active && (
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void disconnect()}>
              <LogOut size={13} />
              {t(lang, 'tiktok.disconnect')}
            </Button>
          )}
          <Button type="submit" size="sm" variant={active ? 'outline' : 'primary'} disabled={!canConnect}>
            {busy ? <Loader2 size={13} className="animate-spin" /> : <Plug size={13} />}
            {active ? t(lang, 'tiktok.reconnect') : t(lang, 'tiktok.connect')}
          </Button>
        </form>
      </SettingRow>

      <SettingRow
        icon={<span className={`size-2.5 rounded-full ${look.dot}`} />}
        title={
          <span className="inline-flex items-center gap-2">
            {t(lang, 'tiktok.status')}
            <span className="font-semibold">{look.label}</span>
          </span>
        }
        description={
          <span title={status.state === 'error' ? status.detail : undefined}>
            {lastError === 'invalid-username' ? t(lang, 'tiktok.error.invalid-username') : statusDetail(status, lang)}
          </span>
        }
      />

      <SettingRow icon={<ShieldCheck size={18} />} title={t(lang, 'tiktok.readOnlyTitle')} description={t(lang, 'tiktok.readOnlyHint')} />

      <SettingRow icon={<Info size={18} />} title={t(lang, 'tiktok.unofficialTitle')} description={t(lang, 'tiktok.unofficialHint')} />
    </SettingGroup>
  );
}
