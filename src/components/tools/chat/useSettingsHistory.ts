import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatOverlaySettings } from '../../../rpc/contracts';
import { useChatStore } from './ChatTargetContext';

/**
 * Undo/redo over settings snapshots.
 *
 * Rather than asking every control to record its own history entry, this watches
 * the store and pushes the PREVIOUS value whenever settings change from a source
 * other than undo/redo itself. Continuous gestures (drag, resize, slider scrub)
 * therefore produce one entry each, because they only write to the store on
 * release.
 *
 * Every overlay has its own history: switching overlays is not an edit, and undo
 * on one can never bring in the look of another.
 */
export function useSettingsHistory(limit = 50) {
  const settings = useChatStore((s) => s.settings);
  const overlayId = useChatStore((s) => s.activeOverlayId);
  const loadState = useChatStore((s) => s.loadState);
  const updateSettings = useChatStore((s) => s.updateSettings);

  const histories = useRef(new Map<string, { past: ChatOverlaySettings[]; future: ChatOverlaySettings[] }>());
  const historyOf = (id: string) => {
    let entry = histories.current.get(id);
    if (!entry) histories.current.set(id, (entry = { past: [], future: [] }));
    return entry;
  };
  const shown = useRef(overlayId);
  const previous = useRef(settings);
  const applying = useRef(false);
  const [, bump] = useState(0);

  useEffect(() => {
    if (shown.current !== overlayId) {
      shown.current = overlayId;
      previous.current = settings;
      applying.current = false;
      bump((v) => v + 1);
      return;
    }
    if (previous.current === settings) return;

    // Hydration from the host is not a user edit, so it must not become an
    // undo step - otherwise the first Ctrl+Z would revert to factory defaults.
    if (loadState !== 'ready') {
      previous.current = settings;
      return;
    }

    if (applying.current) {
      applying.current = false;
    } else {
      const history = historyOf(overlayId);
      history.past.push(previous.current);
      if (history.past.length > limit) history.past.shift();
      history.future = [];
    }

    previous.current = settings;
    bump((v) => v + 1);
  }, [settings, overlayId, loadState, limit]);

  const undo = useCallback(() => {
    if (shown.current !== overlayId) return;
    const history = historyOf(overlayId);
    const entry = history.past.pop();
    if (!entry) return;
    history.future.push(previous.current);
    applying.current = true;
    void updateSettings(entry);
  }, [updateSettings, overlayId]);

  const redo = useCallback(() => {
    if (shown.current !== overlayId) return;
    const history = historyOf(overlayId);
    const entry = history.future.pop();
    if (!entry) return;
    history.past.push(previous.current);
    applying.current = true;
    void updateSettings(entry);
  }, [updateSettings, overlayId]);

  return {
    undo,
    redo,
    canUndo: historyOf(overlayId).past.length > 0,
    canRedo: historyOf(overlayId).future.length > 0,
  };
}
