import { Check, Plus } from 'lucide-react';
import { MOST_FOLLOWED } from '../../lib/feed/following';
import './follow.css';

export interface FollowButtonProps {
  name: string;
  isFollowed: boolean;
  /** No more can be followed */
  isFull?: boolean;
  onChange: () => void;
}

export function FollowButton({ name, isFollowed, isFull, onChange }: FollowButtonProps) {
  return (
    <button type="button" className={`btn btn-sm follow-btn ${isFollowed ? '' : 'follow-add'}`} aria-pressed={isFollowed} aria-label={`Follow ${name}`} disabled={!isFollowed && isFull} onClick={onChange}>
      {isFollowed ? <Check size={16} /> : <Plus size={16} />}
      {isFollowed ? 'Following' : 'Follow'}
    </button>
  );
}

export const Full = ({ what }: { what: string }) => (
  <p className="quiet" role="status">
    You follow {MOST_FOLLOWED} {what}, which is as many as fit. Unfollow one to add another.
  </p>
);
