import { CheckCircle2, Copy, Link2, TriangleAlert, Trophy } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { t } from '../../../i18n/translations';
import { publishBoardNow } from '../../../lib/firstBoardPublisher';
import { rpc } from '../../../rpc';
import { Channels } from '../../../rpc/contracts';
import { useSettingsStore } from '../../../store/settingsStore';
import { useStatsStore } from '../../../store/statsStore';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';

interface PanelStatus {
  hasCode: boolean;
  paired: boolean;
  channelId: string | null;
  matches: boolean | null;
  lastPublishAt: string | null;
  lastError: string | null;
}

/**
 * Settings > Connections: links the Twitch panel Extension to this app. The streamer creates a code here and pastes
 * it into the extension's Configure view; the host then proves the pairing and publishes the board with that code.
 */
export function FirstBoardCard() {
  const language = useSettingsStore((s) => s.language);
  const lang = language === 'ar' ? 'ar' : 'en';
  const [status, setStatus] = useState<PanelStatus | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const autoPublished = useRef(false);

  const load = useCallback(async () => {
    try {
      setStatus(await rpc.invoke(Channels.PanelGetStatus, undefined, 4000));
    } catch {
      setStatus(null);
    }
  }, []);

  const publish = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await publishBoardNow(useStatsStore.getState().allTime);
      if (!result.ok) setError(t(lang, 'firstBoard.publishFailed'));
      await load();
    } catch {
      setError(t(lang, 'firstBoard.unreachable'));
    } finally {
      setBusy(false);
    }
  }, [lang, load]);

  useEffect(() => {
    void load();
    // The streamer pastes the code in another tab: refresh when they come back to the app
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [load]);

  // Once the Worker acknowledges the channel, push the current board so a re-paired channel is not empty
  useEffect(() => {
    if (!status?.paired || autoPublished.current) return;
    autoPublished.current = true;
    if (!status.lastPublishAt) void publish();
  }, [status?.paired, status?.lastPublishAt, publish]);

  const create = async () => {
    setBusy(true);
    setError(null);
    autoPublished.current = false;
    try {
      const result = await rpc.invoke(Channels.PanelCreateCode, undefined, 8000);
      if (result.ok && result.code) {
        setCode(result.code);
        await load();
      } else {
        setError(result.error ?? 'unknown');
      }
    } catch {
      setError(t(lang, 'firstBoard.unreachable'));
    } finally {
      setBusy(false);
    }
  };

  /** Asks the host to prove the code really points at this channel (Worker answers with the channel id). */
  const checkLink = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await rpc.invoke(Channels.PanelPublish, { rows: [], at: Date.now(), dryRun: true }, 8000);
      if (!result.ok) setError(result.error ?? t(lang, 'firstBoard.wrongCode'));
      await load();
    } catch {
      setError(t(lang, 'firstBoard.unreachable'));
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    setBusy(true);
    setError(null);
    autoPublished.current = false;
    try {
      const result = await rpc.invoke(Channels.PanelDisconnect, undefined, 8000);
      if (!result.ok) setError(result.error ?? t(lang, 'firstBoard.unreachable'));
      setCode(null);
      await load();
    } catch {
      setError(t(lang, 'firstBoard.unreachable'));
    } finally {
      setBusy(false);
    }
  };

  const copyCode = async () => {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard blocked: the code is still visible to select
    }
  };

  const paired = !!status?.paired;
  const waiting = !paired && (!!code || !!status?.hasCode);
  const lastError = error ?? status?.lastError ?? null;

  return (
    <Card
      title={
        <div className="flex items-center gap-2">
          <Trophy size={16} className="text-primary" />
          <span>{t(lang, 'firstBoard.title')}</span>
        </div>
      }
    >
      <div className="space-y-4">
        <p className="text-[12px] leading-relaxed text-muted" dir="auto">
          {t(lang, 'firstBoard.desc')}
        </p>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-white/[0.08] bg-[#11131a] p-3">
          <div className="flex min-w-0 items-center gap-2 text-[12.5px]">
            {paired ? (
              <CheckCircle2 size={15} className="shrink-0 text-emerald-400" />
            ) : waiting ? (
              <Link2 size={15} className="shrink-0 text-sky-400" />
            ) : (
              <TriangleAlert size={15} className="shrink-0 text-amber-400" />
            )}
            <span className="min-w-0" dir="auto">
              {paired
                ? t(lang, 'firstBoard.linked', { channel: status?.channelId ?? '' })
                : waiting
                  ? t(lang, 'firstBoard.waiting')
                  : t(lang, 'firstBoard.unlinked')}
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {!paired && (
              <Button size="sm" variant={waiting ? 'outline' : 'primary'} disabled={busy} onClick={() => void create()}>
                <Trophy size={13} />
                {t(lang, 'firstBoard.create')}
              </Button>
            )}
            {waiting && (
              <Button size="sm" variant="primary" disabled={busy} onClick={() => void checkLink()}>
                <Link2 size={13} />
                {t(lang, 'firstBoard.checkLink')}
              </Button>
            )}
            {paired && (
              <>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void publish()}>
                  {t(lang, 'firstBoard.publishNow')}
                </Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void disconnect()}>
                  {t(lang, 'firstBoard.disconnect')}
                </Button>
              </>
            )}
          </div>
        </div>

        {paired && status?.matches === false && (
          <p className="rounded-md border border-amber-500/25 bg-amber-500/10 p-2.5 text-[11px] leading-relaxed text-amber-200" dir="auto">
            {t(lang, 'firstBoard.mismatch')}
          </p>
        )}

        {code && (
          <div className="space-y-2 rounded-md border border-primary/25 bg-primary/[0.08] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-muted">{t(lang, 'firstBoard.codeLabel')}</div>
              <Button size="sm" variant="outline" onClick={() => void copyCode()}>
                <Copy size={13} />
                {copied ? t(lang, 'firstBoard.copied') : t(lang, 'firstBoard.copy')}
              </Button>
            </div>
            <div className="select-all font-mono text-[18px] tracking-[0.18em] text-ink" dir="ltr">
              {code}
            </div>
          </div>
        )}

        {(waiting || code) && (
          <p className="text-[11px] leading-relaxed text-muted" dir="auto">
            {t(lang, 'firstBoard.codeSteps')}
          </p>
        )}

        {paired && status?.lastPublishAt && (
          <p className="text-[11px] text-muted">
            {t(lang, 'firstBoard.published', { when: new Date(status.lastPublishAt).toLocaleString() })}
          </p>
        )}
        {!paired && !waiting && <p className="text-[11px] text-muted">{t(lang, 'firstBoard.createHint')}</p>}
        {lastError && (
          <p className="rounded-md border border-amber-500/25 bg-amber-500/10 p-2.5 text-[11px] leading-relaxed text-amber-200" dir="auto">
            {t(lang, 'firstBoard.error', { error: lastError })}
          </p>
        )}
      </div>
    </Card>
  );
}
