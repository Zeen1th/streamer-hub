import '@fontsource/barlow/400.css';
import '@fontsource/barlow/500.css';
import '@fontsource/barlow/600.css';
import '@fontsource/barlow/700.css';
import '@fontsource/cairo/400.css';
import '@fontsource/cairo/500.css';
import '@fontsource/cairo/600.css';
import '@fontsource/cairo/700.css';
import '@fontsource/cairo/800.css';
import '@fontsource/cairo/900.css';
import '@fontsource/cinzel/600.css';
import '@fontsource/cinzel/700.css';
import '@fontsource/jetbrains-mono/500.css';
import '@fontsource/jetbrains-mono/700.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  DEFAULT_CHAT_OVERLAY_SETTINGS,
  normalizeChatOverlayMessage,
  normalizeChatOverlaySettings,
  type NormalizedChatOverlayMessage,
} from './lib/chatOverlay';
import { applyChatFilters } from './lib/chatOverlayFilters';
import { insertByTime, type LivePlatforms } from './lib/chatPlatforms';
import { mergeEmoteProviders, type ThirdPartyEmoteMap } from './lib/chatEmotes';
import { ChatScene } from './overlay/ChatScene';
import { ImageOverlayScene } from './overlay/ImageOverlayScene';
import { CHAT_OVERLAY_CANVAS } from './rpc/contracts';
import type { ChatMessage, ChatOverlaySettings, ShowOverlayImagePayload } from './rpc/contracts';
import { reloadIfStale } from './lib/overlayVersion';

type EnvelopeKind =
  | 'hello'
  | 'app-version'
  | 'chat-message'
  | 'settings'
  | 'connected'
  | 'disconnected'
  | 'profile'
  | 'clear'
  | 'emotes'
  | 'reload'
  | 'preview'
  | 'show-image'
  | 'hide-image'
  | 'platforms';

const KNOWN_KINDS: readonly EnvelopeKind[] = [
  'hello',
  'app-version',
  'chat-message',
  'settings',
  'connected',
  'disconnected',
  'profile',
  'clear',
  'emotes',
  'reload',
  'preview',
  'show-image',
  'hide-image',
  'platforms',
];

interface OverlayEnvelope {
  v: number;
  id: string;
  kind: EnvelopeKind;
  payload: unknown;
}

interface HelloPayload {
  settings?: unknown;
  connected?: boolean;
  emotes?: Record<string, ThirdPartyEmoteMap>;
}

interface ProfilePayload {
  userId?: string;
  avatarUrl?: string;
  color?: string;
}

interface ClearPayload {
  scope?: 'message' | 'user' | 'all';
  id?: string;
}

interface PreviewPayload {
  enabled?: boolean;
  messages?: unknown[];
}

const pageStyles = `
  html, body, #chat-overlay-root {
    width: 100%;
    height: 100%;
    margin: 0;
    overflow: hidden;
    background: transparent;
  }
  * { box-sizing: border-box; }
  :root { color-scheme: dark; font-synthesis: none; }
  .co-fit { transform-origin: top left; }
`;

