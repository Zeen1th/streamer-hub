import { useEffect, useState } from 'react';
import { AlertCircle, Bot, Check, Copy, ExternalLink, Plus, RefreshCw, Star, Trash2 } from 'lucide-react';
import { rpc } from '../../../rpc';
import { Channels, type BotAccountStatus, type BotAuthState } from '../../../rpc/contracts';
import { t, type Language } from '../../../i18n/translations';
import { useConnectionStore } from '../../../store/connectionStore';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { Switch } from '../../ui/Switch';
import { SettingRow } from './SettingRow';

/** How long Reconnect waits for the bot to come online before saying its sign-in ran out. */
const RECONNECT_TIMEOUT_MS = 12_000;
/** A Remove that is not confirmed goes back to normal after this long. */
const CONFIRM_TIMEOUT_MS = 6_000;

/**
 * Every bot account added in the app, one row each: status, Main badge, the leaderboard switch, Make main, Reconnect
 * and Remove. The last row adds another bot and walks through Twitch's login (code, success or what went wrong).
 */
export function BotAccountsList({ lang }: { lang: Language }) {
  const bots = useConnectionStore((s) => s.bots);
  const botAuth = useConnectionStore((s) => s.botAuth);
  const realBots = bots.filter((b) => !b.simulated);

  return (
    <>
      {bots.map((bot) => (
        <BotRow key={bot.login} bot={bot} lang={lang} canMakeMain={!bot.isMain && !bot.simulated && realBots.length > 1} />
      ))}
      <AddBotRow lang={lang} auth={botAuth} empty={bots.length === 0} />
    </>
  );
}

const startLogin = () => rpc.invoke(Channels.TwitchBotAuthorize).catch(() => undefined);
const resetLogin = () => rpc.invoke(Channels.TwitchBotAuthorizeCancel).catch(() => undefined);

function AddBotRow({ lang, auth, empty }: { lang: Language; auth: BotAuthState; empty: boolean }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(id);
  }, [copied]);

  if (auth.phase === 'starting') {
    return (
      <SettingRow icon={<RefreshCw size={17} className="animate-spin text-ink/70" />} title={t(lang, 'settings.bots.add')} description={t(lang, 'settings.bots.starting')}>
        <Button variant="ghost" size="sm" onClick={resetLogin}>
          {t(lang, 'settings.bots.cancel')}
        </Button>
      </SettingRow>
    );
  }

  if (auth.phase === 'waiting') {
    const copy = () => {
      void navigator.clipboard?.writeText(auth.userCode).then(() => setCopied(true)).catch(() => undefined);
    };
    return (
      <div className="setting-row flex items-start gap-4 rounded-[6px] border border-purple-500/30 bg-[#2a3036] px-4 py-3.5">
        <span className="mt-0.5 grid size-5 shrink-0 place-items-center text-[#d8b4fe]" aria-hidden>
          <RefreshCw size={17} className="animate-spin [animation-duration:2.4s]" />
        </span>
        <div className="min-w-0 flex-1">
          <div dir="auto" className="text-start font-sans text-[13.5px] leading-5 text-ink">{t(lang, 'settings.bots.waitingTitle')}</div>
          <div dir="auto" className="mt-0.5 max-w-[62ch] text-start font-sans text-[12px] leading-4 text-muted">{t(lang, 'settings.bots.waitingHint')}</div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <output
              dir="ltr"
              aria-live="polite"
              className="select-all rounded-[4px] border border-white/[0.12] bg-black/25 px-3 py-1 font-mono text-[17px] font-semibold tracking-[0.18em] text-white tabular-nums"
            >
              {auth.userCode}
            </output>
            <Button variant="outline" size="sm" onClick={copy}>
              {copied ? <Check size={13} className="text-emerald-400" /> : <Copy size={13} />}
              {copied ? t(lang, 'settings.bots.copied') : t(lang, 'settings.bots.copy')}
            </Button>
            {auth.verificationUri && (
              <a
                href={auth.verificationUri}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-[26px] items-center gap-1.5 rounded-[4px] border border-transparent px-2.5 text-[11.5px] text-[#9da6bc] hover:bg-white/[0.06] hover:text-[#f0f3fa]"
              >
                <ExternalLink size={13} />
                {t(lang, 'settings.bots.openPage')}
              </a>
            )}
          </div>
        </div>
        <Button variant="ghost" size="sm" onClick={resetLogin}>
          {t(lang, 'settings.bots.cancel')}
        </Button>
      </div>
    );
  }

  if (auth.phase === 'added') {
    return (
      <SettingRow
        icon={<Check size={18} className="text-emerald-400" />}
        title={<span dir="auto">{t(lang, 'settings.bots.addedTitle', { name: auth.login })}</span>}
        description={auth.waitingForStreamer ? t(lang, 'settings.bots.addedWaitHint') : t(lang, 'settings.bots.addedHint')}
      >
        <Button variant="ghost" size="sm" onClick={resetLogin}>
          {t(lang, 'settings.bots.done')}
        </Button>
        <Button size="sm" onClick={startLogin}>
          <Plus size={13} />
          {t(lang, 'settings.bots.addAnother')}
        </Button>
      </SettingRow>
    );
  }

  if (auth.phase === 'failed') {
    const key = `settings.bots.error.${auth.error}`;
    const message = t(lang, key);
    return (
      <SettingRow
        icon={<AlertCircle size={18} className="text-amber-400" />}
        title={t(lang, 'settings.bots.failedTitle')}
        description={<span title={auth.detail || undefined}>{message === key ? t(lang, 'settings.bots.error.login-failed') : message}</span>}
      >
        <Button variant="ghost" size="sm" onClick={resetLogin}>
          {t(lang, 'settings.bots.cancel')}
        </Button>
        <Button size="sm" onClick={startLogin}>
          <RefreshCw size={13} />
          {t(lang, 'settings.bots.tryAgain')}
        </Button>
      </SettingRow>
    );
  }

  return (
    <SettingRow
      icon={<Plus size={18} />}
      title={t(lang, 'settings.bots.add')}
      description={empty ? `${t(lang, 'settings.bots.empty')} ${t(lang, 'settings.bots.addHint')}` : t(lang, 'settings.bots.addHint')}
    >
      <Button size="sm" onClick={startLogin}>
        <Bot size={13} />
        {t(lang, 'settings.bots.add')}
      </Button>
    </SettingRow>
  );
}

