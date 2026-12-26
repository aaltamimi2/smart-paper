import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { openWordParts, readDocx, type WordParts, type WordReading } from '../../src/lib/reading/docx.ts';
import { buildScript } from '../../src/lib/reading/script.ts';
import { openZip } from '../../src/lib/reading/zip.ts';
import { parseXml } from './support.ts';

const STYLES = `<w:styles><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/></w:style>
<w:style w:type="paragraph" w:styleId="H1"><w:name w:val="heading 1"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="H2"><w:name w:val="heading 2"/><w:basedOn w:val="H1"/><w:pPr><w:outlineLvl w:val="1"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="Caption"><w:name w:val="caption"/></w:style></w:styles>`;
const NUMBERING = `<w:numbering><w:abstractNum w:abstractNumId="7"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl>
<w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="lowerLetter"/><w:lvlText w:val="(%2)"/></w:lvl></w:abstractNum><w:num w:numId="3"><w:abstractNumId w:val="7"/></w:num></w:numbering>`;

const read = (body: string, more: Partial<WordParts> = {}): WordReading =>
  readDocx({ document: parseXml(`<w:document><w:body>${body}</w:body></w:document>`), styles: parseXml(STYLES), numbering: parseXml(NUMBERING), footnotes: null, endnotes: null, relationships: parseXml('<Relationships><Relationship Id="r1" Target="media/a.png"/><Relationship Id="r2" Target="media/b.png"/></Relationships>'), core: null, ...more });

const run = (text: string, look = '') => `<w:r><w:rPr>${look}</w:rPr><w:t>${text}</w:t></w:r>`;
const para = (inner: string, pPr = '') => `<w:p><w:pPr>${pPr}</w:pPr>${inner.startsWith('<') ? inner : run(inner)}</w:p>`;
const styled = (style: string, text: string) => para(text, `<w:pStyle w:val="${style}"/>`);
const picture = (id: string, alt = '') => para(`<w:r><w:drawing><wp:inline><wp:extent cx="400" cy="200"/><wp:docPr descr="${alt}"/><a:graphic><pic:blipFill><a:blip r:embed="${id}"/></pic:blipFill></a:graphic></wp:inline></w:drawing></w:r>`);
const table = (rows: string[][]) => `<w:tbl>${rows.map((r) => `<w:tr>${r.map((c) => `<w:tc>${para(c)}</w:tc>`).join('')}</w:tr>`).join('')}</w:tbl>`;
const mr = (t: string) => `<m:r><m:t>${t}</m:t></m:r>`;
const sup = (t: string) => run(t, '<w:vertAlign w:val="superscript"/>');
const sub = (t: string) => run(t, '<w:vertAlign w:val="subscript"/>');
const outline = (r: WordReading) => r.doc.blocks.map((b) => `${b.kind}${b.kind === 'heading' ? b.level : ''}: ${b.tex ?? b.text}`);
const LONG = 'Lipids move sideways in the membrane, and how fast they do so depends on their neighbours. '.repeat(4).trim();

test('headings, lists and the title come from Word styles', () => {
  const r = read(
    styled('Title', 'Crowded membranes') + styled('H1', 'Methods') + styled('H2', 'Setup') +
      para('Mix.', '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="3"/></w:numPr>') +
      para('Gently.', '<w:numPr><w:ilvl w:val="1"/><w:numId w:val="3"/></w:numPr>') +
      para('Wait.', '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="3"/></w:numPr>'),
  );
  assert.equal(r.doc.title, 'Crowded membranes');
  assert.deepEqual(outline(r), ['heading1: Crowded membranes', 'heading1: Methods', 'heading2: Setup', 'prose: 1. Mix.', 'prose: (a) Gently.', 'prose: 2. Wait.']);
});

test('headings set by hand are found by their type', () => {
  const by = (size: number, text: string) => para(run(text, `<w:b/><w:sz w:val="${size}"/>`));
  const r = read(by(17, 'A SHORT REVIEW') + by(40, 'Crowded membranes') + para(LONG) + by(30, 'Why lipids move') + para(LONG) + by(24, 'Slowly') + para(LONG));
  assert.deepEqual(outline(r).filter((l) => !l.includes(LONG)), ['heading1: Crowded membranes', 'prose: A SHORT REVIEW', 'heading1: Why lipids move', 'heading2: Slowly']);
});

test('a first line that only looks like a title is the title, and the names under it are the authors', () => {
  const bold = (text: string, pPr = '') => para(run(text, '<w:b/>'), pPr);
  const centred = '<w:jc w:val="center"/>';
  const names = para(`${run('Ada Example')}${sup('1,*')}${run(', Bo Sample')}${sup('2')}${run(' and Cy de Test')}${sup('1')}`);
  const head = (r: WordReading) => [r.doc.title, r.doc.authors];
  const rest = bold('Introduction') + para(LONG) + bold('Methods') + para(LONG);
  assert.deepEqual(head(read(bold('Notes on the bending of membranes') + names + rest)), ['Notes on the bending of membranes', 'Ada Example, Bo Sample, Cy de Test']);
  assert.deepEqual(outline(read(bold('Notes on bending') + names + rest)).map((l) => l.slice(0, 26)), ['heading1: Notes on bending', 'heading1: Introduction', `prose: ${LONG.slice(0, 19)}`, 'heading1: Methods', `prose: ${LONG.slice(0, 19)}`]);
  assert.deepEqual(head(read(para('Notes on the bending of membranes', centred) + para('by Ada B. Example') + rest)), ['Notes on the bending of membranes', 'Ada B. Example']);
  assert.deepEqual(head(read(bold('Notes on the bending of membranes') + para(LONG))), ['Notes on the bending of membranes', '']);
  // A subtitle is no author, and a document can go straight to its first section
  assert.deepEqual(head(read(bold('Notes on bending') + para('Second Draft') + rest)), ['Notes on bending', '']);
  assert.deepEqual(head(read(rest)), ['', '']);
  assert.deepEqual(head(read(bold('What we found') + para('It bends.') + rest)), ['', '']);
});

