/**
 * The labs that read along: AIs that each read a paper with the eyes of one field, write in its margin and
 * argue with each other. How each of them thinks is in cloudflare/readers.js.
 */
export const LABS = [
  { id: 'vanlehn', name: 'Van Lehn lab', about: 'Molecular simulation of membranes, soft materials and solvents' },
  { id: 'dft', name: 'DFT lab', about: 'Electronic structure only: DFT, CCSD(T) and what they were compared with' },
  { id: 'ai', name: 'AI lab', about: 'Foundation models: pretraining, data, scaling and fair evaluation' },
] as const;

export type LabId = (typeof LABS)[number]['id'];

export const isLab = (id: unknown): id is LabId => LABS.some((lab) => lab.id === id);

export const labName = (id: LabId): string => LABS.find((lab) => lab.id === id)!.name;
