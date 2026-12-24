import { Component, Suspense, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { PartMissingError } from '../lib/later';

/** Stands in for a part of the app while it is fetched, and says so when it can't be. */
export class PartBoundary extends Component<{ title?: string; children: ReactNode }, { error: unknown }> {
  state = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  render() {
    const error: unknown = this.state.error;
    if (error instanceof PartMissingError) {
      return (
        <div className="empty" role="alert">
          <p className="quiet">{error.message}</p>
          <button type="button" className="btn" onClick={() => location.reload()}>
            Reload
          </button>
        </div>
      );
    }
    if (error) throw error;
    return (
      <Suspense
        fallback={
          <div className="empty part-loading" role="status" aria-label="Loading">
            <Loader2 size={28} className="spin" />
            {this.props.title && <strong>{this.props.title}</strong>}
          </div>
        }
      >
        {this.props.children}
      </Suspense>
    );
  }
}
