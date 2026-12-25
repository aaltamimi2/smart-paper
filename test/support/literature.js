// Archives with four papers in them, and an AI that searches, sifts and sums up. For the tests of deep research.

export const TITLES = {
  a: 'Cholesterol stiffens saturated membranes in simulation',
  b: 'Cholesterol does not stiffen unsaturated membranes',
  c: 'A review of membrane mechanics with sterols',
  d: 'Bread baking with yeast',
};

const record = (id, more) => ({
  source: 'MED',
  id: `${id.charCodeAt(0)}`,
  doi: `10.1021/${id}`,
  title: `${TITLES[id]}.`,
  authorString: `${id.toUpperCase()}uthor X.`,
  journalTitle: 'J Membr',
  pubYear: '2024',
  citedByCount: 3,
  ...more,
});
const PAGE = '<p>Bending moduli were computed from thermal undulations. In DOPC the bending modulus did not change with cholesterol, within the error of the runs.</p>';

/** What the archives answer. Only paper b is open, and a is free for people to read. `down` names hosts that fail. */
export function askArchives(url, { down = [] } = {}) {
  const { hostname, pathname, searchParams } = new URL(url);
  const say = (data) => new Response(typeof data === 'string' ? data : JSON.stringify(data));
  if (down.includes(hostname)) return new Response('', { status: 503 });
  if (pathname.endsWith('/citations')) return say({ citationList: { citation: [{ source: 'MED', id: '99', title: TITLES.c, citedByCount: 9, pubYear: '2025' }] } });
  if (pathname.endsWith('/fullTextXML')) return say(PAGE);
  if (hostname === 'www.ebi.ac.uk') {
    const query = searchParams.get('query');
    if (/EXT_ID:99/.test(query)) return say({ resultList: { result: [record('c')] } });
    if (/TITLE_ABS/.test(query)) return say({ resultList: { result: [record('a', { pmcid: 'PMC5', isOpenAccess: 'N' }), record('b', { pmcid: 'PMC7', isOpenAccess: 'Y' }), record('d')] } });
    return say({ resultList: { result: [] } });
  }
  if (hostname === 'pmc-oa-opendata.s3.amazonaws.com') return say('<Key>PMC7.1/PMC7.1.pdf</Key>');
  if (hostname === 'api.crossref.org') return say(pathname === '/works' ? { message: { items: [] } } : { message: { reference: [{ DOI: '10.1021/A' }] } });
  return say('<feed></feed>');
}

const ANSWERS = {
  plan: { looking_for: 'Papers on sterols and stiffness', since: null, searches: [{ about: 'stiffness', all: [['cholesterol'], ['bending']] }] },
  sift: { papers: [[1, 3], [2, 2]] },
  weigh: (text) => {
    const n = (title) => Number(text.match(new RegExp(`\\[(\\d+)\\] ${title}`))?.[1]);
    return {
      papers: [
        { n: n(TITLES.a), fit: 9, role: 'supports', why: 'Stiffer with cholesterol in 1,2-dioleoyl-sn-glycero-3-phosphocholine:1,2-dipalmitoylphosphatidylcholine:cholesterol.' },
        { n: n(TITLES.b), fit: 8, role: 'against', why: 'No change in DOPC.' },
        { n: n(TITLES.c), fit: 2, role: 'review', why: 'Too broad.' },
      ],
    };
  },
  write: {
    quotes: [{ paper: 'S1', quote: 'words that are nowhere in this paper' }, { paper: 'S2', quote: 'In DOPC the bending modulus did not change with cholesterol' }],
    answer: 'It depends on the lipid [S2]. Saturated membranes get stiffer [S1, S9]. Of S1 only the abstract was there.',
  },
  more: 'Only the one on DOPC did, S1, by its Fig. S1.',
};

/** The step of a search that a question to the AI is from. `more` is a question about what was found. */
export const stepOf = ([{ content }]) =>
  /The reader searched the literature/.test(content) ? 'more' : /plan a literature search/.test(content) ? 'plan' : /by their titles/.test(content) ? 'sift' : /weigh papers/.test(content) ? 'weigh' : 'write';

/** What the AI answers. `answers` replaces that of a step, as a value or a function of the question. */
export function askAi(messages, answers = {}) {
  const given = { ...ANSWERS, ...answers }[stepOf(messages)];
  const answer = typeof given === 'function' ? given(messages[1].content) : given;
  return typeof answer === 'string' ? answer : JSON.stringify(answer);
}
