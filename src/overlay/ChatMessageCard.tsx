import React from 'react';
import { CHAT_OVERLAY_AVATAR_FALLBACK, isRtlText, type NormalizedChatOverlayMessage } from '../lib/chatOverlay';
import type { ThirdPartyEmoteMap } from '../lib/chatEmotes';
import { twitchAvatarUrl } from '../lib/imageVariants';
import type { ChatOverlaySettings } from '../rpc/contracts';
import { MessageBody, isEmoteOnlyMessage } from './MessageBody';
import { PlatformIcon } from './PlatformIcon';
import { platformOf, tiktokEventText } from '../lib/chatPlatforms';

/** The parts of a message that can be selected and styled independently. */
export type ChatOverlayPart = 'bubble' | 'avatar' | 'username' | 'badge' | 'text';

export type OverlayLanguage = 'en' | 'ar';

export interface ChatMessageCardProps {
  message: NormalizedChatOverlayMessage;
  settings: ChatOverlaySettings;
  thirdParty?: ThirdPartyEmoteMap;
  lang?: OverlayLanguage;
  /** Editor only. Highlights the selected part. */
  selectedPart?: ChatOverlayPart | null;
  /** Editor only. Present in edit mode; absent on the broadcast overlay. */
  onSelectPart?: (part: ChatOverlayPart) => void;
  /** Draw the Twitch / TikTok icon on this line (decided once per list by platformIconsVisible). */
  showPlatformIcon?: boolean;
  /** Language of the app-written TikTok event lines; defaults to lang. */
  eventLang?: OverlayLanguage;
}

export function messageRole(message: NormalizedChatOverlayMessage): string {
  if (message.isBroadcaster) return 'broadcaster';
  if (message.isMod) return 'moderator';
  if (message.isVip) return 'vip';
  if (message.isSubscriber) return 'subscriber';
  return 'viewer';
}

export function badgeLabel(role: string, lang: OverlayLanguage): string | null {
  if (role === 'broadcaster') return lang === 'ar' ? 'صاحب البث' : 'Host';
  if (role === 'moderator') return lang === 'ar' ? 'مشرف' : 'Mod';
  if (role === 'vip') return 'VIP';
  if (role === 'subscriber') return lang === 'ar' ? 'مشترك' : 'Sub';
  return null;
}

