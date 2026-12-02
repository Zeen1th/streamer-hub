import { useState } from 'react';
import { Bookmark, Gamepad2, LayoutGrid, MessageCircle, Pencil, Plus, RotateCcw, Save, Trash2, Trophy, Check, X } from 'lucide-react';
import { useConnectionStore } from '../../../store/connectionStore';
import { useHomeLayoutStore } from '../../../store/homeLayoutStore';
import { useSequenceStore } from '../../../store/sequenceStore';
import { useStatsStore } from '../../../store/statsStore';
import { LAYOUT_PRESETS, MAX_CUSTOM_PRESETS, availableWidgets, cleanPresetName, sameLayout, type CustomLayoutPreset } from '../../../lib/homeLayout';
import { formatDuration } from '../../../lib/stats';
import { useNow } from '../../../lib/useNow';
import { cn } from '../../../lib/cn';
import { useHomeText, type HomeTextKey } from './homeText';
import { WIDGET_REGISTRY } from './widgetRegistry';

const PRESET_META: Record<string, { icon: typeof Gamepad2; label: HomeTextKey }> = {
  ranked: { icon: Gamepad2, label: 'profile.ranked' },
  chatting: { icon: MessageCircle, label: 'profile.chatting' },
  speedrun: { icon: Trophy, label: 'profile.speedrun' },
};

/** Connection status as plain text with a dot, not a pill. */
function StatusChip({ label, on, onText, offText }: { label: string; on: boolean; onText: string; offText: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[12.5px] text-muted" title={`${label}: ${on ? onText : offText}`}>
      <i className={cn('inline-block size-2 rounded-full', on ? 'bg-[#22C55E]' : 'bg-[#F5B324]')} />
      <span className="text-ink">{label}</span>
      <span>{on ? onText : offText}</span>
    </span>
  );
}

