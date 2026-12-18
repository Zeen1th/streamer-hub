import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { ClipRequestOverlayPayload, ShowOverlayClipPayload } from './rpc/contracts';
import { ClipOverlayScene } from './overlay/ClipOverlayScene';
import { reloadIfStale } from './lib/overlayVersion';

/*
 * The browser source for viewer clip requests. Its own page and socket target, separate from the shoutout clip and
 * picture sources, so it can be placed and layered on its own in OBS. It plays one clip at a time and tells the app
 * when that clip is over, so the next one in the queue can start.
 *
 * `?preview=1&video=<mp4 url>` (or `&clip=<slug>` for Twitch's player) shows one clip without the app, to place the
 * source in OBS or check the look.
 */

interface OverlayEnvelope {
  v: number;
  id: string;
  kind: string;
  payload: unknown;
}

const pageStyles = `
  html, body, #clip-request-overlay-root {
    width: 100%;
    height: 100%;
    margin: 0;
    padding: 0;
    box-sizing: border-box;
    overflow: hidden;
    background: transparent !important;
  }
  * { box-sizing: border-box; }
  :root { color-scheme: dark; }
`;

type Showing = ShowOverlayClipPayload & { requestId: string };

function toScene(payload: ClipRequestOverlayPayload): Showing {
  return {
    requestId: payload.requestId,
    clipId: payload.clipId,
    videoUrl: payload.videoUrl ?? null,
    title: payload.title,
    channel: payload.channel,
    durationSeconds: payload.durationSeconds,
    volume: payload.volume,
    position: payload.position,
    animation: payload.animation,
    size: payload.size,
    caption: payload.caption,
    captionPlacement: payload.captionPlacement,
    captionBackground: payload.captionBackground,
    captionColor: payload.captionColor,
    captionOpacity: payload.captionOpacity,
  };
}

function previewFromQuery(): Showing | null {
  const q = new URLSearchParams(window.location.search);
  if (q.get('preview') !== '1') return null;
  return toScene({
    requestId: 'preview',
    clipId: q.get('clip') ?? 'preview',
    videoUrl: q.get('video'),
    title: q.get('title') ?? 'Clip title',
    channel: q.get('channel') ?? 'Channel',
    durationSeconds: Number(q.get('seconds')) || 30,
    volume: 0.8,
    position: (q.get('position') as Showing['position']) ?? 'center',
    animation: 'zoom',
    size: Number(q.get('size')) || 55,
    caption: q.get('caption') ?? `${q.get('title') ?? 'Clip title'} · requested by ${q.get('by') ?? 'Viewer'}`,
    captionPlacement: q.get('placement') ?? 'below',
    captionBackground: q.get('bg') ?? 'dark',
    captionColor: '#7c3aed',
    captionOpacity: 80,
  });
}

function ClipRequestOverlayApp() {
  const [clip, setClip] = useState<Showing | null>(previewFromQuery);
  const socketRef = useRef<WebSocket | undefined>(undefined);
  const clipRef = useRef<Showing | null>(clip);
  clipRef.current = clip;

  useEffect(() => {
    if (clipRef.current?.requestId === 'preview') return; // preview runs without the app
    let disposed = false;
    let socket: WebSocket | undefined;
    let retryTimer: number | undefined;

    const connect = () => {
      if (disposed) return;
      const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws';
      socket = new WebSocket(`${scheme}://${window.location.host}/ws?target=clip-request-overlay`);
      socketRef.current = socket;

      socket.addEventListener('message', (event) => {
        try {
          if (typeof event.data !== 'string') return;
          const envelope = JSON.parse(event.data) as Partial<OverlayEnvelope>;
          if (envelope.kind === 'show-clip-request' && envelope.payload) {
            setClip(toScene(envelope.payload as ClipRequestOverlayPayload));
          } else if (envelope.kind === 'stop-clip-request') {
            const id = (envelope.payload as { requestId?: string | null } | undefined)?.requestId;
            // The app stopped it (skip / pause): no "ended" message goes back
            setClip((current) => (!id || current?.requestId === id ? null : current));
          } else if (envelope.kind === 'app-version') {
            reloadIfStale((envelope.payload as { version?: string } | undefined)?.version);
          }
        } catch {
          // ignore malformed payloads
        }
      });

      socket.addEventListener('close', () => {
        if (disposed) return;
        retryTimer = window.setTimeout(connect, 1500);
      });

      socket.addEventListener('error', () => {
        try {
          socket?.close();
        } catch {
          // ignore
        }
      });
    };

    connect();

    return () => {
      disposed = true;
      if (retryTimer) clearTimeout(retryTimer);
      try {
        socket?.close();
      } catch {
        // ignore
      }
    };
  }, []);

  // The scene calls this when the clip ran its time or the file ended
  const onDismiss = useCallback(() => {
    const finished = clipRef.current;
    setClip(null);
    if (!finished || finished.requestId === 'preview') return;
    try {
      socketRef.current?.send(JSON.stringify({ kind: 'clip-request-ended', requestId: finished.requestId, reason: 'ended' }));
    } catch {
      // the app moves on by itself after its safety wait
    }
  }, []);

  return <ClipOverlayScene clip={clip} onDismiss={onDismiss} />;
}

const root = document.getElementById('clip-request-overlay-root');
if (!root) throw new Error('Clip request overlay root was not found.');

const style = document.createElement('style');
style.textContent = pageStyles;
document.head.appendChild(style);

createRoot(root).render(<ClipRequestOverlayApp />);
