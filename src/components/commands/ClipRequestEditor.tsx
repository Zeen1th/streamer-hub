import { useState } from 'react';
import { Check, Clapperboard, Copy, ExternalLink, ListVideo, Radio } from 'lucide-react';
import type { OverlayAnimation, OverlayPosition, SequenceStep } from '../../rpc/contracts';
import { t } from '../../i18n/translations';
import type { ClipSkipWho } from '../../lib/clipSkip';
import { parseTwitchClipLink } from '../../lib/twitchClipLink';
import {
  CLIP_REQUEST_MESSAGE_KINDS,
  CLIP_REQUEST_ROLES,
  DEFAULT_CLIP_REQUEST_INPUT,
  DEFAULT_CLIP_REQUEST_SKIP_COMMAND,
  MAX_CLIP_REQUEST_MAX_PER_USER,
  MAX_CLIP_REQUEST_MAX_QUEUE,
  MAX_CLIP_REQUEST_SECONDS,
  MIN_CLIP_REQUEST_SECONDS,
  cleanChannelList,
  clipRequestMessageTemplate,
  clipRequestSettings,
  fillClipRequestMessage,
  type ClipRequestMessageKind,
  type ClipRequestSettings,
} from '../../lib/clipRequestQueue';
import { useClipRequestStore } from '../../store/clipRequestStore';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { SegmentedControl } from '../ui/SegmentedControl';
import { Slider } from '../ui/Slider';
import { Switch } from '../ui/Switch';
import { CaptionLookFields } from './ClipStepEditor';
import { ClipRequestQueuePanel } from './ClipRequestQueuePanel';

/** Everything the clip request command lets the streamer set. */
export interface ClipRequestEditorValue extends ClipRequestSettings {
  messages: Record<ClipRequestMessageKind, string>;
  /** The blocked list as typed (cleaned on save). */
  blockedText: string;
}

const POSITIONS: OverlayPosition[] = ['center', 'top-center', 'bottom-center', 'top-left', 'top-right', 'bottom-left', 'bottom-right', 'fullscreen'];
const ANIMATIONS: OverlayAnimation[] = ['zoom', 'fade', 'bounce', 'slide-up', 'slide-down', 'none'];
const SKIP_WHO: ClipSkipWho[] = ['requester_mods', 'mods', 'everyone', 'off'];
const OVERLAY_URL = 'http://127.0.0.1:49178/clip-request-overlay.html';

export function clipRequestEditorValue(step: SequenceStep, lang: 'en' | 'ar'): ClipRequestEditorValue {
  const s = clipRequestSettings(step.clipRequest, lang);
  return {
    ...s,
    messages: Object.fromEntries(
      CLIP_REQUEST_MESSAGE_KINDS.map((kind) => [kind, clipRequestMessageTemplate(step.clipRequest, kind, lang)]),
    ) as Record<ClipRequestMessageKind, string>,
    blockedText: s.blockedChannels.join(', '),
  };
}

export function clipRequestEditorToStep(value: ClipRequestEditorValue): Partial<SequenceStep> {
  const { messages, blockedText, allowedRoles, ...s } = value;
  return {
    clipRequest: {
      ...s,
      // left out = everyone
      ...(allowedRoles === null ? {} : { allowedRoles }),
      input: s.input.trim() || DEFAULT_CLIP_REQUEST_INPUT,
      blockedChannels: cleanChannelList(blockedText),
      caption: s.caption.trim(),
      skipCommand: s.skipCommand.trim() || DEFAULT_CLIP_REQUEST_SKIP_COMMAND,
      // empty = post nothing
      messages: Object.fromEntries(Object.entries(messages).map(([k, v]) => [k, v.trim()])),
    },
  };
}

/** 0 -> "Off", 90 -> "1:30", 45 -> "45s". */
function formatWait(seconds: number, off: string): string {
  if (seconds <= 0) return off;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m > 0 ? `${m}:${String(s).padStart(2, '0')}` : `${s}s`;
}

const selectClass =
  'h-9 w-full rounded-md border border-white/15 bg-[#11131a] px-3 font-sans text-[12.5px] text-foreground focus:border-accent focus:outline-none';
