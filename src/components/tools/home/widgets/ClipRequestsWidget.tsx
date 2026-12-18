import { ListVideo } from 'lucide-react';
import { useSettingsStore } from '../../../../store/settingsStore';
import { ClipRequestQueuePanel } from '../../../commands/ClipRequestQueuePanel';
import { useHomeText } from '../homeText';
import { WidgetCard, type WidgetProps } from '../WidgetCard';

/** Viewer Twitch clip requests on Home: the same controls as in the command's editor. */
export function ClipRequestsWidget({ chrome }: WidgetProps) {
  const { h } = useHomeText();
  const lang = useSettingsStore((s) => (s.language === 'ar' ? 'ar' : 'en'));
  return (
    <WidgetCard id="clipreqs" title={h('w.clipreqs')} icon={<ListVideo size={15} className="text-fuchsia-300" />} {...chrome}>
      <ClipRequestQueuePanel lang={lang} compact />
    </WidgetCard>
  );
}