test('raised and lowered text keeps its meaning', () => {
  const r = read(para(`${run('H')}${sub('2')}${run('O at 10')}${sup('5')}${run(' s')}${sup('-1')}${run(' and k')}${sub('B')}${run('T, as known.')}${sup('12, 13')}`));
  assert.equal(r.doc.blocks[0].text, 'H₂O at 10⁵ s⁻¹ and $k_{B}$T, as known.^12,13');
});

test('equations become TeX, with their numbers', () => {
  const fraction = `<m:oMath>${mr('D=')}<m:f><m:num><m:sSub><m:e>${mr('k')}</m:e><m:sub>${mr('B')}</m:sub></m:sSub>${mr('T')}</m:num><m:den>${mr('ζ')}</m:den></m:f></m:oMath>`;
  const r = read(para(`${fraction}${run('(3)')}`) + para(`${run('Here ')}<m:oMath>${mr('ζ')}</m:oMath>${run(' is the drag.')}`));
  assert.deepEqual(outline(r), ['equation: D=\\frac{k_{B}T}{\\zeta}', 'prose: Here $\\zeta$ is the drag.']);
  assert.equal(r.doc.blocks[0].label, 'Equation (3)');
  assert.equal(buildScript(r.doc, { skipBackMatter: true }).segments[0].spokenText, 'D equals k sub B T over zeta.');
});

test('figures and tables get their captions, also when panels are stored apart', () => {
  const r = read(
    picture('r1') + picture('r2') + styled('Caption', 'Figure 1. Two panels.') +
      styled('Caption', 'Table 1. Constants.') + table([['Lipid', 'D'], ['DOPC', '9.0']]) +
      picture('r1', 'A vesicle') + para('Table 1 shows that they differ.'),
  );
  assert.deepEqual(outline(r), ['figure: Figure 1. Two panels.', 'table: Table 1. Constants.', 'figure: A vesicle', 'prose: Table 1 shows that they differ.']);
  const [figure, grid] = r.doc.blocks.map((b) => r.pictures.get(b));
  assert.deepEqual(figure?.kind === 'images' && figure.rows.map((row) => row.map((p) => p.file)), [['word/media/a.png'], ['word/media/b.png']]);
  assert.equal(grid?.kind === 'table' && grid.table.rows[1].cells[1].cell.lines[0][0].text, '9.0');
});

test('a box around paragraphs is read as text', () => {
  const r = read(para(LONG) + table([[LONG]]));
  assert.deepEqual(r.doc.blocks.map((b) => b.kind), ['prose', 'prose']);
});

test('footnotes follow their paragraph; deleted and hidden text and field codes are left out', () => {
  const r = read(
    para(`${run('Kept')}<w:r><w:footnoteReference w:id="2"/></w:r><w:del><w:r><w:delText> gone</w:delText></w:r></w:del>${run(' secret', '<w:vanish/>')}` +
      '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:t>CODE</w:t></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t> result</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>'),
    { footnotes: parseXml(`<w:footnotes><w:footnote w:id="2">${para('A note.')}</w:footnote></w:footnotes>`) },
  );
  assert.deepEqual(r.doc.blocks.map((b) => [b.kind, b.text, b.label]), [['prose', 'Kept^1 result', undefined], ['footnote', 'A note.', '1']]);
  assert.equal(r.doc.audit.unaccounted, 0);
});

test('a run in the Symbol font holds signs, and what the font lacks stays as it is', () => {
  const sign = (code: string) => `<w:r><w:sym w:font="Symbol" w:char="${code}"/></w:r>`;
  const r = read(para(`${run('A ')}${sign('F0DE')}${run(' B ')}${sign('F0C8')}${run(' ')}${run('Dé\u00a0§', '<w:rFonts w:ascii="Symbol" w:hAnsi="Symbol"/>')}`));
  assert.equal(r.doc.blocks[0].text, 'A ⇒ B ∪ Δé §');
});

test('references are listed and acknowledgements marked', () => {
  const r = read(styled('H1', 'Results') + para(LONG) + styled('H1', 'Acknowledgements') + para('Thanks.') + styled('H1', 'References') + para('Doe, J. (2010).'));
  assert.deepEqual(r.doc.references, ['Doe, J. (2010).']);
  assert.deepEqual(r.doc.blocks.filter((b) => b.isBackMatter).map((b) => b.text), ['Acknowledgements', 'Thanks.']);
  assert.deepEqual(read(styled('H1', 'References and Notes') + para('Doe, J. (2010).')).doc.references, ['Doe, J. (2010).']);
});

test('a zip archive is unpacked, and other files are refused', async () => {
  const name = Buffer.from('word/document.xml');
  const data = deflateRawSync(Buffer.from('<w:document><w:body/></w:document>'));
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(name.length, 26);
  const entry = Buffer.alloc(46);
  entry.writeUInt32LE(0x02014b50, 0);
  entry.writeUInt16LE(8, 10);
  entry.writeUInt32LE(data.length, 20);
  entry.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(30 + name.length + data.length, 16);
  const zip = openZip(new Uint8Array(Buffer.concat([local, name, data, entry, name, end])));
  assert.ok(zip && (await openWordParts(zip, parseXml)));
  assert.equal(openZip(new Uint8Array(Buffer.from([0xd0, 0xcf, 0x11, 0xe0]))), null);
});