const chipClass =
  'rounded border border-white/10 bg-white/5 px-2 py-0.5 font-mono text-[11px] text-accent-text hover:border-accent hover:bg-accent/10 transition-colors';
const labelClass = 'font-sans text-[12px] font-medium text-zinc-300';
const boxClass = 'flex flex-col gap-2 rounded-md border border-white/[0.08] bg-[#11131a] p-3';
const sectionTitle = 'font-sans text-[12.5px] font-semibold text-zinc-100';

function SliderBox({ label, shown, children }: { label: string; shown: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] text-muted">{label}</span>
        <span className="font-mono text-[11px] text-zinc-300 tabular-nums" dir="ltr">{shown}</span>
      </div>
      {children}
    </div>
  );
}

interface ClipRequestEditorProps {
  lang: 'en' | 'ar';
  value: ClipRequestEditorValue;
  onChange: (patch: Partial<ClipRequestEditorValue>) => void;
}

export function ClipRequestEditor({ lang, value, onChange }: ClipRequestEditorProps) {
  const tx = (key: string, params?: Record<string, string | number>) => t(lang, `clipreq.${key}`, params);
  const [copied, setCopied] = useState(false);
  const [testLink, setTestLink] = useState('');
  const [testMessage, setTestMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const off = tx('off');

  const setMessage = (kind: ClipRequestMessageKind, text: string) => onChange({ messages: { ...value.messages, [kind]: text } });

  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(OVERLAY_URL);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { }
  };

  // A test goes through the real rules and queue as the streamer, so it also shows up in the queue below.
  const runTest = async () => {
    if (!parseTwitchClipLink(testLink)) {
      setTestMessage({ ok: false, text: tx('testInvalid') });
      return;
    }
    setBusy(true);
    try {
      const step = { id: 'clip-request-test', type: 'clip_request' as const, ...clipRequestEditorToStep(value) };
      const res = await useClipRequestStore
        .getState()
        .request(step, { username: t(lang, 'clipreq.queue.streamer'), userLogin: 'streamer', source: 'test', isBroadcaster: true }, testLink);
      setTestMessage({ ok: res.kind === 'queued', text: res.message || res.kind });
    } finally {
      setBusy(false);
    }
  };

  const captionSample = fillClipRequestMessage(value.caption, {
    username: 'Viewer',
    title: lang === 'ar' ? 'لقطة لا تُنسى' : 'Unbelievable play',
    channel: 'Streamer',
    creator: 'Clipper',
  });

  return (
    <div className="flex flex-col gap-3.5">
      <div className="rounded-md border border-fuchsia-500/25 bg-fuchsia-500/[0.07] p-3 text-[11.5px] leading-relaxed text-zinc-200">
        <p dir="auto">{tx('about')}</p>
        <p className="mt-1.5 font-mono text-[11px] text-fuchsia-200/90" dir="ltr">!clipreq https://clips.twitch.tv/AwkwardHelplessSalamanderSwiftRage</p>
      </div>

      {/* Where the link comes from */}
      <div className="flex flex-col gap-1.5">
        <label className={labelClass} htmlFor="clipreq-input">{tx('input')}</label>
        <Input
          id="clipreq-input"
          value={value.input}
          onChange={(e) => onChange({ input: e.target.value })}
          placeholder={DEFAULT_CLIP_REQUEST_INPUT}
          dir="ltr"
          className="h-9 font-mono text-[12.5px]"
        />
        <div className="flex flex-wrap items-center gap-1.5">
          {['{input}', '{target}'].map((tok) => (
            <button key={tok} type="button" onClick={() => onChange({ input: tok })} className={chipClass}>
              {tok}
            </button>
          ))}
        </div>
        <p className="text-[11px] text-muted" dir="auto">{tx('inputHint')}</p>
      </div>

      {/* Who */}
      <div className={boxClass}>
        <span className={sectionTitle}>{tx('who')}</span>
        <SegmentedControl<'everyone' | 'roles'>
          value={value.allowedRoles === null ? 'everyone' : 'roles'}
          onChange={(who) => onChange({ allowedRoles: who === 'everyone' ? null : value.allowedRoles ?? [...CLIP_REQUEST_ROLES] })}
          options={[
            { value: 'everyone', label: tx('who.everyone') },
            { value: 'roles', label: tx('who.roles') },
          ]}
        />
        {value.allowedRoles !== null && (
          <>
            <div className="flex flex-wrap gap-2" role="group" aria-label={tx('who')}>
              {CLIP_REQUEST_ROLES.map((role) => {
                const on = value.allowedRoles!.includes(role);
                return (
                  <label
                    key={role}
                    className={`flex h-8 cursor-pointer items-center gap-2 rounded-md border px-3 text-[12px] transition-colors focus-within:ring-2 focus-within:ring-accent ${
                      on ? 'border-accent bg-accent/15 text-zinc-100' : 'border-white/10 bg-white/[0.03] text-zinc-300 hover:border-white/20'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={(e) =>
                        onChange({ allowedRoles: CLIP_REQUEST_ROLES.filter((r) => (r === role ? e.target.checked : value.allowedRoles!.includes(r))) })
                      }
                      className="size-3.5 accent-[#6366f1]"
                    />
                    <span dir="auto">{tx(`role.${role}`)}</span>
                  </label>
                );
              })}
            </div>
            <p className="text-[11px] text-muted" dir="auto">{tx('whoHint')}</p>
          </>
        )}
      </div>

      {/* Limits */}
      <div className={boxClass}>
        <span className={sectionTitle}>{tx('rules')}</span>
        <div className="grid gap-x-5 gap-y-3 sm:grid-cols-2">
          <SliderBox label={tx('maxQueue')} shown={String(value.maxQueue)}>
            <Slider value={value.maxQueue} min={1} max={MAX_CLIP_REQUEST_MAX_QUEUE} step={1} onChange={(maxQueue) => onChange({ maxQueue })} ariaLabel={tx('maxQueue')} />
          </SliderBox>
          <SliderBox label={tx('maxPerUser')} shown={value.maxPerUser === 0 ? tx('noLimit') : String(value.maxPerUser)}>
            <Slider value={value.maxPerUser} min={0} max={MAX_CLIP_REQUEST_MAX_PER_USER} step={1} onChange={(maxPerUser) => onChange({ maxPerUser })} ariaLabel={tx('maxPerUser')} />
          </SliderBox>
          <SliderBox label={tx('maxSeconds')} shown={value.maxSeconds >= MAX_CLIP_REQUEST_SECONDS ? tx('anyLength') : `${value.maxSeconds}s`}>
            <Slider
              value={value.maxSeconds}
              min={MIN_CLIP_REQUEST_SECONDS}
              max={MAX_CLIP_REQUEST_SECONDS}
              step={5}
              onChange={(maxSeconds) => onChange({ maxSeconds })}
              ariaLabel={tx('maxSeconds')}
            />
          </SliderBox>
          <div className="hidden sm:block" />
          <SliderBox label={tx('userCooldown')} shown={formatWait(value.userCooldownSeconds, off)}>
            <Slider
              value={value.userCooldownSeconds}
              min={0}
              max={600}
              step={15}
              onChange={(userCooldownSeconds) => onChange({ userCooldownSeconds })}
              ariaLabel={tx('userCooldown')}
            />
          </SliderBox>
          <SliderBox label={tx('globalCooldown')} shown={formatWait(value.globalCooldownSeconds, off)}>
            <Slider
              value={value.globalCooldownSeconds}
              min={0}
              max={300}
              step={5}
              onChange={(globalCooldownSeconds) => onChange({ globalCooldownSeconds })}
              ariaLabel={tx('globalCooldown')}
            />
          </SliderBox>
        </div>
        <p className="text-[11px] text-muted" dir="auto">{tx('cooldownHint')}</p>

        <div className="mt-1 flex flex-col gap-3 border-t border-white/[0.06] pt-3">
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] text-muted">{tx('channels')}</span>
            <SegmentedControl<'any' | 'own'>
              value={value.channels}
              onChange={(channels) => onChange({ channels })}
              options={[
                { value: 'any', label: tx('channelsAny') },
                { value: 'own', label: tx('channelsOwn') },
              ]}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="text-[11px] text-muted" htmlFor="clipreq-blocked">{tx('blocked')}</label>
            <Input
              id="clipreq-blocked"
              value={value.blockedText}
              onChange={(e) => onChange({ blockedText: e.target.value })}
              placeholder={tx('blockedPlaceholder')}
              disabled={value.channels === 'own'}
              dir="ltr"
              className="h-9 font-mono text-[12.5px]"
            />
            <p className="text-[11px] text-muted" dir="auto">{tx('blockedHint')}</p>
          </div>
        </div>
      </div>

      {/* How it looks */}
      <div className={boxClass}>
        <span className={sectionTitle}>{tx('look')}</span>
        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1.5">
            <label className="text-[11px] text-muted" htmlFor="clipreq-position">{tx('position')}</label>
            <select id="clipreq-position" value={value.position} onChange={(e) => onChange({ position: e.target.value as OverlayPosition })} className={selectClass}>
              {POSITIONS.map((p) => (
                <option key={p} value={p}>{t(lang, `video.pos.${p}`)}</option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="text-[11px] text-muted" htmlFor="clipreq-animation">{tx('animation')}</label>
            <select id="clipreq-animation" value={value.animation} onChange={(e) => onChange({ animation: e.target.value as OverlayAnimation })} className={selectClass}>
              {ANIMATIONS.map((a) => (
                <option key={a} value={a}>{tx(`anim.${a}`)}</option>
              ))}
            </select>
          </div>
          <SliderBox label={tx('volume')} shown={`${Math.round(value.volume * 100)}%`}>
            <Slider value={Math.round(value.volume * 100)} min={0} max={100} step={5} onChange={(v) => onChange({ volume: v / 100 })} ariaLabel={tx('volume')} />
          </SliderBox>
          <SliderBox label={tx('size')} shown={value.position === 'fullscreen' ? '100%' : `${value.size}%`}>
            <Slider
              value={value.size}
              min={20}
              max={100}
              step={5}
              onChange={(size) => onChange({ size })}
              ariaLabel={tx('size')}
              disabled={value.position === 'fullscreen'}
            />
          </SliderBox>
        </div>

        <div className="mt-1 flex items-center justify-between gap-3 border-t border-white/[0.06] pt-3">
          <span className={labelClass}>{tx('caption')}</span>
          <Switch checked={value.showCaption} onChange={(showCaption) => onChange({ showCaption })} label={tx('caption')} />
        </div>
        {value.showCaption && (
          <>
            <Input
              value={value.caption}
              onChange={(e) => onChange({ caption: e.target.value })}
              aria-label={tx('captionText')}
              dir="auto"
              className="h-9 text-[12.5px]"
            />
            <div className="flex flex-wrap items-center gap-1.5">
              {['{title}', '{username}', '{channel}', '{creator}'].map((tok) => (
                <button key={tok} type="button" onClick={() => onChange({ caption: `${value.caption}${value.caption.endsWith(' ') || !value.caption ? '' : ' '}${tok}` })} className={chipClass}>
                  {tok}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-muted" dir="auto">{tx('captionTokens')}</p>
            <CaptionLookFields
              lang={lang}
              value={value}
              sample={captionSample || ' '}
              onChange={(patch) => onChange(patch as Partial<ClipRequestEditorValue>)}
            />
          </>
        )}
      </div>

      {/* Skip from chat */}
      <div className={boxClass}>
        <span className={sectionTitle}>{tx('skip')}</span>
        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1.5">
            <label className="text-[11px] text-muted" htmlFor="clipreq-skip-who">{tx('skipWho')}</label>
            <select id="clipreq-skip-who" value={value.skipWho} onChange={(e) => onChange({ skipWho: e.target.value as ClipSkipWho })} className={selectClass}>
              {SKIP_WHO.map((w) => (
                <option key={w} value={w}>{t(lang, `video.who.${w}`)}</option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="text-[11px] text-muted" htmlFor="clipreq-skip-command">{tx('skipCommand')}</label>
            <Input
              id="clipreq-skip-command"
              value={value.skipCommand}
              onChange={(e) => onChange({ skipCommand: e.target.value })}
              placeholder={DEFAULT_CLIP_REQUEST_SKIP_COMMAND}
              disabled={value.skipWho === 'off'}
              dir="ltr"
              className="h-9 font-mono text-[12.5px]"
            />
          </div>
        </div>
        <p className="text-[11px] text-muted" dir="auto">{tx('skipHint')}</p>
      </div>

      {/* Chat replies */}
      <div className={boxClass}>
        <span className={sectionTitle}>{tx('messages')}</span>
        {CLIP_REQUEST_MESSAGE_KINDS.map((kind) => (
          <div key={kind} className="flex flex-col gap-1">
            <label className="text-[11px] text-muted" htmlFor={`clipreq-msg-${kind}`}>{tx(`msg.${kind}`)}</label>
            <Input
              id={`clipreq-msg-${kind}`}
              value={value.messages[kind]}
              onChange={(e) => setMessage(kind, e.target.value)}
              placeholder={tx('msgEmpty')}
              dir="auto"
              className="h-9 text-[12.5px]"
            />
          </div>
        ))}
        <p className="text-[11px] text-muted" dir="auto">{tx('messagesHint')}</p>
      </div>

      {/* OBS browser source */}
      <div className="flex flex-col gap-2 rounded-md border border-fuchsia-500/30 bg-fuchsia-500/10 p-3">
        <div className="flex items-center gap-1.5 text-[12px] font-semibold text-fuchsia-100">
          <Radio size={14} className="text-fuchsia-300" aria-hidden />
          <span>{tx('source')}</span>
        </div>
        <p className="text-[11px] leading-relaxed text-fuchsia-100/85" dir="auto">{tx('sourceHint')}</p>
        <div className="flex items-center gap-2 pt-1">
          <input
            type="text"
            readOnly
            value={OVERLAY_URL}
            dir="ltr"
            aria-label={tx('source')}
            className="h-8 min-w-0 flex-1 rounded border border-fuchsia-500/30 bg-black/40 px-2.5 font-mono text-[11.5px] text-fuchsia-50 select-all focus:border-fuchsia-300 focus:outline-none"
            onClick={(e) => (e.target as HTMLInputElement).select()}
          />
          <Button
            type="button"
            size="sm"
            onClick={() => void copyUrl()}
            className="h-8 shrink-0 cursor-pointer gap-1.5 border-none bg-fuchsia-600 px-3 text-[11px] font-medium text-white hover:bg-fuchsia-500"
          >
            {copied ? <Check size={12} className="text-emerald-300" /> : <Copy size={12} />}
            <span>{copied ? t(lang, 'votes.copied') : t(lang, 'chat.copyUrl')}</span>
          </Button>
          <a
            href={OVERLAY_URL}
            target="_blank"
            rel="noreferrer"
            className="grid size-8 shrink-0 place-items-center rounded border border-fuchsia-500/30 bg-fuchsia-500/15 text-fuchsia-100 transition-colors hover:bg-fuchsia-500/25 hover:text-white"
            title={t(lang, 'chat.openBrowser')}
          >
            <ExternalLink size={13} />
          </a>
        </div>
      </div>

      {/* Test and the live queue */}
      <div className={boxClass}>
        <div className="flex items-center gap-1.5">
          <ListVideo size={14} className="text-fuchsia-300" aria-hidden />
          <span className={sectionTitle}>{t(lang, 'clipreq.queue.title')}</span>
        </div>
        <div className="flex items-end gap-2">
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <label className="text-[11px] text-muted" htmlFor="clipreq-test-link">{tx('testLink')}</label>
            <Input
              id="clipreq-test-link"
              value={testLink}
              onChange={(e) => setTestLink(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void runTest();
              }}
              placeholder="https://clips.twitch.tv/..."
              dir="ltr"
              className="h-9 font-mono text-[12.5px]"
            />
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy || !testLink.trim()}
            onClick={() => void runTest()}
            className="h-9 gap-1.5 border-fuchsia-500/30 bg-fuchsia-500/10 text-fuchsia-200 hover:bg-fuchsia-500/20 hover:text-fuchsia-100"
          >
            <Clapperboard size={13} />
            <span>{tx('test')}</span>
          </Button>
        </div>
        {testMessage && (
          <p className={`text-[11.5px] ${testMessage.ok ? 'text-emerald-300' : 'text-amber-300'}`} dir="auto">{testMessage.text}</p>
        )}
        <div className="mt-1 border-t border-white/[0.06] pt-3">
          <ClipRequestQueuePanel lang={lang} />
        </div>
      </div>
    </div>
  );
}
