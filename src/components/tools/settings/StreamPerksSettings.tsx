import { useState } from 'react';
import { Crown, MessageSquareQuote, Pin, Shield, X } from 'lucide-react';
import { t } from '../../../i18n/translations';
import { rpc } from '../../../rpc';
import { Channels } from '../../../rpc/contracts';
import { sameStream } from '../../../lib/liveTracker';
import { streamsLeft } from '../../../lib/streamPerks';
import { usePerksStore } from '../../../store/perksStore';
import { useSettingsStore } from '../../../store/settingsStore';
import { Switch } from '../../ui/Switch';
import { SettingGroup, SettingRow } from './SettingRow';

/**
 * Settings > Connections: the first chatter of each stream (pinned in Twitch chat, shielded until the stream ends) and
 * the VIPs that last a number of streams (given by a VIP or Steal VIP step).
 */
export function StreamPerksSettings() {
  const language = useSettingsStore((s) => s.language);
  const lang = language === 'ar' ? 'ar' : 'en';
  const perks = usePerksStore((s) => s.perks);
  const liveStream = usePerksStore((s) => s.liveStream);
  const twitchStream = usePerksStore((s) => s.twitchStream);
  const { setSettings, forgetVip } = usePerksStore.getState();
  const [ending, setEnding] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const first = sameStream(perks.firstChatter?.streamStartedAt, liveStream) ? perks.firstChatter : null;

  const endNow = async (login: string) => {
    setEnding(login);
    setError(null);
    try {
      const res = await rpc.invoke(Channels.TwitchModerationUnvip, { target: login });
      if (res?.ok) forgetVip(login);
      else setError(res?.error ?? 'Failed');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed');
    } finally {
      setEnding(null);
    }
  };

  return (
    <SettingGroup title={t(lang, 'perks.group')}>
      <SettingRow icon={<MessageSquareQuote size={18} />} title={t(lang, 'perks.firstChatter')} description={t(lang, 'perks.firstChatterHint')}>
        <Switch checked={perks.settings.enabled} onChange={(enabled) => setSettings({ enabled })} label={t(lang, 'perks.firstChatter')} />
      </SettingRow>
      {perks.settings.enabled && (
        <>
          <SettingRow icon={<Pin size={18} />} title={t(lang, 'perks.pin')} description={t(lang, 'perks.pinHint')}>
            <Switch checked={perks.settings.pin} onChange={(pin) => setSettings({ pin })} label={t(lang, 'perks.pin')} />
          </SettingRow>
          <SettingRow icon={<Shield size={18} />} title={t(lang, 'perks.shield')} description={t(lang, 'perks.shieldHint')}>
            <Switch checked={perks.settings.shield} onChange={(shield) => setSettings({ shield })} label={t(lang, 'perks.shield')} />
          </SettingRow>
          <p dir="auto" className="px-1 pb-1 text-[12px] text-muted">
            {first ? (
              <>
                {t(lang, 'perks.thisStream')} <bdi dir="auto" className="font-semibold text-ink">{first.displayName}</bdi>
              </>
            ) : liveStream !== null ? (
              t(lang, 'perks.waiting')
            ) : (
              t(lang, 'perks.offline')
            )}
          </p>
        </>
      )}

      <SettingRow icon={<Crown size={18} />} title={t(lang, 'perks.timedVips')} description={t(lang, 'perks.timedVipsHint')} />
      {perks.timedVips.length === 0 ? (
        <p dir="auto" className="px-1 pb-1 text-[12px] text-muted">{t(lang, 'perks.noTimedVips')}</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {perks.timedVips.map((vip) => {
            const left = streamsLeft(vip, twitchStream);
            return (
              <li key={vip.login} className="setting-row flex min-h-[48px] items-center gap-3 rounded-[6px] border border-white/[0.07] bg-[#2a3036] px-4 py-2">
                <Crown size={15} className="shrink-0 text-[#e879f9]" aria-hidden />
                <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-ink">
                  <bdi dir="auto">{vip.displayName}</bdi>
                </span>
                <span dir="auto" className="shrink-0 text-[12px] text-muted">
                  {left === 0 ? t(lang, 'perks.endsNow') : t(lang, left === 1 ? 'perks.leftOne' : 'perks.leftN', { n: String(left), total: String(vip.streams) })}
                </span>
                <button
                  type="button"
                  disabled={ending === vip.login}
                  onClick={() => void endNow(vip.login)}
                  className="inline-flex h-[28px] shrink-0 items-center gap-1 rounded-[4px] px-2 text-[12px] text-muted transition-colors hover:bg-white/[0.08] hover:text-ink disabled:opacity-50"
                >
                  <X size={13} aria-hidden />
                  <span dir="auto">{t(lang, 'perks.endNow')}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {error && <p dir="auto" className="px-1 text-[12px] text-danger">{error}</p>}
    </SettingGroup>
  );
}
