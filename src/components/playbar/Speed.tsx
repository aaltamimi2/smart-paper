import { useState, type ReactNode } from 'react';
import { Minus, Plus } from 'lucide-react';
import { FASTEST, SLOWEST, SPEEDS, stepSpeed } from '../../lib/playback/speeds';
import { useDismiss } from '../useDismiss';
import './speed.css';

interface SpeedProps {
  rate: number;
  onChange: (rate: number) => void;
}

/** Small steps for a speed that is just right, and the usual speeds at one tap. */
export function SpeedPicker({ rate, onChange, label }: SpeedProps & { label?: ReactNode }) {
  return (
    <div className="speed" role="group" aria-label="Speed">
      <div className="speed-steps">
        {label}
        <button type="button" aria-label="Slower" disabled={rate <= SLOWEST} onClick={() => onChange(stepSpeed(rate, -1))}>
          <Minus size={20} />
        </button>
        <output>{rate}x</output>
        <button type="button" aria-label="Faster" disabled={rate >= FASTEST} onClick={() => onChange(stepSpeed(rate, 1))}>
          <Plus size={20} />
        </button>
      </div>
      <div className="speed-usual">
        {SPEEDS.map((speed) => (
          <button key={speed} type="button" aria-label={`${speed} times`} aria-pressed={speed === rate} onClick={() => onChange(speed)}>
            {speed}
          </button>
        ))}
      </div>
    </div>
  );
}

/** The play bar's speed, which opens the choice above it. */
export function SpeedButton(props: SpeedProps) {
  const [isOpen, setOpen] = useState(false);
  const root = useDismiss<HTMLDivElement>(isOpen, () => setOpen(false));
  return (
    <div className="speed-menu" ref={root}>
      <button
        type="button"
        className="pb-tool transport-speed"
        aria-expanded={isOpen}
        aria-label={`Speed ${props.rate} times. Tap to change.`}
        title="Speed"
        onClick={() => setOpen(!isOpen)}
      >
        {props.rate}x
      </button>
      {isOpen && <SpeedPicker {...props} />}
    </div>
  );
}
