import { RotateCw } from 'lucide-react';
import { useState } from 'react';

const TRYING_MS = 2500;

/** In place of a page while the library can't be loaded, or nobody can say whose it is. */
export function LibraryTrouble({ isPaper, onRetry }: { isPaper: boolean; onRetry: () => void }) {
  const [isTrying, setIsTrying] = useState(false);
  const tryAgain = () => {
    setIsTrying(true);
    setTimeout(() => setIsTrying(false), TRYING_MS);
    onRetry();
  };
  return (
    <main className="page">
      <div className="empty" role="alert">
        <h2>{isPaper ? 'Your paper couldn’t be loaded' : 'Your papers couldn’t be loaded'}</h2>
        <p className="quiet">
          Your library can’t be reached right now. {isPaper ? 'The paper is still in it, and your spot is kept.' : 'They are all still there.'} Smart Paper keeps trying by itself.
        </p>
        <button type="button" className="btn btn-primary btn-lg" disabled={isTrying} onClick={tryAgain}>
          <RotateCw size={18} className={isTrying ? 'spin' : undefined} />
          {isTrying ? 'Trying…' : 'Try again'}
        </button>
      </div>
    </main>
  );
}
