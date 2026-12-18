import { useState } from 'react';
import { Check, Clapperboard, Copy, ExternalLink, Radio, Square } from 'lucide-react';
import type { ClipPeriod, ClipSelection, OverlayAnimation, OverlayPosition, SequenceStep } from '../../rpc/contracts';
import { Channels } from '../../rpc/contracts';
import { rpc } from '../../rpc';
import { useConnectionStore } from '../../store/connectionStore';
import {
  DEFAULT_CLIP_ANNOUNCE_MESSAGE,
  DEFAULT_CLIP_FAIL_MESSAGE,
  DEFAULT_CLIP_LENGTH_SECONDS,
  DEFAULT_CLIP_TITLE,
  replaceSequenceTokens,
} from '../../lib/sequenceRunner';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { SegmentedControl } from '../ui/SegmentedControl';
import { Slider } from '../ui/Slider';
import { Switch } from '../ui/Switch';
import { DEFAULT_CLIP_SKIP_COMMAND, DEFAULT_CLIP_SKIP_WHO, type ClipSkipWho } from '../../lib/clipSkip';
import {
  DEFAULT_CLIP_CAPTION_COLOR,
  clipCaptionBackgroundCss,
  clipCaptionTextShadow,
  isOverlayPlacement,
  resolveClipCaptionLook,
  type ClipCaptionBackground,
  type ClipCaptionPlacement,
} from '../../lib/clipCaption';

const SKIP_WHO: ClipSkipWho[] = ['requester_mods', 'mods', 'everyone', 'off'];

/** Everything the "Show a clip" sub-action lets the streamer tweak. */
export interface ClipSettings {
  channel: string;
  selection: ClipSelection;
  period: ClipPeriod;
  maxSeconds: number;
  useClipLength: boolean;
  volume: number;
  position: OverlayPosition;
  animation: OverlayAnimation;
  size: number;
  showCaption: boolean;
  caption: string;
  captionPlacement: ClipCaptionPlacement;
  captionBackground: ClipCaptionBackground;
  captionColor: string;
  captionOpacity: number;
  waitForEnd: boolean;
  skipCommand: string;
  skipWho: ClipSkipWho;
}

export const CLIP_DEFAULT_CAPTION = 'Go follow {channel}!';

export function clipSettingsFromStep(step: SequenceStep): ClipSettings {
  return {
    channel: step.clipChannel ?? '{target}',
    selection: step.clipSelection ?? 'top',
    period: step.clipPeriod ?? 'month',
    maxSeconds: step.clipMaxSeconds ?? 30,
    useClipLength: step.clipUseClipLength ?? false,
    volume: step.clipVolume ?? 0.7,
    position: step.clipPosition ?? 'center',
    animation: step.clipAnimation ?? 'zoom',
    size: step.clipSize ?? 50,
    showCaption: step.clipShowCaption ?? true,
    caption: step.clipCaption ?? CLIP_DEFAULT_CAPTION,
    captionPlacement: step.clipCaptionPlacement ?? 'below',
    captionBackground: step.clipCaptionBackground ?? 'accent',
    captionColor: step.clipCaptionColor ?? DEFAULT_CLIP_CAPTION_COLOR,
    captionOpacity: step.clipCaptionOpacity ?? 85,
    waitForEnd: step.clipWaitForEnd ?? false,
    skipCommand: step.clipSkipCommand ?? DEFAULT_CLIP_SKIP_COMMAND,
    skipWho: step.clipSkipWho ?? DEFAULT_CLIP_SKIP_WHO,
  };
}

export function clipSettingsToStep(clip: ClipSettings): Partial<SequenceStep> {
  return {
    clipChannel: clip.channel.trim(),
    clipSelection: clip.selection,
    clipPeriod: clip.period,
    clipMaxSeconds: clip.maxSeconds,
    clipUseClipLength: clip.useClipLength,
    clipVolume: clip.volume,
    clipPosition: clip.position,
    clipAnimation: clip.animation,
    clipSize: clip.size,
    clipShowCaption: clip.showCaption,
    clipCaption: clip.caption.trim(),
    clipCaptionPlacement: clip.captionPlacement,
    clipCaptionBackground: clip.captionBackground,
    clipCaptionColor: clip.captionColor,
    clipCaptionOpacity: clip.captionOpacity,
    clipWaitForEnd: clip.waitForEnd,
    clipSkipCommand: clip.skipCommand.trim() || DEFAULT_CLIP_SKIP_COMMAND,
    clipSkipWho: clip.skipWho,
  };
}

const OVERLAY_URL = 'http://127.0.0.1:49178/clip-overlay.html';