function BotRow({ bot, lang, canMakeMain }: { bot: BotAccountStatus; lang: Language; canMakeMain: boolean }) {
  const [confirming, setConfirming] = useState(false);
  const [reconnect, setReconnect] = useState<'idle' | 'busy' | 'failed'>('idle');

  // An unanswered "Remove?" goes back to normal on its own
  useEffect(() => {
    if (!confirming) return;
    const id = setTimeout(() => setConfirming(false), CONFIRM_TIMEOUT_MS);
    return () => clearTimeout(id);
  }, [confirming]);

  // Reconnect: done when the bot comes online, failed when it does not in time
  useEffect(() => {
    if (reconnect !== 'busy') return;
    if (bot.connected) {
      setReconnect('idle');
      return;
    }
    const id = setTimeout(() => setReconnect('failed'), RECONNECT_TIMEOUT_MS);
    return () => clearTimeout(id);
  }, [reconnect, bot.connected]);

  const doReconnect = () => {
    setReconnect('busy');
    rpc
      .invoke(Channels.TwitchBotReconnect, { login: bot.login })
      .then((res) => {
        if (!res?.ok) setReconnect('failed');
      })
      .catch(() => setReconnect('failed'));
  };

  const status = bot.connected ? t(lang, 'settings.bots.connected') : t(lang, 'settings.bots.offline');
  const description = confirming
    ? <span className="text-amber-300">{t(lang, 'settings.bots.confirmRemove', { name: bot.login })}</span>
    : reconnect === 'failed' && !bot.connected
      ? <span className="text-amber-300">{t(lang, 'settings.bots.reconnectFailed')}</span>
      : bot.simulated
        ? `${t(lang, 'settings.bots.example')} · ${status}`
        : bot.isMain
          ? `${status} · ${t(lang, 'settings.bots.mainHint')}`
          : status;

  return (
    <SettingRow
      icon={<span className={`block size-2.5 rounded-full ${bot.connected ? 'bg-emerald-500' : 'bg-ink/30'}`} />}
      title={
        <span className="inline-flex items-center gap-2">
          <span dir="ltr">@{bot.login}</span>
          {bot.isMain && (
            <Badge tone="primary">
              <Star size={10} aria-hidden className="fill-current" />
              {t(lang, 'settings.bots.main')}
            </Badge>
          )}
        </span>
      }
      description={description}
    >
      {confirming ? (
        <>
          <Button variant="ghost" size="sm" autoFocus onClick={() => setConfirming(false)}>
            {t(lang, 'settings.bots.keep')}
          </Button>
          <Button
            variant="danger"
            size="sm"
            onClick={() => {
              setConfirming(false);
              rpc.invoke(Channels.TwitchBotForget, { login: bot.login }).catch(() => undefined);
            }}
          >
            <Trash2 size={13} />
            {t(lang, 'settings.bots.remove')}
          </Button>
        </>
      ) : (
        <>
          {!bot.connected && !bot.simulated && (
            <Button variant="outline" size="sm" disabled={reconnect === 'busy'} onClick={doReconnect}>
              <RefreshCw size={13} className={reconnect === 'busy' ? 'animate-spin' : undefined} />
              {reconnect === 'busy' ? t(lang, 'settings.bots.reconnecting') : t(lang, 'settings.bots.reconnect')}
            </Button>
          )}
          {canMakeMain && (
            <Button variant="ghost" size="sm" onClick={() => rpc.invoke(Channels.TwitchBotSetMain, { login: bot.login }).catch(() => undefined)}>
              {t(lang, 'settings.bots.makeMain')}
            </Button>
          )}
          {!bot.simulated && (
            <label className="mx-2 inline-flex items-center gap-2 font-sans text-[12px] text-muted">
              {t(lang, 'settings.bots.leaderboard')}
              <Switch
                size="settings"
                checked={bot.showOnLeaderboard}
                label={t(lang, 'settings.bots.leaderboardLabel', { name: bot.login })}
                onChange={(show) => rpc.invoke(Channels.TwitchBotSetLeaderboard, { login: bot.login, show }).catch(() => undefined)}
              />
            </label>
          )}
          <Button
            variant="outline"
            size="sm"
            aria-label={t(lang, 'settings.bots.removeLabel', { name: bot.login })}
            title={t(lang, 'settings.bots.removeLabel', { name: bot.login })}
            onClick={() => setConfirming(true)}
          >
            <Trash2 size={13} />
            {t(lang, 'settings.bots.remove')}
          </Button>
        </>
      )}
    </SettingRow>
  );
}
