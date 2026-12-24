import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Eye, Image as ImageIcon, MousePointer2, Redo2, RotateCw, Sparkles, Trash2, Tv, Undo2, X } from 'lucide-react';
import { CHAT_OVERLAY_CANVAS, Channels } from '../../../rpc/contracts';
import { rpc } from '../../../rpc';
import {
  DEFAULT_SNAP,
  RESIZE_HANDLES,
  clampToCanvas,
  fitScale,
  moveRect,
  nearestAnchor,
  resizeRect,
  screenToCanvas,
  snapRect,
  type Rect,
  type ResizeHandle,
  type SnapGuide,
} from '../../../lib/canvasGeometry';
import { ChatScene } from '../../../overlay/ChatScene';
import type { ChatOverlayPart } from '../../../overlay/ChatMessageCard';
import { selectVisibleChatMessages } from '../../../store/chatOverlayStore';
import { useChatStore } from './ChatTargetContext';
import { useSettingsStore } from '../../../store/settingsStore';
import { t } from '../../../i18n/translations';
import { Button } from '../../ui/Button';
import { editSampleMessages } from './sampleMessages';
import { useTikTokStore } from '../../../store/tiktokStore';
import { useConnectionStore } from '../../../store/connectionStore';
import { passesPlatformSwitches } from '../../../lib/chatPlatforms';
import { shortcutKey } from '../../../lib/shortcutKey';

export type CanvasMode = 'preview' | 'edit';

interface ChatCanvasProps {
  mode: CanvasMode;
  onModeChange: (mode: CanvasMode) => void;
  selectedPart: ChatOverlayPart | null;
  onSelectPart: (part: ChatOverlayPart | null) => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
}

type ZoomSetting = 'fit' | 0.5 | 1;

interface DragState {
  kind: 'move' | 'resize';
  handle: ResizeHandle | null;
  startRect: Rect;
  startPointer: { x: number; y: number };
  altKey: boolean;
  /** Latest rect from this gesture, so the commit does not read React state. */
  latest: Rect;
}