const TEXT = {
  en: {
    channel: 'Take the clip from',
    channelHint: '{target} is the raider, or whoever is named after the command (!so name).',
    tokens: 'Tokens',
    selection: 'Which clip',
    top: 'Most viewed',
    random: 'Random',
    recent: 'Newest',
    period: 'From the last',
    week: 'Week',
    month: 'Month',
    year: 'Year',
    all: 'All time',
    maxSeconds: 'Longest it may play',
    useClipLength: 'Show the whole clip (its own length)',
    volume: 'Volume',
    position: 'Position',
    animation: 'Animation',
    size: 'Size on screen',
    caption: 'Show the name line with the clip',
    captionWhere: 'Where the name shows',
    'cap-below': 'Below the clip',
    'cap-above': 'Above the clip',
    'cap-overlay-bottom': 'On the clip, bottom',
    'cap-overlay-top': 'On the clip, top',
    captionBehind: 'Behind the text',
    'bg-accent': 'Purple',
    'bg-dark': 'Dark',
    'bg-color': 'My color',
    'bg-none': 'Transparent',
    captionColor: 'Color',
    captionOpacity: 'Solid',
    preview: 'Preview',
    fullscreenNote: 'Fullscreen clips have no room outside, so the name goes on the clip.',
    captionText: 'Caption',
    captionTokens: 'The caption can use {channel}, {clip_title} and {clip_creator}.',
    waitForEnd: 'Wait for the clip to finish before the next sub-action',
    skip: 'Skip from chat',
    skipHint: 'Typing this in chat stops the clip that is playing. It never starts a shoutout.',
    skipWho: 'Who can skip',
    skipCommand: 'Skip command',
    requester_mods: 'The viewer who started it, and mods',
    mods: 'Mods only',
    everyone: 'Everyone',
    off: 'Nobody (off)',
    source: 'OBS browser source for clips',
    sourceHint: 'Add this URL as its own Browser Source in OBS (1920 x 1080) and turn on "Control audio via OBS" to hear the clip. It is separate from the pictures and GIFs source. Until you add it, clips use the pictures and GIFs source.',
    copy: 'Copy',
    copied: 'Copied',
    open: 'Open in browser',
    testChannel: 'Test with channel',
    test: 'Play a test clip',
    stop: 'Stop',
    playing: 'Playing',
    center: 'Center',
    'top-center': 'Top center',
    'bottom-center': 'Bottom center',
    'top-left': 'Top left',
    'top-right': 'Top right',
    'bottom-left': 'Bottom left',
    'bottom-right': 'Bottom right',
    fullscreen: 'Fullscreen',
    zoom: 'Zoom in',
    bounce: 'Bounce',
    fade: 'Fade in',
    'slide-up': 'Slide up',
    'slide-down': 'Slide down',
    none: 'None',
    noClips: 'That channel has no clips in this time window. Try a longer period.',
    noChannel: 'Type a channel to test with.',
    notConnected: 'Connect to Twitch first (Settings > Twitch).',
  },
  ar: {
    channel: 'خذ المقطع من قناة',
    channelHint: '{target} هو الرايدر، أو الاسم المكتوب بعد الأمر (!so اسم).',
    tokens: 'متغيرات',
    selection: 'أي مقطع',
    top: 'الأكثر مشاهدة',
    random: 'عشوائي',
    recent: 'الأحدث',
    period: 'خلال آخر',
    week: 'أسبوع',
    month: 'شهر',
    year: 'سنة',
    all: 'كل الوقت',
    maxSeconds: 'أطول مدة للعرض',
    useClipLength: 'اعرض المقطع كاملاً (حسب طوله)',
    volume: 'مستوى الصوت',
    position: 'المكان',
    animation: 'حركة الظهور',
    size: 'الحجم على الشاشة',
    caption: 'إظهار سطر الاسم مع المقطع',
    captionWhere: 'مكان الاسم',
    'cap-below': 'تحت المقطع',
    'cap-above': 'فوق المقطع',
    'cap-overlay-bottom': 'على المقطع، أسفل',
    'cap-overlay-top': 'على المقطع، أعلى',
    captionBehind: 'خلف النص',
    'bg-accent': 'بنفسجي',
    'bg-dark': 'داكن',
    'bg-color': 'لون أختاره',
    'bg-none': 'شفاف',
    captionColor: 'اللون',
    captionOpacity: 'الكثافة',
    preview: 'معاينة',
    fullscreenNote: 'في ملء الشاشة لا توجد مساحة خارج المقطع، فيظهر الاسم على المقطع.',
    captionText: 'العنوان',
    captionTokens: 'يمكن استخدام {channel} و {clip_title} و {clip_creator} في العنوان.',
    waitForEnd: 'انتظر حتى ينتهي المقطع قبل الإجراء التالي',
    skip: 'التخطي من الشات',
    skipHint: 'كتابة هذا الأمر في الشات توقف المقطع المعروض. لا يبدأ شوت أوت أبداً.',
    skipWho: 'من يستطيع التخطي',
    skipCommand: 'أمر التخطي',
    requester_mods: 'المشاهد الذي طلبه، والمشرفون',
    mods: 'المشرفون فقط',
    everyone: 'الجميع',
    off: 'لا أحد (متوقف)',
    source: 'مصدر المتصفح في OBS للمقاطع',
    sourceHint: 'أضف هذا الرابط كـ Browser Source مستقل في OBS بدقة 1920 × 1080، وفعّل "Control audio via OBS" لسماع المقطع. وهو منفصل عن مصدر الصور والـ GIF. وإلى أن تضيفه تستخدم المقاطع مصدر الصور والـ GIF.',
    copy: 'نسخ',
    copied: 'تم النسخ',
    open: 'فتح في المتصفح',
    testChannel: 'جرّب مع قناة',
    test: 'تشغيل مقطع تجريبي',
    stop: 'إيقاف',
    playing: 'يعمل الآن',
    center: 'المنتصف',
    'top-center': 'أعلى الوسط',
    'bottom-center': 'أسفل الوسط',
    'top-left': 'أعلى اليسار',
    'top-right': 'أعلى اليمين',
    'bottom-left': 'أسفل اليسار',
    'bottom-right': 'أسفل اليمين',
    fullscreen: 'ملء الشاشة',
    zoom: 'تكبير',
    bounce: 'قفز',
    fade: 'تلاشي',
    'slide-up': 'انزلاق من الأسفل',
    'slide-down': 'انزلاق من الأعلى',
    none: 'بدون تأثير',
    noClips: 'هذه القناة ليس لديها مقاطع في هذه الفترة. جرّب فترة أطول.',
    noChannel: 'اكتب اسم قناة للتجربة.',
    notConnected: 'اربط حسابك مع تويتش أولاً (الإعدادات > تويتش).',
  },
} as const;