function OverlayApp() {
  const [settings, setSettings] = useState<ChatOverlaySettings>(DEFAULT_CHAT_OVERLAY_SETTINGS);
  const [messages, setMessages] = useState<NormalizedChatOverlayMessage[]>([]);
  const [previewMessages, setPreviewMessages] = useState<NormalizedChatOverlayMessage[] | null>(null);
  const [providers, setProviders] = useState<Record<string, ThirdPartyEmoteMap>>({});
  const [overlayImage, setOverlayImage] = useState<ShowOverlayImagePayload | null>(null);
  const [fit, setFit] = useState(1);
  const [livePlatforms, setLivePlatforms] = useState<LivePlatforms>({ twitch: false, tiktok: false });
  const [eventLang, setEventLang] = useState<'en' | 'ar'>('en');

  const seenMessageIds = useRef(new Set<string>());
  const reconnectAttempt = useRef(0);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const messagesRef = useRef<NormalizedChatOverlayMessage[]>(messages);
  messagesRef.current = messages;

  const removeMessage = useCallback((id: string) => {
    setMessages((current) => current.filter((candidate) => candidate.id !== id));
  }, []);

  useEffect(() => {
    let disposed = false;
    let socket: WebSocket | undefined;
    let retryTimer: number | undefined;

    const connect = () => {
      if (disposed) return;
      const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws';
      const urlParams = new URLSearchParams(window.location.search);
      const overlayId = urlParams.get('id') || urlParams.get('overlayId') || 'default';
      socket = new WebSocket(`${scheme}://${window.location.host}/ws?target=overlay&id=${encodeURIComponent(overlayId)}`);

      socket.addEventListener('open', () => {
        reconnectAttempt.current = 0;
      });

      socket.addEventListener('message', (event) => {
        const envelope = parseEnvelope(event.data);
        if (!envelope) return;

        switch (envelope.kind) {
          case 'app-version': {
            reloadIfStale((envelope.payload as { version?: string } | undefined)?.version);
            break;
          }
          case 'hello': {
            const payload = envelope.payload as HelloPayload;
            setSettings(normalizeChatOverlaySettings(payload.settings));
            if (payload.emotes) setProviders(payload.emotes);
            return;
          }
          case 'settings': {
            setSettings(normalizeChatOverlaySettings(envelope.payload));
            return;
          }
          case 'emotes': {
            const payload = envelope.payload as { providers?: Record<string, ThirdPartyEmoteMap> };
            setProviders(payload?.providers ?? {});
            return;
          }
          case 'profile': {
            const payload = envelope.payload as ProfilePayload;
            const userId = typeof payload?.userId === 'string' ? payload.userId : '';
            if (!userId) return;
            // Patch avatars onto messages already on screen. Without this, a
            // viewer's first message keeps the fallback silhouette for its
            // entire lifetime even though the real URL has since arrived.
            setMessages((current) =>
              current.map((message) =>
                message.userId === userId
                  ? {
                      ...message,
                      avatarUrl: payload.avatarUrl || message.avatarUrl,
                      color: payload.color || message.color,
                    }
                  : message,
              ),
            );
            return;
          }
          case 'clear': {
            const payload = envelope.payload as ClearPayload;
            if (payload?.scope === 'all') {
              setMessages([]);
            } else if (payload?.scope === 'user' && payload.id) {
              setMessages((current) => current.filter((message) => message.userId !== payload.id));
            } else if (payload?.scope === 'message' && payload.id) {
              setMessages((current) => current.filter((message) => message.id !== payload.id));
            }
            return;
          }
          case 'chat-message': {
            if (seenMessageIds.current.has(envelope.id)) return;

            const raw = envelope.payload as Partial<ChatMessage>;
            const active = settingsRef.current;
            const verdict = applyChatFilters(
              {
                username: raw?.username ?? '',
                message: raw?.message ?? '',
                shared: raw?.isSharedChat === true,
                platform: raw?.platform,
                eventKind: raw?.eventKind,
              },
              active.filters,
              active.platforms,
            );
            if (!verdict.visible) return;

            const message = normalizeChatOverlayMessage({ ...raw, message: verdict.message });
            seenMessageIds.current.add(envelope.id);
            if (seenMessageIds.current.size > 2048) {
              const oldest = seenMessageIds.current.values().next().value;
              if (typeof oldest === 'string') seenMessageIds.current.delete(oldest);
            }

            const isSelfItem = Boolean(message.isSelf || message.id.startsWith('self-'));
            let dupIdx = -1;
            for (let i = messagesRef.current.length - 1; i >= 0; i--) {
              const m = messagesRef.current[i];
              const isSelfM = Boolean(m.isSelf || m.id.startsWith('self-'));
              if (!isSelfItem && !isSelfM) continue;
              const sameUser =
                (m.userId && message.userId && m.userId.toLowerCase() === message.userId.toLowerCase()) ||
                m.username.toLowerCase() === message.username.toLowerCase();
              const sameText = m.message.trim() === message.message.trim();
              if (!sameUser || !sameText) continue;
              const mTime = new Date(m.timestamp).getTime();
              const itemTime = new Date(message.timestamp).getTime();
              const withinWindow = Number.isFinite(mTime) && Number.isFinite(itemTime) ? Math.abs(itemTime - mTime) < 15000 : true;
              if (withinWindow) {
                dupIdx = i;
                break;
              }
            }

            if (dupIdx >= 0) {
              const existing = messagesRef.current[dupIdx];
              const existingIsSelf = Boolean(existing.isSelf || existing.id.startsWith('self-'));
              if (existingIsSelf && !isSelfItem) {
                setMessages((current) => {
                  const idx = current.findIndex((m) => m.id === existing.id);
                  if (idx === -1) return current;
                  const next = [...current];
                  next[idx] = { ...existing, ...message, isSelf: true };
                  return next;
                });
              }
              return;
            }

            setPreviewMessages(null);
            // Twitch and TikTok lines are merged in send-time order (a list kept short; the scene shows the last few)
            setMessages((current) => insertByTime(current, message).slice(-200));

              // 0 means messages never expire.
            const duration = active.flow.durationSeconds;
            if (duration > 0) {
              window.setTimeout(() => removeMessage(message.id), duration * 1000);
            }
            return;
          }
          case 'platforms': {
            const payload = envelope.payload as { twitch?: boolean; tiktok?: boolean; lang?: string } | undefined;
            setLivePlatforms({ twitch: payload?.twitch === true, tiktok: payload?.tiktok === true });
            setEventLang(payload?.lang === 'ar' ? 'ar' : 'en');
            return;
          }
          case 'reload': {
            window.location.reload();
            return;
          }
          case 'preview': {
            const payload = envelope.payload as PreviewPayload;
            if (payload?.enabled && Array.isArray(payload.messages) && payload.messages.length > 0) {
              setPreviewMessages(
                payload.messages.map((m) => normalizeChatOverlayMessage(m as Partial<ChatMessage>)),
              );
            } else {
              setPreviewMessages(null);
            }
            return;
          }
          case 'show-image': {
            setOverlayImage(envelope.payload as ShowOverlayImagePayload);
            return;
          }
          case 'hide-image': {
            setOverlayImage(null);
            return;
          }
          default:
            return;
        }
      });

      socket.addEventListener('close', () => {
        if (disposed) return;
        reconnectAttempt.current += 1;
        const delay = Math.min(5000, 500 * 2 ** Math.min(4, reconnectAttempt.current));
        retryTimer = window.setTimeout(connect, delay);
      });

      socket.addEventListener('error', () => socket?.close());
    };

    connect();
    return () => {
      disposed = true;
      if (retryTimer !== undefined) window.clearTimeout(retryTimer);
      socket?.close();
    };
  }, [removeMessage]);

  useEffect(() => {
    setMessages((current) => current.slice(-settings.flow.maxMessages));
  }, [settings.flow.maxMessages]);

  /**
   * The documented setup is a 1920x1080 browser source, where this is exactly 1
   * and no transform is applied at all. If the source is a different size we fit
   * rather than clip - a scaled overlay beats a cropped one - but at 1:1 the
   * output stays untransformed and therefore sharp.
   */
  useEffect(() => {
    const measure = () => {
      const scale = Math.min(
        window.innerWidth / CHAT_OVERLAY_CANVAS.width,
        window.innerHeight / CHAT_OVERLAY_CANVAS.height,
      );
      setFit(Number.isFinite(scale) && scale > 0 ? scale : 1);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  const thirdParty = useMemo(
    () => mergeEmoteProviders(providers, settings.emotes),
    [providers, settings.emotes],
  );

  const isExact = Math.abs(fit - 1) < 0.001;
  const displayMessages = previewMessages ?? messages;

  return (
    <div
      className={isExact ? undefined : 'co-fit'}
      style={isExact ? undefined : { transform: `scale(${fit})` }}
    >
      <ChatScene
        settings={settings}
        messages={displayMessages}
        thirdParty={thirdParty}
        alwaysRenderBlock={Boolean(previewMessages && previewMessages.length > 0)}
        livePlatforms={livePlatforms}
        eventLang={eventLang}
      />
      <ImageOverlayScene image={overlayImage} onDismiss={() => setOverlayImage(null)} />
    </div>
  );
}

function parseEnvelope(value: unknown): OverlayEnvelope | null {
  if (typeof value !== 'string') return null;
  try {
    const envelope = JSON.parse(value) as Partial<OverlayEnvelope>;
    if (envelope.v !== 1 || typeof envelope.id !== 'string' || !envelope.id) return null;
    if (typeof envelope.kind !== 'string') return null;
    // Unknown kinds are ignored so a newer host talking to a cached older
    // overlay degrades instead of breaking.
    if (!KNOWN_KINDS.includes(envelope.kind as EnvelopeKind)) return null;
    return envelope as OverlayEnvelope;
  } catch {
    return null;
  }
}

const root = document.getElementById('chat-overlay-root');
if (!root) throw new Error('Chat overlay root was not found.');

const style = document.createElement('style');
style.textContent = pageStyles;
document.head.appendChild(style);
createRoot(root).render(<OverlayApp />);
