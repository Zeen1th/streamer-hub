import { useEffect, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronUp, Clapperboard, ExternalLink, Pause, Play, SkipForward, Trash2, TriangleAlert, X } from 'lucide-react';
import { t } from '../../i18n/translations';
import { twitchClipUrl } from '../../lib/twitchClipLink';
import type { ClipRequest } from '../../lib/clipRequestQueue';
import { useClipRequestStore } from '../../store/clipRequestStore';
import { Button } from '../ui/Button';
import { cn } from '../../lib/cn';

/** 28.4 -> "0:28". */
export function formatClipLength(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

const iconButton =
  'grid size-[26px] shrink-0 place-items-center rounded-[6px] text-[#9aa3af] transition-colors hover:bg-white/[0.1] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:pointer-events-none disabled:opacity-30';

function ClipRow({ request, lang, playing, children }: { request: ClipRequest; lang: 'en' | 'ar'; playing?: boolean; children?: ReactNode }) {
  return (
    <li
      className={cn(
        'flex items-center gap-2.5 rounded-[8px] border p-1.5',
        playing ? 'border-fuchsia-400/30 bg-fuchsia-500/[0.07]' : 'border-white/[0.06] bg-[#1a2228]',
      )}
    >
      <a
        href={twitchClipUrl(request.slug)}
        target="_blank"
        rel="noreferrer"
        title={t(lang, 'clipreq.queue.open')}
        className="relative block h-[36px] w-[64px] shrink-0 overflow-hidden rounded-[5px] bg-black"
      >
        {request.thumbnailUrl ? (
          <img src={request.thumbnailUrl} alt="" className="size-full object-cover" loading="lazy" />
        ) : (
          <span className="grid size-full place-items-center text-fuchsia-300/70">
            <Clapperboard size={14} aria-hidden />
          </span>
        )}
        <span dir="ltr" className="absolute bottom-0.5 end-0.5 rounded-[3px] bg-black/75 px-1 font-mono text-[9.5px] leading-[14px] text-white tabular-nums">
          {formatClipLength(request.durationSeconds)}
        </span>
        <ExternalLink size={10} className="absolute end-0.5 top-0.5 text-white/80 drop-shadow" aria-hidden />
      </a>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[12.5px] font-semibold text-white" dir="auto" title={request.title}>
          {request.title}
        </div>
        <div className="truncate text-[10.5px] text-[#9aa3af]">
          <bdi dir="auto">{t(lang, 'clipreq.queue.by', { name: request.requestedBy })}</bdi>
          <span aria-hidden> · </span>
          <bdi dir="auto">{request.channel}</bdi>
        </div>
      </div>
      {children && <div className="flex shrink-0 items-center gap-0.5">{children}</div>}
    </li>
  );
}

/** What waits, what plays, and the streamer's controls: play / pause, skip, reorder, remove, clear. */
export function ClipRequestQueuePanel({ lang, compact = false }: { lang: 'en' | 'ar'; compact?: boolean }) {
  const queue = useClipRequestStore((s) => s.queue);
  const playing = useClipRequestStore((s) => s.playing);
  const paused = useClipRequestStore((s) => s.paused);
  const overlayMissing = useClipRequestStore((s) => s.overlayMissing);
  const store = useClipRequestStore.getState;
  const me = t(lang, 'clipreq.queue.streamer');
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    if (!confirmClear) return;
    const timer = setTimeout(() => setConfirmClear(false), 3000);
    return () => clearTimeout(timer);
  }, [confirmClear]);

  const running = !paused && (playing || queue.length === 0);

  return (
    <div className="flex flex-col gap-3" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <div className="flex flex-wrap items-center gap-1.5">
        {running && playing ? (
          <Button size="sm" variant="outline" onClick={() => void store().pause(me)} className="h-[28px] gap-1.5 px-2.5 text-[11.5px]">
            <Pause size={12} /> {t(lang, 'clipreq.queue.pause')}
          </Button>
        ) : (
          <Button
            size="sm"
            onClick={() => store().resume(me)}
            disabled={queue.length === 0 && !paused}
            className="h-[28px] gap-1.5 px-2.5 text-[11.5px]"
          >
            <Play size={12} /> {t(lang, paused ? 'clipreq.queue.resume' : 'clipreq.queue.play')}
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          disabled={!playing}
          onClick={() => void store().skip(me)}
          className="h-[28px] gap-1.5 px-2.5 text-[11.5px]"
        >
          <SkipForward size={12} /> {t(lang, 'clipreq.queue.skip')}
        </Button>
        <span className="flex-1" />
        <Button
          size="sm"
          variant="outline"
          disabled={queue.length === 0}
          onClick={() => {
            if (confirmClear) {
              store().clear(me);
              setConfirmClear(false);
            } else {
              setConfirmClear(true);
            }
          }}
          className={cn('h-[28px] gap-1.5 px-2.5 text-[11.5px]', confirmClear && 'border-red-400/60 bg-red-500/15 text-red-200 hover:bg-red-500/25')}
        >
          <Trash2 size={12} /> {t(lang, confirmClear ? 'clipreq.queue.clearConfirm' : 'clipreq.queue.clear')}
        </Button>
      </div>

      {paused && (
        <p role="status" className="flex items-center gap-2 rounded-[8px] border border-sky-400/25 bg-sky-500/[0.08] px-2.5 py-2 text-[11.5px] text-sky-100">
          <Pause size={13} className="shrink-0 text-sky-300" aria-hidden />
          <span>{t(lang, 'clipreq.queue.paused')}</span>
        </p>
      )}
      {overlayMissing && (
        <div role="alert" className="flex items-start gap-2 rounded-[8px] border border-amber-500/40 bg-amber-500/10 p-2.5 text-[11.5px] leading-relaxed text-amber-200">
          <TriangleAlert size={14} className="mt-0.5 shrink-0 text-amber-400" aria-hidden />
          <span>{t(lang, 'clipreq.queue.overlayMissing')}</span>
        </div>
      )}

      <section className="flex flex-col gap-1.5">
        <h4 className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[#9aa3af]">{t(lang, 'clipreq.queue.nowPlaying')}</h4>
        {playing ? (
          <ul>
            <ClipRow request={playing} lang={lang} playing />
          </ul>
        ) : (
          <p className="text-[11.5px] text-[#9aa3af]">{t(lang, 'clipreq.queue.nothingPlaying')}</p>
        )}
      </section>

      <section className="flex flex-col gap-1.5">
        <h4 className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-[#9aa3af]">
          <span>{t(lang, 'clipreq.queue.upNext')}</span>
          {queue.length > 0 && <span className="rounded-full bg-white/[0.08] px-1.5 font-mono text-[10px] text-white tabular-nums">{queue.length}</span>}
        </h4>
        {queue.length === 0 ? (
          <p className="text-[11.5px] leading-relaxed text-[#9aa3af]">{t(lang, 'clipreq.queue.empty')}</p>
        ) : (
          <ol className={cn('space-y-1.5', compact ? 'max-h-[300px] overflow-y-auto pe-1 -me-1' : undefined)}>
            {queue.map((request, index) => (
              <ClipRow key={request.id} request={request} lang={lang}>
                <button
                  type="button"
                  onClick={() => store().move(request.id, -1)}
                  disabled={index === 0}
                  aria-label={t(lang, 'clipreq.queue.moveUp')}
                  title={t(lang, 'clipreq.queue.moveUp')}
                  className={iconButton}
                >
                  <ChevronUp size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => store().move(request.id, 1)}
                  disabled={index === queue.length - 1}
                  aria-label={t(lang, 'clipreq.queue.moveDown')}
                  title={t(lang, 'clipreq.queue.moveDown')}
                  className={iconButton}
                >
                  <ChevronDown size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => store().remove(request.id, me)}
                  aria-label={t(lang, 'clipreq.queue.remove')}
                  title={t(lang, 'clipreq.queue.remove')}
                  className={cn(iconButton, 'hover:bg-red-500/15 hover:text-red-300')}
                >
                  <X size={14} />
                </button>
              </ClipRow>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
