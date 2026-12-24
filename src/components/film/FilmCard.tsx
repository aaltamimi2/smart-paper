import { useEffect, useState } from 'react';
import { Clapperboard, Loader2 } from 'lucide-react';
import type { FilmScreen } from '../../lib/film/useFilmScreen';
import './film.css';

/** What it costs and how long it takes. Measured on three papers: 5, 6 and 9 cents, 90 to 130 seconds. A long one takes more. */
const COST = '5 to 15 cents';
const TIME = 'two to three minutes';

/** What Video shows before there is a film, and while the paper is being read aloud. */
export function FilmCard({ screen, onOpenSettings }: { screen: FilmScreen; onOpenSettings: () => void }) {
  return (
    <div className="fv is-card" data-theme="dark">
      <div className="fv-card">
        <Content screen={screen} onOpenSettings={onOpenSettings} />
      </div>
    </div>
  );
}

function Content({ screen, onOpenSettings }: { screen: FilmScreen; onOpenSettings: () => void }) {
  const { stage, progress, problem, isWaiting, isOwnDocument, options, make, retry, watch, followText } = screen;
  const textInstead = (
    <button type="button" className="fv-quiet" onClick={() => followText(true)}>
      Follow the text instead
    </button>
  );

  if (!options.isSaved) {
    return (
      <>
        <h2>The film of this paper</h2>
        <p>The paper is still on its way to your library. Its film can be made once it is there.</p>
        {textInstead}
      </>
    );
  }
  if (stage === 'loading') return <Loading />;
  if (stage === 'ready') {
    return (
      <>
        <h2>The film is ready</h2>
        <p>The paper is being read aloud now. The film takes over when you start it, and your spot in the paper is kept.</p>
        <button type="button" className="btn btn-primary" onClick={watch}>
          Watch the film
        </button>
      </>
    );
  }
  if (stage === 'unreachable') {
    return (
      <>
        <h2>Your library isn’t answering</h2>
        <p role="status">{problem || 'There is no connection. The film comes up by itself when it is back.'}</p>
        <button type="button" className="btn btn-primary" onClick={retry}>
          Try again
        </button>
        {textInstead}
      </>
    );
  }
  if (stage === 'making') {
    const done = progress?.done ?? 0;
    return (
      <>
        <h2>Making the film</h2>
        <p role="status">{isWaiting ? 'There is no connection. It goes on by itself when it is back.' : `${progress?.doing || 'Starting'}…`}</p>
        <div className="fv-progress" role="progressbar" aria-label="How far the film is" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(done * 100)}>
          <i style={{ transform: `scaleX(${Math.max(0.02, done)})` }} />
        </div>
        <p className="fv-small">It takes {TIME}, and you can read on meanwhile. When you close Smart Paper or lock your phone, it goes on once you open this paper again.</p>
        {textInstead}
      </>
    );
  }
  if (stage === 'failed') {
    return (
      <>
        <h2>The film could not be finished</h2>
        <p role="alert">{problem}</p>
        <button type="button" className="btn btn-primary" onClick={retry}>
          Try again
        </button>
        {!options.hasKey && <KeyNeeded onOpenSettings={onOpenSettings} />}
        {textInstead}
      </>
    );
  }
  return (
    <>
      <Clapperboard size={34} strokeWidth={1.5} aria-hidden="true" />
      <h2>The film of this paper</h2>
      <p>A short explainer that goes through the paper’s figures and shows how the authors arrive at their main claims. The AI writes it from the paper and checks each statement against it.</p>
      {options.hasKey ? (
        <>
          <button type="button" className="btn btn-primary" onClick={make}>
            Make the film
          </button>
          <p className="fv-small">
            It costs {COST} of your {options.provider === 'openrouter' ? 'OpenRouter' : 'AI'} credit and takes {TIME}.
            {isOwnDocument && ' The text of your document is sent to the AI for it.'}
          </p>
        </>
      ) : (
        <KeyNeeded onOpenSettings={onOpenSettings} />
      )}
      {textInstead}
    </>
  );
}

function KeyNeeded({ onOpenSettings }: { onOpenSettings: () => void }) {
  return (
    <>
      <p>For this the AI needs an OpenRouter key. You can add one in Settings.</p>
      <button type="button" className="btn btn-primary" onClick={onOpenSettings}>
        Open Settings
      </button>
    </>
  );
}

/** Mostly over in a moment, and then nothing needs to be shown */
function Loading() {
  const [isLong, setLong] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setLong(true), 700);
    return () => window.clearTimeout(timer);
  }, []);
  return isLong ? <Loader2 size={28} className="spin" role="status" aria-label="Loading the film" /> : null;
}
