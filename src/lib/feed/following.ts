/** A journal that the reader follows. `short` is what its tag says. */
export interface FollowedJournal {
  issn: string;
  name: string;
  short?: string;
}

/**
 * An author that the reader follows. Many people share a name, so the ORCID iD, the place and some co-authors say
 * which one it is. `alone` means that nobody else was found with this name.
 */
export interface FollowedAuthor {
  name: string;
  family: string;
  orcid?: string;
  place?: string;
  alone?: boolean;
  with?: string[];
}

export interface FollowedSources {
  journals: FollowedJournal[];
  authors: FollowedAuthor[];
}

/** The same numbers as the server's */
export const MOST_FOLLOWED = 40;

/*
 * Each thing that is followed has a key, under which its articles are asked for and kept. It says all that the server
 * needs to know.
 */
export type FollowedKind = 'topic' | 'journal' | 'author';

export const topicKey = (topic: string) => `topic ${topic}`;
export const journalKey = ({ issn }: Pick<FollowedJournal, 'issn'>) => `journal ${issn}`;
export const authorKey = ({ name, family, orcid, place, alone, with: company }: FollowedAuthor) =>
  `author ${JSON.stringify({ name, family, orcid, place, alone, with: company })}`;

export const kindOf = (key: string): FollowedKind => key.slice(0, key.indexOf(' ')) as FollowedKind;
export const issnOf = (key: string) => key.slice('journal '.length);
export const authorOf = (key: string) => JSON.parse(key.slice('author '.length)) as FollowedAuthor;

/** Whether two records are of one person */
export const isSameAuthor = (a: FollowedAuthor, b: FollowedAuthor) =>
  a.orcid || b.orcid ? a.orcid === b.orcid : a.name === b.name && a.place === b.place && a.with?.[0] === b.with?.[0];