const POSITIONS: OverlayPosition[] = ['center', 'top-center', 'bottom-center', 'top-left', 'top-right', 'bottom-left', 'bottom-right', 'fullscreen'];
const ANIMATIONS: OverlayAnimation[] = ['zoom', 'bounce', 'fade', 'slide-up', 'slide-down', 'none'];

const selectClass =
  'h-9 rounded-md border border-white/15 bg-[#11131a] px-3 font-sans text-[12.5px] text-foreground focus:border-accent focus:outline-none';
const chipClass =
  'rounded border border-white/10 bg-white/5 px-2 py-0.5 font-mono text-[11px] text-accent-text hover:border-accent hover:bg-accent/10 transition-colors';
const labelClass = 'font-sans text-[12px] font-medium text-zinc-300';
const boxClass = 'flex flex-col gap-2 rounded-md border border-white/[0.08] bg-[#11131a] p-3';

interface ClipStepEditorProps {
  lang: 'en' | 'ar';
  value: ClipSettings;
  onChange: (patch: Partial<ClipSettings>) => void;
}

export function ClipStepEditor({ lang, value, onChange }: ClipStepEditorProps) {
  const tx = TEXT[lang];
  const twitchChannel = useConnectionStore((s) => s.twitchChannel);
  const [testChannel, setTestChannel] = useState((twitchChannel ?? '').replace(/^#+/, ''));
  const [testing, setTesting] = useState(false);
  const [testMessage, setTestMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const addToken = (field: 'channel' | 'caption', token: string) =>
    onChange({ [field]: `${value[field]}${value[field] && !value[field].endsWith(' ') ? ' ' : ''}${token}` });

  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(OVERLAY_URL);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { }
  };

  const runTest = async () => {
    const channel = testChannel.trim().replace(/^[@#]+/, '');
    if (!channel) {
      setTestMessage({ ok: false, text: tx.noChannel });
      return;
    }
    setTesting(true);
    setTestMessage(null);
    try {
      const res = await rpc.invoke(Channels.ChatOverlayShowClip, {
        channel,
        selection: value.selection,
        period: value.period,
        maxSeconds: value.maxSeconds,
        useClipLength: value.useClipLength,
        volume: value.volume,
        position: value.position,
        animation: value.animation,
        size: value.size,
        showCaption: value.showCaption,
        caption: value.caption.trim(),
        captionPlacement: value.captionPlacement,
        captionBackground: value.captionBackground,
        captionColor: value.captionColor,
        captionOpacity: value.captionOpacity,
      });
      if (res?.ok) {
        setTestMessage({ ok: true, text: `${tx.playing}: ${res.title ?? ''} (${Math.round(res.durationSeconds)}s)` });
      } else if (res?.error === 'NO_CLIPS') {
        setTestMessage({ ok: false, text: tx.noClips });
      } else if (res?.error?.startsWith('TWITCH IS NOT CONNECTED')) {
        setTestMessage({ ok: false, text: tx.notConnected });
      } else {
        setTestMessage({ ok: false, text: res?.error ?? 'Failed' });
      }
    } catch (err) {
      setTestMessage({ ok: false, text: err instanceof Error ? err.message : 'Failed' });
    } finally {
      setTesting(false);
    }
  };

  const stopTest = async () => {
    try {
      await rpc.invoke(Channels.ChatOverlayHideImage, undefined);
    } catch { }
    setTestMessage(null);
  };

  return (
    <div className="flex flex-col gap-3.5">
      {/* Where the clip comes from */}
      <div className="flex flex-col gap-1.5">
        <label className={labelClass}>{tx.channel}</label>
        <Input
          value={value.channel}
          onChange={(e) => onChange({ channel: e.target.value })}
          placeholder="{target}"
          className="h-9 font-mono text-[12.5px]"
        />
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-mono text-[10.5px] text-muted">{tx.tokens}:</span>
          {['{target}', '{raider}', '{input}', '{username}'].map((tok) => (
            <button key={tok} type="button" onClick={() => addToken('channel', tok)} className={chipClass}>
              {tok}
            </button>
          ))}
        </div>
        <p className="text-[11px] text-muted">{tx.channelHint}</p>
      </div>

      {/* Which clip */}
      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-1.5">
          <label className={labelClass}>{tx.selection}</label>
          <SegmentedControl<ClipSelection>
            value={value.selection}
            onChange={(selection) => onChange({ selection })}
            options={[
              { value: 'top', label: tx.top },
              { value: 'random', label: tx.random },
              { value: 'recent', label: tx.recent },
            ]}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label className={labelClass}>{tx.period}</label>
          <SegmentedControl<ClipPeriod>
            value={value.period}
            onChange={(period) => onChange({ period })}
            options={[
              { value: 'week', label: tx.week },
              { value: 'month', label: tx.month },
              { value: 'year', label: tx.year },
              { value: 'all', label: tx.all },
            ]}
          />
        </div>
      </div>

      {/* How it looks */}
      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-1.5">
          <label className={labelClass}>{tx.position}</label>
          <select
            value={value.position}
            onChange={(e) => onChange({ position: e.target.value as OverlayPosition })}
            className={selectClass}
          >
            {POSITIONS.map((p) => (
              <option key={p} value={p}>{tx[p]}</option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <label className={labelClass}>{tx.animation}</label>
          <select
            value={value.animation}
            onChange={(e) => onChange({ animation: e.target.value as OverlayAnimation })}
            className={selectClass}
          >
            {ANIMATIONS.map((a) => (
              <option key={a} value={a}>{tx[a]}</option>
            ))}
          </select>
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 rounded-md border border-white/[0.08] bg-[#11131a] p-3">
        <span className={labelClass}>{tx.useClipLength}</span>
        <Switch checked={value.useClipLength} onChange={(useClipLength) => onChange({ useClipLength })} label={tx.useClipLength} />
      </div>

      <div className="grid grid-cols-3 gap-3">
        <div className={boxClass}>
          <div className="flex items-center justify-between">
            <span className={labelClass}>{tx.maxSeconds}</span>
            <span className="font-mono text-[11px] text-zinc-400">{value.useClipLength ? '—' : `${value.maxSeconds}s`}</span>
          </div>
          <Slider
            value={value.maxSeconds}
            min={5}
            max={120}
            step={5}
            onChange={(maxSeconds) => onChange({ maxSeconds })}
            ariaLabel={tx.maxSeconds}
            disabled={value.useClipLength}
          />
        </div>
        <div className={boxClass}>
          <div className="flex items-center justify-between">
            <span className={labelClass}>{tx.volume}</span>
            <span className="font-mono text-[11px] text-zinc-400">{Math.round(value.volume * 100)}%</span>
          </div>
          <Slider
            value={Math.round(value.volume * 100)}
            min={0}
            max={100}
            step={5}
            onChange={(v) => onChange({ volume: v / 100 })}
            ariaLabel={tx.volume}
          />
        </div>
        <div className={boxClass}>
          <div className="flex items-center justify-between">
            <span className={labelClass}>{tx.size}</span>
            <span className="font-mono text-[11px] text-zinc-400">{value.size}%</span>
          </div>
          <Slider
            value={value.size}
            min={20}
            max={100}
            step={5}
            onChange={(size) => onChange({ size })}
            ariaLabel={tx.size}
            disabled={value.position === 'fullscreen'}
          />
        </div>
      </div>

      {/* Caption */}
      <div className={boxClass}>
        <div className="flex items-center justify-between gap-3">
          <span className={labelClass}>{tx.caption}</span>
          <Switch checked={value.showCaption} onChange={(showCaption) => onChange({ showCaption })} label={tx.caption} />
        </div>
        {value.showCaption && (
          <>
            <Input
              value={value.caption}
              onChange={(e) => onChange({ caption: e.target.value })}
              placeholder={CLIP_DEFAULT_CAPTION}
              aria-label={tx.captionText}
              className="h-9 text-[12.5px]"
            />
            <div className="flex flex-wrap items-center gap-1.5">
              {['{channel}', '{clip_title}', '{clip_creator}'].map((tok) => (
                <button key={tok} type="button" onClick={() => addToken('caption', tok)} className={chipClass}>
                  {tok}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-muted">{tx.captionTokens}</p>
            <CaptionLookFields lang={lang} value={value} onChange={onChange} />
          </>
        )}
      </div>

      <div className="flex items-center justify-between gap-3 rounded-md border border-white/[0.08] bg-[#11131a] p-3">
        <span className={labelClass}>{tx.waitForEnd}</span>
        <Switch checked={value.waitForEnd} onChange={(waitForEnd) => onChange({ waitForEnd })} label={tx.waitForEnd} />
      </div>

      <div className={boxClass}>
        <span className={labelClass}>{tx.skip}</span>
        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1.5">
            <label className="text-[11px] text-muted">{tx.skipWho}</label>
            <select
              value={value.skipWho}
              onChange={(e) => onChange({ skipWho: e.target.value as ClipSkipWho })}
              className={selectClass}
              aria-label={tx.skipWho}
            >
              {SKIP_WHO.map((w) => (
                <option key={w} value={w}>{tx[w]}</option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="text-[11px] text-muted">{tx.skipCommand}</label>
            <Input
              value={value.skipCommand}
              onChange={(e) => onChange({ skipCommand: e.target.value })}
              placeholder={DEFAULT_CLIP_SKIP_COMMAND}
              aria-label={tx.skipCommand}
              disabled={value.skipWho === 'off'}
              dir="auto"
              className="h-9 font-mono text-[12.5px]"
            />
          </div>
        </div>
        <p className="text-[11px] text-muted">{tx.skipHint}</p>
      </div>

      {/* OBS browser source */}
      <div className="flex flex-col gap-2 rounded-md border border-purple-500/30 bg-purple-500/10 p-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-[12px] font-semibold text-purple-200">
            <Radio size={14} className="text-purple-400" />
            <span>{tx.source}</span>
          </div>
          <span className="text-[10px] font-mono text-purple-300 bg-purple-500/20 px-2 py-0.5 rounded border border-purple-500/30">
            1920 × 1080 px
          </span>
        </div>
        <p className="text-[11px] text-purple-200/90 leading-relaxed">{tx.sourceHint}</p>
        <div className="flex items-center gap-2 pt-1">
          <input
            type="text"
            readOnly
            value={OVERLAY_URL}
            className="h-8 flex-1 rounded border border-purple-500/30 bg-black/40 px-2.5 font-mono text-[11.5px] text-purple-100 select-all focus:border-purple-400 focus:outline-none"
            onClick={(e) => (e.target as HTMLInputElement).select()}
          />
          <Button
            type="button"
            size="sm"
            onClick={() => void copyUrl()}
            className="h-8 gap-1.5 px-3 bg-purple-600 hover:bg-purple-500 text-white font-medium text-[11px] shrink-0 border-none cursor-pointer"
          >
            {copied ? <Check size={12} className="text-emerald-300" /> : <Copy size={12} />}
            <span>{copied ? tx.copied : tx.copy}</span>
          </Button>
          <a
            href={OVERLAY_URL}
            target="_blank"
            rel="noreferrer"
            className="grid size-8 place-items-center rounded border border-purple-500/30 bg-purple-500/15 text-purple-200 hover:bg-purple-500/25 hover:text-white transition-colors shrink-0"
            title={tx.open}
          >
            <ExternalLink size={13} />
          </a>
        </div>
      </div>

      {/* Test */}
      <div className="flex flex-col gap-2">
        <div className="flex items-end gap-2">
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <label className={labelClass}>{tx.testChannel}</label>
            <Input
              value={testChannel}
              onChange={(e) => setTestChannel(e.target.value)}
              placeholder="channelname"
              className="h-9 font-mono text-[12.5px]"
            />
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void runTest()}
            disabled={testing}
            className="h-9 gap-1.5 text-pink-400 hover:text-pink-300 border-pink-500/30 bg-pink-500/10 hover:bg-pink-500/20"
          >
            <Clapperboard size={13} className={testing ? 'animate-pulse' : ''} />
            <span>{tx.test}</span>
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => void stopTest()} className="h-9 gap-1.5">
            <Square size={12} />
            <span>{tx.stop}</span>
          </Button>
        </div>
        {testMessage && (
          <p className={`text-[11.5px] ${testMessage.ok ? 'text-emerald-300' : 'text-amber-300'}`}>{testMessage.text}</p>
        )}
      </div>
    </div>
  );
}

const CREATE_TEXT = {
  en: {
    about: 'Clips the last moments of your live stream when a viewer uses the command. Twitch always credits a clip to your own account, so Streamer Hub credits the viewer: it counts their clips for the Top clippers leaderboard on Home, and puts their name in the clip title below.',
    tokens: 'Use {clip_url} (the clip link), {clip_count} (how many clips this viewer has made) and {username} in a chat step after this one.',
    title: 'Clip title',
    titleHint: 'Shown on Twitch. Use {username} for the viewer and {streamer} for you. Empty = Twitch picks a title. Up to 100 characters.',
    length: 'Clip length',
    lengthHint: 'How many seconds the clip covers, counted back from the moment of the command.',
    delay: 'Include the stream delay',
    delayHint: 'Turn on if your stream has a delay, so the clip matches what viewers saw.',
    announce: 'Post the clip in chat',
    announceHint: 'Sent as soon as the clip exists. Use {clip_url} for the link, {clip_count} for how many clips this viewer has made, {username} for the viewer. Turn this off if a chat step of your own already posts the link.',
    failMessage: 'Chat message when the clip could not be made',
    failHint: 'The sequence stops after this message. Common reasons: you are not live, or Twitch has not been allowed to clip yet.',
    test: 'Create a test clip now',
    testNote: 'This makes a real clip on your channel. It is not counted for any viewer.',
    working: 'Creating (takes up to 10 seconds)...',
    made: 'Clip created',
    MISSING_SCOPE: 'Twitch has not allowed clipping yet. Open Settings > Twitch and connect again once, then try again.',
    CHANNEL_OFFLINE: 'You need to be live to make a clip.',
    timeout: 'Twitch took too long to answer. The clip may still have been created: check your clips on Twitch.',
    failed: 'The clip could not be made',
  },
  ar: {
    about: 'يصنع مقطعاً من آخر لحظات بثك المباشر عندما يستخدم مشاهد الأمر. تويتش يحسب كل مقطع على حسابك أنت، لذلك Streamer Hub ينسب المقطع للمشاهد: يحسب مقاطعه للوحة أكثر صنّاع المقاطع في الرئيسية، ويضع اسمه في عنوان المقطع أدناه.',
    tokens: 'استخدم {clip_url} (رابط المقطع) و {clip_count} (عدد مقاطع هذا المشاهد) و {username} في رسالة شات بعد هذه الخطوة.',
    title: 'عنوان المقطع',
    titleHint: 'يظهر في تويتش. استخدم {username} للمشاهد و {streamer} لك. فارغ = تويتش يختار عنواناً. حتى 100 حرف.',
    length: 'طول المقطع',
    lengthHint: 'عدد الثواني التي يغطيها المقطع، محسوبة للخلف من لحظة الأمر.',
    delay: 'تضمين تأخير البث',
    delayHint: 'فعّله إذا كان بثك به تأخير، ليطابق المقطع ما رآه المشاهدون.',
    announce: 'انشر المقطع في الشات',
    announceHint: 'تُرسل فور إنشاء المقطع. استخدم {clip_url} للرابط و {clip_count} لعدد مقاطع هذا المشاهد و {username} للمشاهد. أوقفها إذا كانت لديك خطوة شات تنشر الرابط أصلاً.',
    failMessage: 'رسالة الشات عندما يتعذّر إنشاء المقطع',
    failHint: 'تتوقف السلسلة بعد هذه الرسالة. الأسباب الشائعة: أنت لست في بث مباشر، أو لم يُسمح لتويتش بإنشاء المقاطع بعد.',
    test: 'أنشئ مقطعاً تجريبياً الآن',
    testNote: 'هذا يصنع مقطعاً حقيقياً على قناتك، ولا يُحسب لأي مشاهد.',
    working: 'جارٍ الإنشاء (حتى 10 ثوانٍ)...',
    made: 'تم إنشاء المقطع',
    MISSING_SCOPE: 'لم يُسمح لتويتش بإنشاء المقاطع بعد. افتح الإعدادات > تويتش واربط حسابك مرة أخرى ثم جرّب من جديد.',
    CHANNEL_OFFLINE: 'يجب أن تكون في بث مباشر لإنشاء مقطع.',
    timeout: 'تأخر تويتش في الرد. ربما تم إنشاء المقطع فعلاً: تحقق من مقاطعك في تويتش.',
    failed: 'تعذّر إنشاء المقطع',
  },
} as const;

/** What the Create Clip step lets the streamer set. */
export interface ClipCreateSettings {
  title: string;
  lengthSeconds: number;
  hasDelay: boolean;
  /** Post the clip in chat when it is made. */
  announceEnabled: boolean;
  announceMessage: string;
  failMessage: string;
}

export function clipCreateSettingsFromStep(step: SequenceStep): ClipCreateSettings {
  return {
    title: step.clipTitle ?? DEFAULT_CLIP_TITLE,
    lengthSeconds: step.clipLengthSeconds ?? DEFAULT_CLIP_LENGTH_SECONDS,
    hasDelay: step.clipHasDelay ?? false,
    // missing = a step from before this option: it announces by default; empty = the streamer turned it off
    announceEnabled: step.clipAnnounceMessage !== '',
    announceMessage: step.clipAnnounceMessage || DEFAULT_CLIP_ANNOUNCE_MESSAGE,
    failMessage: step.clipCreateFailMessage ?? DEFAULT_CLIP_FAIL_MESSAGE,
  };
}

export function clipCreateSettingsToStep(value: ClipCreateSettings): Partial<SequenceStep> {
  return {
    clipTitle: value.title.trim(),
    clipLengthSeconds: value.lengthSeconds,
    clipHasDelay: value.hasDelay,
    clipAnnounceMessage: value.announceEnabled ? value.announceMessage.trim() || DEFAULT_CLIP_ANNOUNCE_MESSAGE : '',
    clipCreateFailMessage: value.failMessage.trim(),
  };
}

interface ClipCreateEditorProps {
  lang: 'en' | 'ar';
  value: ClipCreateSettings;
  onChange: (patch: Partial<ClipCreateSettings>) => void;
}

export function ClipCreateEditor({ lang, value, onChange }: ClipCreateEditorProps) {
  const tx = CREATE_TEXT[lang];
  const twitchChannel = useConnectionStore((s) => s.twitchChannel);
  const [working, setWorking] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string; url?: string } | null>(null);

  const addToken = (token: string) =>
    onChange({ title: `${value.title}${value.title && !value.title.endsWith(' ') ? ' ' : ''}${token}` });

  const runTest = async () => {
    setWorking(true);
    setResult(null);
    try {
      const streamer = (twitchChannel ?? '').replace(/^#+/, '') || 'streamer';
      const title = replaceSequenceTokens(value.title, { username: 'Test', source: 'test', broadcasterName: streamer }).trim();
      // Twitch needs a few seconds to process the clip, so wait longer than the usual 8 seconds.
      const res = await rpc.invoke(
        Channels.TwitchCreateClip,
        { title, durationSeconds: value.lengthSeconds, hasDelay: value.hasDelay },
        30_000,
      );
      if (res?.ok) {
        setResult({ ok: true, text: tx.made, url: res.url ?? undefined });
      } else if (res?.error === 'MISSING_SCOPE' || res?.error === 'CHANNEL_OFFLINE') {
        setResult({ ok: false, text: tx[res.error] });
      } else {
        setResult({ ok: false, text: `${tx.failed}: ${res?.error ?? '?'}` });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setResult({ ok: false, text: /TIMEOUT/i.test(message) ? tx.timeout : `${tx.failed}: ${message}` });
    } finally {
      setWorking(false);
    }
  };

  return (
    <div className="flex flex-col gap-3.5">
      <div className="rounded-md border border-violet-500/30 bg-violet-500/10 p-3 text-[11.5px] leading-relaxed text-violet-100/90">
        <p>{tx.about}</p>
        <p className="mt-1.5 text-violet-200/80">{tx.tokens}</p>
      </div>

      <div className="flex flex-col gap-1.5">
        <label className={labelClass}>{tx.title}</label>
        <Input value={value.title} onChange={(e) => onChange({ title: e.target.value })} maxLength={100} className="h-9 text-[12.5px]" />
        <div className="flex flex-wrap items-center gap-1.5">
          {['{username}', '{streamer}'].map((tok) => (
            <button key={tok} type="button" onClick={() => addToken(tok)} className={chipClass}>
              {tok}
            </button>
          ))}
        </div>
        <p className="text-[11px] text-muted">{tx.titleHint}</p>
      </div>

      <div className={boxClass}>
        <div className="flex items-center justify-between">
          <span className={labelClass}>{tx.length}</span>
          <span className="font-mono text-[11px] text-zinc-400">{value.lengthSeconds}s</span>
        </div>
        <Slider value={value.lengthSeconds} min={5} max={60} step={5} onChange={(lengthSeconds) => onChange({ lengthSeconds })} ariaLabel={tx.length} />
        <p className="text-[11px] text-muted">{tx.lengthHint}</p>
      </div>

      <div className="flex items-center justify-between gap-3 rounded-md border border-white/[0.08] bg-[#11131a] p-3">
        <div className="min-w-0">
          <div className={labelClass}>{tx.delay}</div>
          <p className="text-[11px] text-muted">{tx.delayHint}</p>
        </div>
        <Switch checked={value.hasDelay} onChange={(hasDelay) => onChange({ hasDelay })} label={tx.delay} />
      </div>

      <div className={boxClass}>
        <div className="flex items-center justify-between gap-3">
          <span className={labelClass}>{tx.announce}</span>
          <Switch checked={value.announceEnabled} onChange={(announceEnabled) => onChange({ announceEnabled })} label={tx.announce} />
        </div>
        {value.announceEnabled && (
          <>
            <Input
              value={value.announceMessage}
              onChange={(e) => onChange({ announceMessage: e.target.value })}
              placeholder={DEFAULT_CLIP_ANNOUNCE_MESSAGE}
              aria-label={tx.announce}
              className="h-9 text-[12.5px]"
            />
            <div className="flex flex-wrap items-center gap-1.5">
              {['{username}', '{clip_url}', '{clip_count}'].map((tok) => (
                <button
                  key={tok}
                  type="button"
                  onClick={() => onChange({ announceMessage: `${value.announceMessage}${value.announceMessage && !value.announceMessage.endsWith(' ') ? ' ' : ''}${tok}` })}
                  className={chipClass}
                >
                  {tok}
                </button>
              ))}
            </div>
          </>
        )}
        <p className="text-[11px] text-muted">{tx.announceHint}</p>
      </div>

      <div className="flex flex-col gap-1.5">
        <label className={labelClass}>{tx.failMessage}</label>
        <Input value={value.failMessage} onChange={(e) => onChange({ failMessage: e.target.value })} className="h-9 text-[12.5px]" />
        <p className="text-[11px] text-muted">{tx.failHint}</p>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-3">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void runTest()}
            disabled={working}
            className="h-9 gap-1.5 text-violet-300 hover:text-violet-200 border-violet-500/30 bg-violet-500/10 hover:bg-violet-500/20"
          >
            <Clapperboard size={13} className={working ? 'animate-pulse' : ''} />
            <span>{working ? tx.working : tx.test}</span>
          </Button>
          <span className="text-[11px] text-muted">{tx.testNote}</span>
        </div>
        {result && (
          <p className={`text-[11.5px] ${result.ok ? 'text-emerald-300' : 'text-amber-300'}`}>
            {result.text}
            {result.url && (
              <>
                {' '}
                <a href={result.url} target="_blank" rel="noreferrer" className="underline" dir="ltr">
                  {result.url}
                </a>
              </>
            )}
          </p>
        )}
      </div>
    </div>
  );
}

const CAPTION_PLACEMENTS: ClipCaptionPlacement[] = ['below', 'above', 'overlay-bottom', 'overlay-top'];
const CAPTION_BACKGROUNDS: ClipCaptionBackground[] = ['accent', 'dark', 'color', 'none'];

/** Where the name line sits around the clip and what is behind it, with a small live preview. */
export function CaptionLookFields({
  lang,
  value,
  onChange,
  sample: sampleText,
}: {
  lang: 'en' | 'ar';
  value: Pick<ClipSettings, 'position' | 'caption' | 'captionPlacement' | 'captionBackground' | 'captionColor' | 'captionOpacity'>;
  onChange: (patch: Partial<ClipSettings>) => void;
  /** Text for the preview band. Missing = the caption with sample names. */
  sample?: string;
}) {
  const tx = TEXT[lang];
  const fullscreen = value.position === 'fullscreen';
  const look = resolveClipCaptionLook(
    { placement: value.captionPlacement, background: value.captionBackground, color: value.captionColor, opacity: value.captionOpacity },
    fullscreen,
  );
  const onPicture = isOverlayPlacement(look.placement);
  const sample = sampleText ?? (value.caption || CLIP_DEFAULT_CAPTION)
    .replace(/\{channel\}/gi, 'Streamer')
    .replace(/\{clip_title\}/gi, 'Clip')
    .replace(/\{clip_creator\}/gi, 'Viewer');
  const band = (
    <div
      dir="auto"
      className="truncate px-2 py-1 text-center font-sans text-[11px] font-semibold text-white"
      style={{ background: clipCaptionBackgroundCss(look), textShadow: clipCaptionTextShadow(look), unicodeBidi: 'plaintext' }}
    >
      {sample}
    </div>
  );

  return (
    <div className="mt-1 grid gap-3 border-t border-white/[0.06] pt-3 sm:grid-cols-[minmax(0,1fr)_168px]">
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <span className="text-[11px] text-muted">{tx.captionWhere}</span>
          <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label={tx.captionWhere}>
            {CAPTION_PLACEMENTS.map((p) => (
              <button
                key={p}
                type="button"
                role="radio"
                aria-checked={value.captionPlacement === p}
                onClick={() => onChange({ captionPlacement: p })}
                className={`h-8 rounded-[4px] border px-2 text-[12px] transition-colors ${
                  value.captionPlacement === p
                    ? 'border-accent/60 bg-accent/15 font-semibold text-ink'
                    : 'border-white/10 bg-white/[0.03] text-muted hover:bg-white/[0.06] hover:text-ink'
                }`}
              >
                {tx[`cap-${p}` as const]}
              </button>
            ))}
          </div>
          {fullscreen && !value.captionPlacement.startsWith('overlay') && <p className="text-[11px] text-muted">{tx.fullscreenNote}</p>}
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-[11px] text-muted">{tx.captionBehind}</span>
          <SegmentedControl<ClipCaptionBackground>
            value={value.captionBackground}
            onChange={(captionBackground) => onChange({ captionBackground })}
            options={CAPTION_BACKGROUNDS.map((b) => ({ value: b, label: tx[`bg-${b}` as const] }))}
          />
        </div>
        {(value.captionBackground === 'dark' || value.captionBackground === 'color') && (
          <div className="flex items-center gap-3">
            {value.captionBackground === 'color' && (
              <label className="flex shrink-0 items-center gap-2 text-[11px] text-muted">
                {tx.captionColor}
                <input
                  type="color"
                  value={look.color}
                  onChange={(e) => onChange({ captionColor: e.target.value })}
                  className="h-7 w-10 cursor-pointer rounded border border-white/15 bg-transparent p-0.5"
                  aria-label={tx.captionColor}
                />
              </label>
            )}
            <span className="shrink-0 text-[11px] text-muted">{tx.captionOpacity}</span>
            <div className="min-w-0 flex-1">
              <Slider value={value.captionOpacity} min={10} max={100} step={5} onChange={(captionOpacity) => onChange({ captionOpacity })} ariaLabel={tx.captionOpacity} />
            </div>
            <span dir="ltr" className="w-9 shrink-0 text-end font-mono text-[11px] text-zinc-400">{value.captionOpacity}%</span>
          </div>
        )}
      </div>

      {/* Preview: a game-like gradient stands in for the clip so a transparent caption can be judged */}
      <div className="flex flex-col gap-1.5" aria-hidden>
        <span className="text-[11px] text-muted">{tx.preview}</span>
        <div
          className="flex flex-col overflow-hidden rounded-[6px]"
          style={{ background: onPicture ? undefined : 'repeating-conic-gradient(#2a2f36 0% 25%, #23272d 0% 50%) 0 0 / 12px 12px' }}
        >
          {!onPicture && look.placement === 'above' && band}
          <div className="relative aspect-video w-full" style={{ background: 'linear-gradient(135deg, #3b5b7a 0%, #6b8f5a 45%, #c9a44c 100%)' }}>
            {onPicture && <div className={`absolute inset-x-0 ${look.placement === 'overlay-top' ? 'top-0' : 'bottom-0'}`}>{band}</div>}
          </div>
          {!onPicture && look.placement === 'below' && band}
        </div>
      </div>
    </div>
  );
}
