import { useEffect, useState } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import type { PaperDocument } from '../../types/paper';
import type { PaperPictures } from '../../lib/usePaperPictures';
import type { PaperPlayer } from '../../lib/playback/PaperPlayer';
import { CompanionDrawer } from '../CompanionDrawer';
import { ReaderToolbar, useReaderLook, WIDE_SCREEN, type PaperView } from './ReaderToolbar';
import { ReaderView } from './ReaderView';

interface PaperScreenProps {
  paper: PaperDocument;
  pictures: PaperPictures;
  player: PaperPlayer;
  panel: Omit<ComponentProps<typeof CompanionDrawer>, 'paper' | 'assets' | 'outline' | 'onClose'>;
  /** The video stage, drawn only while it is chosen */
  renderVideo: () => ReactNode;
  onBack: () => void;
}

/** An open paper: the full text by default, or the video stage, with contents and Q&A beside it. */
export function PaperScreen({ paper, pictures, player, panel, renderVideo, onBack }: PaperScreenProps) {
  const [view, setView] = useState<PaperView>('read');
  const [panelOpen, setPanelOpen] = useState(() => window.matchMedia(WIDE_SCREEN).matches);
  const [look, changeLook] = useReaderLook();

  useEffect(() => {
    if (panel.highlightedSymbol) setPanelOpen(true);
  }, [panel.highlightedSymbol]);

  return (
    <div className={`reader-layout${panelOpen ? ' has-panel' : ''}`}>
      {view === 'read' ? (
        <ReaderView paper={paper} pictures={pictures} player={player} look={look} />
      ) : (
        <div className="rd-video">{renderVideo()}</div>
      )}
      <ReaderToolbar
        onBack={onBack}
        view={view}
        onChangeView={setView}
        look={look}
        onChangeLook={changeLook}
        panelOpen={panelOpen}
        onTogglePanel={() => setPanelOpen(!panelOpen)}
      />
      {panelOpen && (
        <CompanionDrawer {...panel} paper={paper} assets={pictures.pictures} outline={view === 'read'} onClose={() => setPanelOpen(false)} />
      )}
    </div>
  );
}
