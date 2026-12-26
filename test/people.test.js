// Telling apart people who share a name. All of them are made up.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanName, fitsName, groupPeople, isBy, joinLeftovers, placeIn, readWanted, sameName, samePlace, splitName } from '../server/people.js';

const who = (given, family, more = {}) => ({ given, family, orcid: undefined, place: '', ...more });
const ORCID = '0000-0001-2345-678X';
const paperBy = (author, others = []) => ({ author, authors: [author, ...others], title: 'x', venue: '', publishedOn: '2026-01-01' });

test('initials fit a name, another given name does not', () => {
  assert.ok(sameName(who('A. B.', 'Muster'), who('Anna-Berta', 'Muster')));
  assert.ok(sameName(who('José', 'Müster'), who('Jose', 'Muster')));
  assert.ok(!sameName(who('Anna', 'Muster'), who('Arno', 'Muster')));
  assert.ok(!sameName(who('Anna', 'Muster'), who('Anna', 'Von Muster')));
});

test('a university is found in an address, and known again in another spelling of it', () => {
  assert.equal(placeIn('Department of Chemistry, University of Musterstadt─Nord, Musterstadt, MU 53706'), 'University of Musterstadt-Nord');
  assert.equal(placeIn('Institute of Chemistry, Academy of Musterland, Nordheim'), 'Academy of Musterland');
  assert.ok(samePlace('University of Musterstadt', 'Musterstadt University, 12345 Musterstadt'));
  assert.ok(!samePlace('University of Musterstadt', 'University of Elsewhere'));
  assert.ok(!samePlace('Department of Chemistry', 'Department of Chemistry, University of Elsewhere'));
});

test('of a name that others have too, a paper counts by the iD, the place or the company', () => {
  const person = { given: 'Yan', family: 'Li', orcid: ORCID, place: 'University of Musterstadt', with: ['anna muster', 'bert beispiel'] };
  const strangers = [who('Carl', 'Fremd'), who('Dora', 'Fremd'), who('Emil', 'Fremd')];
  assert.ok(!isBy(person, [who('Yan', 'Li'), ...strangers]), 'the name alone is not enough');
  assert.ok(isBy(person, [who('Yan', 'Li', { orcid: ORCID }), ...strangers]));
  assert.ok(isBy(person, [who('Yan', 'Li', { place: 'Musterstadt University' }), ...strangers]));
  assert.ok(isBy(person, [who('Y.', 'Li'), who('Anna', 'Muster'), who('Bert', 'Beispiel'), ...strangers]));
  assert.ok(!isBy(person, [who('Yan', 'Li'), who('Anna', 'Muster'), ...strangers]), 'one shared name in a long list is a coincidence');
  assert.ok(!isBy(person, [who('Yan', 'Li', { orcid: '0000-0002-0000-0000', place: 'Musterstadt University' })]), 'another iD is another person');
  assert.ok(isBy({ ...person, orcid: undefined, place: undefined, with: [], alone: true }, [who('Yan', 'Li'), ...strangers]));
});

test('papers of one name become one heap for each person', () => {
  const [north, south] = ['University of Nordheim', 'University of Suedheim'].map((place) => who('Yan', 'Li', { place }));
  const heaps = joinLeftovers(groupPeople([paperBy(north, [who('Anna', 'Muster')]), paperBy(south), paperBy(north), paperBy(who('Yan', 'Li'), [who('Anna', 'Muster')])]));
  assert.deepEqual(heaps.map((h) => h.entries.length).sort(), [1, 3]);
  assert.ok(heaps.every((h) => !h.alone));
});

test('a name with one person behind it takes papers that show no place', () => {
  const papers = [...Array.from({ length: 9 }, () => paperBy(who('Anna', 'Muster', { place: 'University of Nordheim' }))), paperBy(who('Anna C.', 'Muster'))];
  const heaps = joinLeftovers(groupPeople(papers));
  assert.deepEqual(heaps.map((h) => [h.entries.length, h.alone]), [[10, true]]);
});

test('what is typed can be a name, a name with a place, or an iD', () => {
  assert.deepEqual(readWanted('Yan Li'), { name: 'Yan Li' });
  assert.deepEqual(readWanted('Yan Li, Nordheim, Germany'), { name: 'Yan Li', place: 'Nordheim Germany' });
  assert.deepEqual(readWanted('Muster, Anna'), { name: 'Muster', place: 'Anna', or: { name: 'Anna Muster' } });
  assert.deepEqual(readWanted(`https://orcid.org/${ORCID.toLowerCase()}`), { orcid: ORCID });
  assert.equal(readWanted(' , '), null);
  assert.equal(cleanName('Li" OR (AUTH:"x'), 'Li OR AUTH x');
});

test('a name with a family name of several words is read whole', () => {
  assert.deepEqual(splitName('Anna C. Van Muster', 'Van Muster'), { given: 'Anna C.', family: 'Van Muster' });
  for (const typed of ['Anna Van Muster', 'Van Muster', 'A Van Muster']) assert.ok(fitsName(typed, who('Anna C.', 'Van Muster')), typed);
  assert.ok(!fitsName('Anna Muster-Mann', who('Anna C.', 'Van Muster')));
});