export function ChatMessageCard({
  message,
  settings,
  thirdParty,
  lang = 'en',
  selectedPart = null,
  onSelectPart,
  showPlatformIcon = false,
  eventLang,
}: ChatMessageCardProps) {
  const role = messageRole(message);
  const badge = badgeLabel(role, lang);
  const platform = platformOf(message);
  // TikTok gift / follow / like / join lines: the text is written here, in the overlay's language
  const eventText = message.eventKind
    ? tiktokEventText(message.eventKind, { count: message.eventCount, label: message.eventLabel, lang: eventLang ?? lang })
    : null;
  const isRtl = eventText ? (eventLang ?? lang) === 'ar' : isRtlText(message.message);
  const textDir = isRtl ? 'rtl' : 'ltr';
  const identityDir = settings.identity.direction;
  const emoteOnly = isEmoteOnlyMessage(message.message, message.emotes, thirdParty, settings.emotes);

  const editable = typeof onSelectPart === 'function';
  const select = (part: ChatOverlayPart) => (event: React.MouseEvent) => {
    if (!editable) return;
    event.stopPropagation();
    onSelectPart?.(part);
  };

  const partProps = (part: ChatOverlayPart) => ({
    'data-part': part,
    'data-selected': selectedPart === part ? 'true' : undefined,
    onClick: editable ? select(part) : undefined,
  });

  const showUsername = settings.username.show;
  const showBadge = settings.badges.show && badge !== null;
  const showSharedSource =
    settings.filters.showSharedChat &&
    settings.filters.showSharedSource &&
    message.isSharedChat === true &&
    !!message.sourceChannel;
  // Like Twitch: the other channel's picture leads the line; its name only while the picture is unknown or broken
  const [sharedAvatarFailed, setSharedAvatarFailed] = React.useState(false);
  const sharedAvatar = showSharedSource && message.sourceAvatarUrl && !sharedAvatarFailed ? message.sourceAvatarUrl : null;
  const iconAtName = showPlatformIcon && settings.platforms.iconPosition === 'name' && showUsername;
  const iconAtText = showPlatformIcon && !iconAtName;
  const showHeader = showUsername || showBadge || showSharedSource;
  const avatarMode = settings.avatar.show ? (identityDir === 'rtl' ? 'right' : 'left') : 'none';

  // A per-platform name colour wins; otherwise the user's own Twitch colour when that mode is selected and they have one.
  const platformNameColor = platform === 'tiktok' ? settings.platforms.tiktokNameColor : settings.platforms.twitchNameColor;
  const usernameStyle = platformNameColor
    ? { color: platformNameColor }
    : settings.username.colorMode === 'twitch' && message.color
      ? { color: message.color }
      : undefined;
  const showColon = showUsername && settings.username.position === 'inline';

  return (
    <li
      className="co-message"
      data-role={role}
      data-animation={settings.animation.kind}
      data-avatar={avatarMode}
      data-card-dir={identityDir}
      data-platform={platform}
      data-event={message.eventKind}
      dir="ltr"
      {...partProps('bubble')}
    >
      {settings.bubble.accent.width > 0 && <span className="co-accent" aria-hidden />}

      {settings.avatar.show && (
        <img
          className="co-avatar"
          src={twitchAvatarUrl(message.avatarUrl)}
          alt=""
          width={settings.avatar.size}
          height={settings.avatar.size}
          referrerPolicy="no-referrer"
          data-pending={message.avatarUrl === CHAT_OVERLAY_AVATAR_FALLBACK ? 'true' : undefined}
          onError={(event) => {
            const currentSrc = event.currentTarget.src;
            const originalSrc = message.avatarUrl;
            if (originalSrc && originalSrc !== CHAT_OVERLAY_AVATAR_FALLBACK && currentSrc !== originalSrc) {
              event.currentTarget.src = originalSrc;
            } else {
              event.currentTarget.src = CHAT_OVERLAY_AVATAR_FALLBACK;
            }
          }}
          {...partProps('avatar')}
        />
      )}

      <div className="co-copy" data-dir={identityDir}>
        {showHeader && (
          <div className="co-header" data-dir={identityDir} dir={identityDir}>
            {sharedAvatar && (
              <img
                className="co-shared-avatar"
                src={twitchAvatarUrl(sharedAvatar)}
                alt={message.sourceChannel}
                title={message.sourceChannel}
                referrerPolicy="no-referrer"
                onError={() => setSharedAvatarFailed(true)}
              />
            )}
            {iconAtName && <PlatformIcon platform={platform} className="co-platform" size="calc(var(--co-badge-size) * 1.6)" />}
            {showUsername && (
              <span className="co-username" dir="auto" style={usernameStyle} {...partProps('username')}>
                {message.username}
              </span>
            )}
            {showColon && (
              <span className="co-colon" style={usernameStyle} aria-hidden>
                :
              </span>
            )}
            {showBadge && (
              <span className="co-badge" {...partProps('badge')}>
                {badge}
              </span>
            )}
            {showSharedSource && !sharedAvatar && (
              <span className="co-shared" dir="auto" title={message.sourceChannel}>
                {lang === 'ar' ? 'عبر' : 'via'} {message.sourceChannel}
              </span>
            )}
          </div>
        )}
        <p className="co-text" dir={textDir} data-emote-only={emoteOnly && !eventText ? 'true' : undefined} {...partProps('text')}>
          {iconAtText && (
            <PlatformIcon platform={platform} className="co-platform co-platform-text" size="calc(var(--co-badge-size) * 1.6)" />
          )}
          {eventText ? (
            <span className="co-event">
              {message.eventKind === 'gift' && message.eventImageUrl && (
                <img className="co-gift" src={message.eventImageUrl} alt="" referrerPolicy="no-referrer" />
              )}
              {eventText}
            </span>
          ) : (
            <MessageBody
              text={message.message}
              emotes={message.emotes}
              thirdParty={thirdParty}
              settings={settings.emotes}
              isRtl={isRtl}
            />
          )}
        </p>
      </div>
    </li>
  );
}