export function HomeView() {
  const { h, lang } = useHomeText();
  const now = useNow(30_000);
  const [editing, setEditing] = useState(false);

  const twitchConnected = useConnectionStore((s) => s.twitchConnected);
  const twitchChannel = useConnectionStore((s) => s.twitchChannel);
  const broadcasterDisplayName = useConnectionStore((s) => s.broadcasterDisplayName);
  const obsConnected = useSequenceStore((s) => s.obsConnected);
  const startedAt = useStatsStore((s) => s.session.startedAt);
  const streamLive = useStatsStore((s) => s.streamLive);

  const items = useHomeLayoutStore((s) => s.items);
  const customPresets = useHomeLayoutStore((s) => s.presets);
  const { add, remove, resize, nudge, move, configure, replaceLayout, resetLayout } = useHomeLayoutStore.getState();

  const streamerName = broadcasterDisplayName || (twitchChannel ? twitchChannel.replace(/^#+/, '') : '');
  const hour = new Date(now).getHours();
  const greeting = h(hour < 12 ? 'greet.morning' : hour < 18 ? 'greet.afternoon' : 'greet.evening');
  const addable = availableWidgets(items);

  return (
    <section className="app-scroll min-h-0 flex-1 overflow-y-auto bg-[#23282e] px-5 pb-8 pt-5 text-[#f0f3f7]" data-screen-label="Home">
      <header className="mb-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h1 className="truncate text-start font-sans text-[26px] font-semibold leading-8 tracking-tight text-ink" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
            {greeting}
            {streamerName ? <span>{lang === 'ar' ? ' ' : ', '}<bdi>{streamerName}</bdi></span> : null}
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
            <StatusChip label={h('header.twitch')} on={twitchConnected} onText={h('header.on')} offText={h('header.off')} />
            <StatusChip label={h('header.obs')} on={obsConnected} onText={h('header.on')} offText={h('header.off')} />
            {/* The duration is isolated left-to-right (U+2066..U+2069) so "0m" keeps its order inside Arabic text */}
            {/* Only Twitch's own answer counts: the clock runs while live and says so when not; unknown shows nothing */}
            {streamLive === 'live' && (
              <span className="text-[12.5px] text-muted">{h('header.streamFor', { t: `⁦${formatDuration(now - startedAt)}⁩` })}</span>
            )}
            {streamLive === 'offline' && <span className="text-[12.5px] text-muted">{h('header.notLive')}</span>}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Layout presets look like the Commands tabs: text, with a short accent bar under the active one */}
          <div className="flex items-center gap-1" role="group" aria-label={h('header.profile')}>
            {LAYOUT_PRESETS.map((preset) => {
              const meta = PRESET_META[preset.id];
              const Icon = meta.icon;
              const active = sameLayout(items, preset.items);
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => replaceLayout(preset.items)}
                  aria-pressed={active}
                  className={cn(
                    'relative inline-flex h-[32px] items-center gap-1.5 rounded-[4px] px-3 text-[13px] transition-colors',
                    active
                      ? 'font-semibold text-ink after:absolute after:start-1/2 after:bottom-[1px] after:h-[3px] after:w-4 after:-translate-x-1/2 after:rounded-full after:bg-accent rtl:after:translate-x-1/2'
                      : 'text-muted hover:bg-white/[0.05] hover:text-ink',
                  )}
                >
                  <Icon size={14} aria-hidden />
                  <span>{h(meta.label)}</span>
                </button>
              );
            })}
            {customPresets.map((preset) => {
              const active = sameLayout(items, preset.items);
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => replaceLayout(preset.items)}
                  aria-pressed={active}
                  className={cn(
                    'relative inline-flex h-[32px] max-w-[180px] items-center gap-1.5 rounded-[4px] px-3 text-[13px] transition-colors',
                    active
                      ? 'font-semibold text-ink after:absolute after:start-1/2 after:bottom-[1px] after:h-[3px] after:w-4 after:-translate-x-1/2 after:rounded-full after:bg-accent rtl:after:translate-x-1/2'
                      : 'text-muted hover:bg-white/[0.05] hover:text-ink',
                  )}
                >
                  <Bookmark size={14} aria-hidden className="shrink-0" />
                  <bdi dir="auto" className="truncate">{preset.name}</bdi>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => setEditing((v) => !v)}
            aria-pressed={editing}
            className={cn(
              'inline-flex h-[32px] items-center gap-1.5 rounded-[4px] border px-3 text-[13px] font-semibold transition-colors',
              editing ? 'border-transparent bg-accent text-on-accent hover:bg-accent-hover' : 'border-white/[0.08] bg-white/[0.05] text-ink hover:bg-white/[0.09]',
            )}
          >
            {editing ? <Check size={14} /> : <Pencil size={13} />}
            {editing ? h('header.done') : h('header.customize')}
          </button>
        </div>
      </header>

      {editing && (
        <div className="mb-4 rounded-[6px] border border-dashed border-accent/45 bg-accent/[0.06] p-3.5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <p className="flex items-center gap-2 text-[12px] text-[#cbd3dc]">
              <LayoutGrid size={14} className="text-[#a5b4fc]" />
              {h('edit.hint')}
            </p>
            <button type="button" onClick={resetLayout} className="inline-flex h-[26px] items-center gap-1.5 rounded-[6px] px-2.5 text-[11.5px] text-[#9aa3af] hover:bg-white/[0.08] hover:text-white">
              <RotateCcw size={12} /> {h('edit.reset')}
            </button>
          </div>
          <CustomPresetsEditor presets={customPresets} />
          {addable.length === 0 ? (
            <p className="text-[11.5px] text-[#9aa3af]">{h('edit.allAdded')}</p>
          ) : (
            <div className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
              {addable.map((meta) => {
                const entry = WIDGET_REGISTRY[meta.id];
                return (
                  <button
                    key={meta.id}
                    type="button"
                    onClick={() => add(meta.id)}
                    className="group flex items-start gap-2.5 rounded-[9px] border border-white/[0.08] bg-[#1a2228] p-2.5 text-start transition-colors hover:border-accent/60 hover:bg-white/[0.05]"
                  >
                    <span className="grid size-[30px] shrink-0 place-items-center rounded-[8px] bg-white/[0.06]">{entry.icon}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12.5px] font-bold text-white">{h(entry.name)}</span>
                      <span className="mt-0.5 line-clamp-2 block text-[11px] leading-snug text-[#9aa3af]">{h(entry.desc)}</span>
                    </span>
                    <Plus size={15} className="mt-0.5 shrink-0 text-[#9aa3af] group-hover:text-white" aria-label={h('edit.add')} />
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-12 gap-4">
        {items.map((item, index) => {
          const Widget = WIDGET_REGISTRY[item.id].component;
          return (
            <Widget
              key={item.id}
              config={item.config ?? {}}
              setConfig={(patch) => configure(item.id, patch)}
              chrome={{
                size: item.size,
                editing,
                isFirst: index === 0,
                isLast: index === items.length - 1,
                onResize: (size) => resize(item.id, size),
                onNudge: (direction) => nudge(item.id, direction),
                onRemove: () => remove(item.id),
                onDropOn: (draggedId) => move(draggedId, item.id),
              }}
            />
          );
        })}
      </div>

      {items.length === 0 && !editing && (
        <div className="grid place-items-center rounded-[10px] border border-dashed border-white/[0.14] py-16 text-center">
          <p className="mb-3 text-[13px] text-[#9aa3af]">{h('edit.hint')}</p>
          <button type="button" onClick={() => setEditing(true)} className="inline-flex h-[30px] items-center gap-1.5 rounded-[4px] bg-accent px-3.5 text-[12px] font-semibold text-on-accent hover:bg-accent-hover">
            <Pencil size={13} /> {h('header.customize')}
          </button>
        </div>
      )}
    </section>
  );
}

/** Customize panel: save the current layout under a name, rename or delete saved ones. */
function CustomPresetsEditor({ presets }: { presets: CustomLayoutPreset[] }) {
  const { h } = useHomeText();
  const { savePreset, renamePreset, removePreset } = useHomeLayoutStore.getState();
  const [name, setName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const clean = cleanPresetName(name);
  const overwrites = presets.find((p) => p.name.toLocaleLowerCase() === clean.toLocaleLowerCase());
  const full = !overwrites && presets.length >= MAX_CUSTOM_PRESETS;
  const renameClean = cleanPresetName(renameDraft);
  const renameTaken = presets.some((p) => p.id !== renamingId && p.name.toLocaleLowerCase() === renameClean.toLocaleLowerCase());

  const save = () => {
    if (!clean || full) return;
    savePreset(clean);
    setName('');
  };
  const commitRename = () => {
    if (renamingId && renameClean && !renameTaken) renamePreset(renamingId, renameClean);
    setRenamingId(null);
  };

  const iconButton = 'grid size-[26px] shrink-0 place-items-center rounded-[4px] text-[#9aa3af] transition-colors hover:bg-white/[0.08] hover:text-white';

  return (
    <div className="mb-3.5 border-b border-white/[0.08] pb-3.5">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="flex items-center gap-2 text-[12.5px] font-semibold text-ink">
          <Bookmark size={14} className="text-[#a5b4fc]" aria-hidden />
          {h('presets.title')}
        </h2>
        <p className="text-[11.5px] text-[#9aa3af]">{h('presets.hint')}</p>
      </div>

      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={40}
          dir="auto"
          placeholder={h('presets.namePlaceholder')}
          aria-label={h('presets.namePlaceholder')}
          className="h-[30px] min-w-0 flex-1 basis-[180px] rounded-[4px] border border-white/[0.1] bg-[#1a2228] px-2.5 text-[12.5px] text-ink placeholder:text-[#7d8792] focus:border-accent focus:outline-none sm:max-w-[260px]"
        />
        <button
          type="submit"
          disabled={!clean || full}
          className="inline-flex h-[30px] items-center gap-1.5 rounded-[4px] bg-accent px-3 text-[12px] font-semibold text-on-accent transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Save size={13} aria-hidden />
          {overwrites ? <bdi>{h('presets.update', { name: overwrites.name })}</bdi> : h('presets.save')}
        </button>
        {full && <span className="text-[11.5px] text-[#F5B324]">{h('presets.full')}</span>}
      </form>

      {presets.length === 0 ? (
        <p className="mt-2 text-[11.5px] text-[#9aa3af]">{h('presets.empty')}</p>
      ) : (
        <ul className="mt-2.5 flex flex-wrap gap-1.5">
          {presets.map((preset) => (
            <li key={preset.id} className="flex h-[32px] items-center gap-1 rounded-[6px] border border-white/[0.08] bg-[#1a2228] ps-2.5 pe-1">
              {renamingId === preset.id ? (
                <form
                  className="flex items-center gap-1"
                  onSubmit={(event) => {
                    event.preventDefault();
                    commitRename();
                  }}
                >
                  <input
                    autoFocus
                    value={renameDraft}
                    onChange={(event) => setRenameDraft(event.target.value)}
                    onKeyDown={(event) => event.key === 'Escape' && setRenamingId(null)}
                    maxLength={40}
                    dir="auto"
                    aria-label={h('presets.rename')}
                    aria-invalid={renameTaken}
                    title={renameTaken ? h('presets.nameTaken') : undefined}
                    className={cn(
                      'h-[24px] w-[150px] rounded-[4px] border bg-[#11161a] px-2 text-[12px] text-ink focus:outline-none',
                      renameTaken ? 'border-[#f87171]' : 'border-white/[0.12] focus:border-accent',
                    )}
                  />
                  <button type="submit" disabled={!renameClean || renameTaken} className={cn(iconButton, 'disabled:opacity-40')} aria-label={h('presets.rename')}>
                    <Check size={13} />
                  </button>
                  <button type="button" onClick={() => setRenamingId(null)} className={iconButton} aria-label={h('presets.cancel')}>
                    <X size={13} />
                  </button>
                </form>
              ) : deletingId === preset.id ? (
                <>
                  <bdi dir="auto" className="max-w-[160px] truncate text-[12px] text-ink">{preset.name}</bdi>
                  <button
                    type="button"
                    onClick={() => {
                      removePreset(preset.id);
                      setDeletingId(null);
                    }}
                    className="ms-1 h-[24px] rounded-[4px] bg-[#b91c1c] px-2 text-[11.5px] font-semibold text-white hover:bg-[#dc2626]"
                  >
                    {h('presets.confirmDelete')}
                  </button>
                  <button type="button" onClick={() => setDeletingId(null)} className={iconButton} aria-label={h('presets.cancel')}>
                    <X size={13} />
                  </button>
                </>
              ) : (
                <>
                  <bdi dir="auto" className="max-w-[160px] truncate text-[12px] text-ink">{preset.name}</bdi>
                  <button
                    type="button"
                    onClick={() => {
                      setDeletingId(null);
                      setRenamingId(preset.id);
                      setRenameDraft(preset.name);
                    }}
                    className={iconButton}
                    title={h('presets.rename')}
                    aria-label={`${h('presets.rename')}: ${preset.name}`}
                  >
                    <Pencil size={12} />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRenamingId(null);
                      setDeletingId(preset.id);
                    }}
                    className={iconButton}
                    title={h('presets.delete')}
                    aria-label={`${h('presets.delete')}: ${preset.name}`}
                  >
                    <Trash2 size={12} />
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
