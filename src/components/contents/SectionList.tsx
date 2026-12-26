import { useMemo, useState, type Ref } from 'react';
import { ChevronDown, Volume2 } from 'lucide-react';
import type { PaperDocument } from '../../types/paper';
import { outlineOf, type Section } from '../../lib/outline';
import { formatListenTime } from '../../lib/paperView';
import { Prose } from '../Prose';
import './sections.css';

/** With more headings than this, only the parts of the section being read are shown until others are opened */
const MAX_ALL_OPEN = 20;

interface SectionListProps {
  paper: PaperDocument;
  /** The passage the reader is at, or -1 before they have started. Its section has aria-current. */
  activeIndex: number;
  /** The passage that is read aloud, where that can be another one */
  voiceIndex?: number;
  /** How long a passage takes, in milliseconds */
  lengthOf: (index: number) => number;
  onOpen: (index: number) => void;
  ref?: Ref<HTMLOListElement>;
}

/** The paper's sections and their parts, with how long each takes to listen to. */
export function SectionList({ paper, activeIndex, voiceIndex = activeIndex, lengthOf, onOpen, ref }: SectionListProps) {
  const outline = useMemo(() => outlineOf(paper), [paper]);
  const [opened, setOpened] = useState<Record<number, boolean>>({});
  const canFold = outline.reduce((sum, s) => sum + 1 + s.parts.length, 0) > MAX_ALL_OPEN;

  const rows = outline.flatMap((section) => {
    const isHere = activeIndex >= section.index && activeIndex < section.end;
    const isOpen = !canFold || (opened[section.index] ?? isHere);
    const fold = canFold && section.parts.length > 0 ? { isOpen, toggle: () => setOpened((now) => ({ ...now, [section.index]: !isOpen })) } : undefined;
    return [{ section: section as Section, fold }, ...(isOpen ? section.parts.map((part) => ({ section: part, fold: undefined })) : [])];
  });
  const rowOf = (passage: number) => rows.filter(({ section }) => section.index <= passage).pop()?.section.index;
  const current = rowOf(activeIndex);
  const spoken = rowOf(voiceIndex);

  const lengthOfSection = ({ index, end }: Section) => {
    let ms = 0;
    for (let i = index; i < end; i++) ms += lengthOf(i);
    return formatListenTime(ms);
  };

  return (
    <ol ref={ref} className={`sections${canFold ? ' can-fold' : ''}`}>
      {rows.map(({ section, fold }) => (
        <li key={section.index} data-depth={Math.min(section.depth, 2)} aria-current={section.index === current ? 'true' : undefined} data-voice={section.index === spoken || undefined}>
          <button type="button" className="section-open" onClick={() => onOpen(section.index)}>
            {section.number && <span className="section-number">{section.number}</span>}
            <Prose className="section-title" text={section.title} />
            {section.index === spoken && spoken !== current && <Volume2 className="section-voice" size={16} aria-label="The voice is here" />}
            <span className="section-time">{lengthOfSection(section)}</span>
          </button>
          {fold && (
            <button type="button" className="section-fold" aria-expanded={fold.isOpen} aria-label={`Parts of ${section.title}`} onClick={fold.toggle}>
              <ChevronDown size={18} strokeWidth={2.4} />
            </button>
          )}
        </li>
      ))}
    </ol>
  );
}
