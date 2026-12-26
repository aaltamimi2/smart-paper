import { useEffect, useState, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import type { FilmScreen } from '../../lib/film/useFilmScreen';
import type { PaperDocument } from '../../types/paper';
import { Cover } from '../site/Cover';
import './film.css';

/** What it costs and how long it takes. Measured on four papers: 6 to 12 cents, 2 to 3 minutes. A long one takes more. */
const COST = '5 to 15 cents';
const TIME = '2 to 3 minutes';

const lost = () => (navigator.onLine ? 'The connection broke off.' : 'There is no connection.');

interface FilmCardProps {
  paper: PaperDocument;
  screen: FilmScreen;
  onOpenSettings: () => void;
}

/** What Watch shows before there is a video, and while the paper is being read aloud: the paper's figure, with one button under it. */
export function FilmCard({ paper, screen, onOpenSettings }: FilmCardProps) {
  const isLoading = screen.options.isSaved && screen.stage === 'loading';
  return (
    <div className="fv is-card" data-theme="dark">
      <div className={`fv-card ${isLoading ? 'is-loading' : ''}`}>
        {isLoading ? <Loading /> : <Content {...{ paper, screen, onOpenSettings }} />}
      </div>
    </div>
  );
}

function Content({ paper, screen, onOpenSettings }: FilmCardProps) {
  const { title, about, strip } = contentOf(screen, onOpenSettings);
  return (
    <>
      <div className="fv-poster">
        <Cover paper={paper} />
        {strip && <div className="fv-strip">{strip}</div>}
      </div>
      <div className="fv-about">
        <h2>{title}</h2>
        {about}
        {screen.stage !== 'ready' && (
          <button type="button" className="fv-quiet" onClick={() => screen.followText(true)}>
            Follow the text instead
          </button>
        )}
      </div>
    </>
  );
}

function contentOf(screen: FilmScreen, onOpenSettings: () => void): { title: string; about: ReactNode; strip?: ReactNode } {
  const { stage, progress, problem, isWaiting, isOwnDocument, options, make, retry, watch } = screen;
  const main = (label: string, onClick: () => void) => (
    <button type="button" className="btn btn-primary" onClick={onClick}>
      {label}
    </button>
  );
  const settings = (
    <>
      {main('Open Settings', onOpenSettings)}
      <span>For this the AI needs an OpenRouter key.</span>
    </>
  );

  if (!options.isSaved) {
    return { title: 'A video about this paper', about: <p>The paper is still on its way to your library. Its video can be made once it is there.</p> };
  }
  if (stage === 'ready') {
    return {
      title: 'The video is ready',
      about: <p>The paper is being read aloud now. The video takes over when you start it, and your spot in the paper is kept.</p>,
      strip: main('Watch the video', watch),
    };
  }
  if (stage === 'unreachable') {
    return {
      title: 'Your library isn’t answering',
      about: <p role="status">{problem || `${lost()} The video comes up by itself when it is back.`}</p>,
      strip: main('Try again', retry),
    };
  }
  if (stage === 'making') {
    const done = progress?.done ?? 0;
    return {
      title: 'Making the video',
      about: <p>It takes {TIME}. Meanwhile you can read on, close Smart Paper or lock your phone. The video is here when you come back.</p>,
      strip: (
        <div className="fv-making">
          <p role="status">{isWaiting ? `${lost()} ${progress ? 'The video is being made all the same.' : 'It goes on by itself when it is back.'}` : `${progress?.doing || 'Starting'}…`}</p>
          <div className="fv-progress" role="progressbar" aria-label="How far the video is" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(done * 100)}>
            <i style={{ transform: `scaleX(${Math.max(0.02, done)})` }} />
          </div>
        </div>
      ),
    };
  }
  if (stage === 'failed') {
    return {
      title: 'The video could not be finished',
      about: <p role="alert">{problem}</p>,
      strip: options.hasKey ? main('Try again', retry) : settings,
    };
  }
  return {
    title: 'A video about this paper',
    about: (
      <p>
        A short explainer that goes through the figures and shows how the authors arrive at their main claims. The AI writes it from the paper and checks each statement against it.
        {isOwnDocument && ' The text of your document is sent to the AI for it.'}
      </p>
    ),
    strip: options.hasKey ? (
      <>
        {main('Make the video', make)}
        <span>
          {TIME}, {COST} of AI credit
        </span>
      </>
    ) : (
      settings
    ),
  };
}

/** Mostly over in a moment, and then nothing needs to be shown */
function Loading() {
  const [isLong, setLong] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setLong(true), 700);
    return () => window.clearTimeout(timer);
  }, []);
  return isLong ? <Loader2 size={28} className="spin" role="status" aria-label="Loading the video" /> : null;
}