export function ChatCanvas({
  mode,
  onModeChange,
  selectedPart,
  onSelectPart,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
}: ChatCanvasProps) {
  const store = useChatStore();
  const settings = store.settings;
  const liveMessages = selectVisibleChatMessages(store);
  const language = useSettingsStore((s) => s.language);
  const lang = language === 'ar' ? 'ar' : 'en';

  const viewportRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);

  const [zoom, setZoom] = useState<ZoomSetting>('fit');
  const [fit, setFit] = useState(0.35);
  const [guides, setGuides] = useState<SnapGuide[]>([]);
  const [backdrop, setBackdrop] = useState<string | null>(null);
  const [draftRect, setDraftRect] = useState<Rect | null>(null);

  const isEdit = mode === 'edit';
  const scale = zoom === 'fit' ? fit : zoom;

  // TikTok sample lines join the editor's sample chat once TikTok is set up (or icons are forced on), so a
  // Twitch-only streamer keeps the sample chat they always had
  const tiktokUsername = useTikTokStore((s) => s.username);
  const tiktokLive = useTikTokStore((s) => s.status.state === 'live');
  const twitchConnected = useConnectionStore((s) => s.twitchConnected);
  const withTikTokSamples = tiktokUsername !== '' || settings.platforms.iconMode === 'always';
  const livePlatforms = useMemo(() => ({ twitch: twitchConnected, tiktok: tiktokLive }), [twitchConnected, tiktokLive]);
  const messages = useMemo(
    () =>
      isEdit
        ? editSampleMessages(lang, { tiktok: withTikTokSamples }).filter((m) => passesPlatformSwitches(m, settings.platforms))
        : liveMessages,
    [isEdit, lang, liveMessages, withTikTokSamples, settings.platforms],
  );

  // Measure the viewport so 'Fit' tracks panel resizes.
  useLayoutEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    const measure = () => {
      // Layout pixels, so a zoomed page still fits
      setFit(fitScale({ width: element.clientWidth - 26, height: element.clientHeight - 26 }, CHAT_OVERLAY_CANVAS));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const blockRect: Rect = draftRect ?? {
    x: settings.block.x,
    y: settings.block.y,
    width: settings.block.width,
    height: settings.block.height,
  };

  const commitRect = useCallback(
    (rect: Rect) => {
      const clamped = clampToCanvas(rect, CHAT_OVERLAY_CANVAS);
      void store.updateSettings({
        block: { ...clamped, anchor: nearestAnchor(clamped, CHAT_OVERLAY_CANVAS) },
      });
    },
    [store],
  );

  // Pointer drag is tracked on the window so the gesture survives the cursor
  // leaving the stage, and only commits (one undo entry) on release.
  useEffect(() => {
    if (!isEdit) return;

    const onMove = (event: PointerEvent) => {
      const drag = dragRef.current;
      const stage = stageRef.current;
      if (!drag || !stage) return;

      const origin = stage.getBoundingClientRect();
      const pointer = screenToCanvas({ x: event.clientX, y: event.clientY }, origin, scale);
      const dx = pointer.x - drag.startPointer.x;
      const dy = pointer.y - drag.startPointer.y;

      const moved =
        drag.kind === 'move'
          ? moveRect(drag.startRect, dx, dy, CHAT_OVERLAY_CANVAS)
          : resizeRect(drag.startRect, drag.handle!, dx, dy, CHAT_OVERLAY_CANVAS);

      // Alt suppresses snapping for pixel-exact placement.
      const snapped =
        drag.kind === 'move'
          ? snapRect(moved, CHAT_OVERLAY_CANVAS, { ...DEFAULT_SNAP, disabled: event.altKey })
          : { rect: moved, guides: [] };

      drag.latest = snapped.rect;
      setDraftRect(snapped.rect);
      setGuides(snapped.guides);
    };

    const onUp = () => {
      const drag = dragRef.current;
      dragRef.current = null;
      setGuides([]);
      setDraftRect(null);
      // Committed from the gesture's own record rather than from inside a state
      // updater: writing to the store during React's update phase triggers a
      // "cannot update a component while rendering another" warning.
      if (drag) commitRect(drag.latest);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [isEdit, scale, commitRect]);

  const startDrag = (kind: 'move' | 'resize', handle: ResizeHandle | null) => (event: React.PointerEvent) => {
    if (!isEdit) return;
    event.preventDefault();
    event.stopPropagation();
    const stage = stageRef.current;
    if (!stage) return;
    const origin = stage.getBoundingClientRect();
    dragRef.current = {
      kind,
      handle,
      startRect: blockRect,
      startPointer: screenToCanvas({ x: event.clientX, y: event.clientY }, origin, scale),
      altKey: event.altKey,
      latest: blockRect,
    };
  };

  // Arrow keys nudge the block; Shift makes it a coarse step.
  useEffect(() => {
    if (!isEdit) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;

      if ((event.ctrlKey || event.metaKey) && shortcutKey(event) === 'z') {
        event.preventDefault();
        if (event.shiftKey) onRedo();
        else onUndo();
        return;
      }
      if (event.key === 'Escape') {
        onSelectPart(null);
        return;
      }

      const step = event.shiftKey ? 10 : 1;
      const delta: Record<string, [number, number]> = {
        ArrowLeft: [-step, 0],
        ArrowRight: [step, 0],
        ArrowUp: [0, -step],
        ArrowDown: [0, step],
      };
      const move = delta[event.key];
      if (!move) return;
      event.preventDefault();
      commitRect(moveRect(blockRect, move[0], move[1], CHAT_OVERLAY_CANVAS));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isEdit, blockRect, commitRect, onRedo, onUndo, onSelectPart]);

  const loadBackdrop = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setBackdrop(typeof reader.result === 'string' ? reader.result : null);
    reader.readAsDataURL(file);
    event.target.value = '';
  };

  const sendTestMessage = () => {
    const samples = editSampleMessages(lang);
    const pick = samples[Math.floor(Math.random() * samples.length)];
    const msg = {
      id: `test-${Date.now()}`,
      username: pick.username,
      userId: pick.userId,
      avatarUrl: pick.avatarUrl,
      isBroadcaster: pick.isBroadcaster,
      isMod: pick.isMod,
      isVip: pick.isVip,
      isSubscriber: pick.isSubscriber,
      message: pick.message,
      emotes: pick.emotes,
      color: pick.color,
      timestamp: new Date().toISOString(),
    };
    store.addMessage(msg);
    void rpc.invoke(Channels.ChatOverlayTestMessage, msg).catch(() => {});
  };

  const [reloadingObs, setReloadingObs] = useState(false);
  const handleReloadObs = async () => {
    setReloadingObs(true);
    try {
      await store.reloadObs();
    } finally {
      window.setTimeout(() => setReloadingObs(false), 600);
    }
  };

  const toggleObsPreview = () => {
    const next = !store.obsPreviewEnabled;
    void store.setObsPreviewEnabled(next, next ? editSampleMessages(lang, { tiktok: withTikTokSamples }) : undefined);
  };

  return (
    <div className="flex h-full flex-col overflow-hidden bg-surface-3">
      <style>{canvasChromeStyles}</style>

      {/* Grows to a second row when the canvas is narrow; labels drop to icons (with tooltips) before that */}
      <div className="@container shrink-0 border-b border-rule bg-surface">
      <div className="flex min-h-[44px] flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-3 py-1.5">
        <div className="hidden items-center gap-2.5 @3xl:flex">
          <Tv size={16} className="shrink-0 text-primary" />
          <h2 className="whitespace-nowrap font-display text-base uppercase tracking-[0.04em] text-ink">
            {t(lang, 'chat.preview.title')}
          </h2>
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <div className="flex border border-ink/25">
            <button
              type="button"
              onClick={() => onModeChange('preview')}
              className={modeButtonClass(!isEdit)}
            >
              <Eye size={13} /> {t(lang, 'chat.canvas.preview')}
            </button>
            <button
              type="button"
              onClick={() => onModeChange('edit')}
              className={modeButtonClass(isEdit)}
            >
              <MousePointer2 size={13} /> {t(lang, 'chat.canvas.edit')}
            </button>
          </div>

          <div role="radiogroup" aria-label={t(lang, 'chat.canvas.zoom')} className="flex h-[26px] border border-rule">
            {(['fit', 0.5, 1] as ZoomSetting[]).map((option, index) => (
              <button
                key={String(option)}
                type="button"
                role="radio"
                aria-checked={zoom === option}
                onClick={() => setZoom(option)}
                className={`px-2 font-mono text-[10px] ${index ? 'border-s border-rule' : ''} ${zoom === option ? 'bg-accent-fill font-semibold text-on-accent' : 'text-ink hover:bg-accent-soft'}`}
              >
                {option === 'fit' ? t(lang, 'chat.canvas.zoomFit') : `${option * 100}%`}
              </button>
            ))}
          </div>

          {isEdit && (
            <>
              <Button variant="ghost" size="sm" onClick={onUndo} disabled={!canUndo} title="Ctrl+Z">
                <Undo2 size={14} />
              </Button>
              <Button variant="ghost" size="sm" onClick={onRedo} disabled={!canRedo} title="Ctrl+Shift+Z">
                <Redo2 size={14} />
              </Button>
              <label
                title={t(lang, 'chat.canvas.backdrop')}
                className="inline-flex h-[26px] cursor-pointer items-center gap-1.5 rounded-[4px] border border-white/[0.07] bg-white/[0.035] px-2.5 font-sans text-[11.5px] font-medium text-ink/80 hover:bg-white/[0.08]"
              >
                <ImageIcon size={13} className="shrink-0" />
                <span className="hidden whitespace-nowrap @2xl:inline">{t(lang, 'chat.canvas.backdrop')}</span>
                <input type="file" accept="image/*" className="hidden" onChange={loadBackdrop} />
              </label>
              {backdrop && (
                <Button variant="ghost" size="sm" onClick={() => setBackdrop(null)} title={t(lang, 'chat.canvas.backdropClear')}>
                  <X size={14} />
                </Button>
              )}
            </>
          )}

          <Button
            variant={store.obsPreviewEnabled ? 'primary' : 'outline'}
            size="sm"
            onClick={toggleObsPreview}
            aria-label={t(lang, 'chat.obsPreview')}
            aria-pressed={store.obsPreviewEnabled}
            title={`${t(lang, 'chat.obsPreview')}: ${t(lang, 'chat.obsPreviewHint')}`}
          >
            <Tv size={13} className="shrink-0" /> <span className="hidden whitespace-nowrap @xl:inline">{t(lang, 'chat.obsPreview')}</span>
          </Button>

          <Button
            variant="ghost"
            size="sm"
            onClick={handleReloadObs}
            disabled={reloadingObs}
            title={t(lang, 'chat.refreshObsHint')}
          >
            <RotateCw size={14} className={reloadingObs ? 'animate-spin text-accent-text' : ''} />
          </Button>

          <Button variant="outline" size="sm" onClick={sendTestMessage} title={t(lang, 'chat.preview.test')} aria-label={t(lang, 'chat.preview.test')}>
            <Sparkles size={14} className="shrink-0" /> <span className="hidden whitespace-nowrap @xl:inline">{t(lang, 'chat.preview.test')}</span>
          </Button>

          {!isEdit && (
            <Button variant="ghost" size="sm" onClick={() => store.clearMessages()} title="Clear">
              <Trash2 size={14} />
            </Button>
          )}
        </div>
      </div>
      </div>

      <div
        ref={viewportRef}
        className="relative flex-1 overflow-auto bg-surface-3 p-3"
        onClick={() => isEdit && onSelectPart(null)}
      >
        <div
          ref={stageRef}
          className="co-stage relative"
          style={{
            width: CHAT_OVERLAY_CANVAS.width * scale,
            height: CHAT_OVERLAY_CANVAS.height * scale,
          }}
        >
          <div
            className="co-stage-inner"
            style={{
              width: CHAT_OVERLAY_CANVAS.width,
              height: CHAT_OVERLAY_CANVAS.height,
              transform: `scale(${scale})`,
              transformOrigin: 'top left',
            }}
          >
            {backdrop ? (
              <img className="co-backdrop" src={backdrop} alt="" />
            ) : (
              <div className="co-checker" />
            )}

            <ChatScene
              settings={settings}
              messages={messages}
              lang={lang}
              alwaysRenderBlock={isEdit}
              livePlatforms={livePlatforms}
              selectedPart={isEdit ? selectedPart : null}
              onSelectPart={isEdit ? (part) => onSelectPart(part) : undefined}
              overlayChrome={
                isEdit ? (
                  <BlockFrame
                    rect={blockRect}
                    guides={guides}
                    onStartMove={startDrag('move', null)}
                    onStartResize={(handle) => startDrag('resize', handle)}
                  />
                ) : null
              }
            />
          </div>
        </div>
      </div>

      <div className="border-t border-rule bg-surface px-3 py-1 font-mono text-[11px] text-ink/55">
        {isEdit
          ? `${Math.round(blockRect.x)}, ${Math.round(blockRect.y)}  ·  ${Math.round(blockRect.width)} × ${Math.round(blockRect.height)}  ·  ${t(lang, 'chat.canvas.hint')}`
          : t(lang, 'chat.canvas.previewHint')}
      </div>
    </div>
  );
}

interface BlockFrameProps {
  rect: Rect;
  guides: SnapGuide[];
  onStartMove: (event: React.PointerEvent) => void;
  onStartResize: (handle: ResizeHandle) => (event: React.PointerEvent) => void;
}

function BlockFrame({ rect, guides, onStartMove, onStartResize }: BlockFrameProps) {
  return (
    <>
      {guides.map((guide, index) => (
        <div
          key={`${guide.axis}-${guide.position}-${index}`}
          className="co-guide"
          style={
            guide.axis === 'x'
              ? { left: guide.position, top: 0, width: 2, height: '100%' }
              : { top: guide.position, left: 0, height: 2, width: '100%' }
          }
        />
      ))}
      <div
        className="co-frame"
        style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
        onPointerDown={onStartMove}
      >
        {RESIZE_HANDLES.map((handle) => (
          <span
            key={handle}
            className={`co-handle co-handle--${handle}`}
            onPointerDown={onStartResize(handle)}
          />
        ))}
      </div>
    </>
  );
}

function modeButtonClass(active: boolean): string {
  return [
    'inline-flex h-8 items-center gap-1.5 px-2.5 font-sans text-xs font-bold uppercase tracking-wider ',
    active ? 'bg-accent-fill text-on-accent' : 'bg-transparent text-ink/70 hover:bg-ink/5',
  ].join(' ');
}

/*
 * Editor chrome only. None of this is part of the overlay itself, which is why
 * it lives here rather than in overlay.css.
 */
const canvasChromeStyles = `
  .co-stage-inner { position: relative; }
  .co-checker {
    position: absolute;
    inset: 0;
    background-image:
      linear-gradient(45deg, color-mix(in srgb, var(--ink) 8%, transparent) 25%, transparent 25%),
      linear-gradient(-45deg, color-mix(in srgb, var(--ink) 8%, transparent) 25%, transparent 25%),
      linear-gradient(45deg, transparent 75%, color-mix(in srgb, var(--ink) 8%, transparent) 75%),
      linear-gradient(-45deg, transparent 75%, color-mix(in srgb, var(--ink) 8%, transparent) 75%);
    background-size: 40px 40px;
    background-position: 0 0, 0 20px, 20px -20px, -20px 0px;
  }
  .co-backdrop {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .co-frame {
    position: absolute;
    outline: 2px solid var(--accent);
    outline-offset: 0;
    cursor: move;
    z-index: 20;
  }
  .co-guide {
    position: absolute;
    background: var(--accent);
    z-index: 30;
    pointer-events: none;
  }
  .co-handle {
    position: absolute;
    width: 14px;
    height: 14px;
    background: var(--surface);
    border: 2px solid var(--accent);
  }
  .co-handle--nw { left: -7px; top: -7px; cursor: nwse-resize; }
  .co-handle--n  { left: calc(50% - 7px); top: -7px; cursor: ns-resize; }
  .co-handle--ne { right: -7px; top: -7px; cursor: nesw-resize; }
  .co-handle--e  { right: -7px; top: calc(50% - 7px); cursor: ew-resize; }
  .co-handle--se { right: -7px; bottom: -7px; cursor: nwse-resize; }
  .co-handle--s  { left: calc(50% - 7px); bottom: -7px; cursor: ns-resize; }
  .co-handle--sw { left: -7px; bottom: -7px; cursor: nesw-resize; }
  .co-handle--w  { left: -7px; top: calc(50% - 7px); cursor: ew-resize; }

  [data-part] { cursor: pointer; }
  [data-selected='true'] {
    outline: 2px dashed var(--accent);
    outline-offset: 2px;
  }
`;
