import { test } from 'node:test';
import assert from 'node:assert/strict';

import { build, DEFAULT_PUBLIC_BASE_URL as BASE } from '../src/app.js';
import { assertEnvelope } from './published.js';
import { readCsv } from './csv-parse.js';

/**
 * `include=reference` on authorities (reference-enrichment, csv-output), driven
 * with a fake postgres that serves the authority heads, the codec lookup of their
 * references' labels, and the references route's own head reads. Every JSON
 * response is validated against the published `Authority`, whose `ReferenceLink`
 * describes the link with and without the include.
 */

const AUTHORITY_ROWS = [
  { permid: 'AUT-1-00', payload: { citation: 'Green 1974', descriptors: ['Green'], year: '1974', publishedInReference: true }, reference_id: '7' },
  { permid: 'AUT-2-00', payload: { citation: 'authority unknown', descriptors: [], publishedInReference: false }, reference_id: '9' },
  { permid: 'AUT-3-00', payload: { citation: 'Smith 1901', descriptors: ['Smith'], publishedInReference: false }, reference_id: '12' },
  { permid: 'AUT-4-00', payload: { citation: 'Green 1975', descriptors: ['Green'], publishedInReference: true }, reference_id: '7' },
];
// The codec lookup: refs.id → permid and title; ref 12 is soft-removed.
const REFS_ROWS = [
  { k: '7', v: 'REF-7-00', l0: 'Fossil leaves', removed: false },
  { k: '9', v: 'REF-9-00', l0: null, removed: false },
  { k: '12', v: 'REF-12-00', l0: 'Withdrawn', removed: true },
];
// The references route's heads, as its repository reads them.
const REFERENCE_HEADS = [
  {
    permid: 'REF-7-00',
    payload: {
      publicationType: 'journal article',
      title: 'Fossil leaves',
      authors: [{ familyName: 'Green', givenName: 'A' }, { familyName: 'Lee' }],
      publicationYear: '1974',
      journalTitle: 'Palaeontology',
      legacyIDs: { oldpbdbID: '70' },
    },
  },
  { permid: 'REF-9-00', payload: { publicationType: 'other', publicationYear: '1990' } },
];

// The references list's record: no `legacyIDs`, which no fill asks for (legacy-ids.js).
const FULL_7 = {
  permid: 'REF-7-00',
  title: 'Fossil leaves',
  publicationType: 'journal article',
  authors: [{ familyName: 'Green', givenName: 'A' }, { familyName: 'Lee' }],
  publicationYear: '1974',
  journalTitle: 'Palaeontology',
  href: `${BASE}/api/v1/references/REF-7-00`,
};
const FULL_9 = { permid: 'REF-9-00', publicationType: 'other', publicationYear: '1990', href: `${BASE}/api/v1/references/REF-9-00` };
const STUB_7 = { permid: 'REF-7-00', title: 'Fossil leaves', href: `${BASE}/api/v1/references/REF-7-00` };
const STUB_9 = { permid: 'REF-9-00', href: `${BASE}/api/v1/references/REF-9-00` };

function fakePg() {
  const calls = [];
  const limited = (rows, text, values) => {
    const ids = text.match(/permid = ANY\(\$(\d)\)/);
    let out = ids ? rows.filter((r) => values[Number(ids[1]) - 1].includes(r.permid)) : rows;
    if (text.includes('WHERE permid = $1')) out = rows.filter((r) => r.permid === values[0]);
    const limit = text.match(/LIMIT \$(\d)/);
    return limit ? out.slice(0, values[Number(limit[1]) - 1]) : out;
  };
  return {
    calls,
    query: async (text, values) => {
      calls.push({ text, values });
      if (text.includes('"reference" AS payload FROM "refs"')) return { rows: limited(REFERENCE_HEADS, text, values) };
      if (text.includes('FROM "refs"')) return { rows: REFS_ROWS.filter((r) => values[0].includes(r.k)) };
      return { rows: limited(AUTHORITY_ROWS, text, values) };
    },
  };
}

/** The references head reads a request made (the fill), as opposed to the label lookup. */
const fills = (pg) => pg.calls.filter((c) => c.text.includes('"reference" AS payload FROM "refs"'));

async function get(app, url, headers) {
  return app.inject({ method: 'GET', url, headers });
}

test('the list carries the stub by default and the full reference with include=reference', async (t) => {
  const pg = fakePg();
  const app = build({ pg });
  t.after(() => app.close());

  const plain = (await get(app, '/api/v1/authorities')).json();
  assertEnvelope('list', 'Authority', plain);
  assert.deepEqual(plain.data.map((d) => d.reference), [STUB_7, STUB_9, null, STUB_7]);
  assert.equal(fills(pg).length, 0, 'no include, no fill');

  const included = (await get(app, '/api/v1/authorities?include=reference')).json();
  assertEnvelope('list', 'Authority', included);
  assert.deepEqual(included.data.map((d) => d.reference), [FULL_7, FULL_9, null, FULL_7]);
  // The target's field order: permid, then title, as on the references route.
  assert.deepEqual(Object.keys(included.data[0].reference).slice(0, 3), ['permid', 'title', 'publicationType']);
  // One read for the page's distinct references, with an explicit limit.
  const [fill] = fills(pg);
  assert.equal(fills(pg).length, 1);
  assert.deepEqual([...fill.values[0]].sort(), ['REF-7-00', 'REF-9-00']);
  assert.equal(fill.values.at(-1), 3, 'limit 2, plus one');

  const ids = (await get(app, '/api/v1/authorities?ids=AUT-1-00,AUT-2-00&include=reference')).json();
  assertEnvelope('list', 'Authority', ids);
  assert.deepEqual(ids.data.map((d) => d.reference), [FULL_7, FULL_9]);
  const idsPlain = (await get(app, '/api/v1/authorities?ids=AUT-1-00')).json();
  assert.deepEqual(idsPlain.data[0].reference, STUB_7);
});

test('the single read fills the reference by default, and include=reference changes nothing', async (t) => {
  const app = build({ pg: fakePg() });
  t.after(() => app.close());

  const plain = (await get(app, '/api/v1/authorities/AUT-1-00')).json();
  const included = (await get(app, '/api/v1/authorities/AUT-1-00?include=reference')).json();
  assertEnvelope('single', 'Authority', plain);
  assert.deepEqual(plain.data.reference, FULL_7);
  assert.deepEqual(included.data, plain.data);

  // An untitled reference has no title key, filled or not; a removed one is null.
  assert.deepEqual((await get(app, '/api/v1/authorities/AUT-2-00')).json().data.reference, FULL_9);
  assert.equal((await get(app, '/api/v1/authorities/AUT-3-00')).json().data.reference, null);
});

test('a single read equals the ids read with include=reference', async (t) => {
  const app = build({ pg: fakePg() });
  t.after(() => app.close());

  for (const permid of ['AUT-1-00', 'AUT-2-00', 'AUT-3-00']) {
    const single = (await get(app, `/api/v1/authorities/${permid}`)).json();
    const list = (await get(app, `/api/v1/authorities?ids=${permid}&include=reference`)).json();
    assert.deepEqual(list.data, [single.data], permid);
  }
});

test('an unknown include name is a 400 on the list and the single read', async (t) => {
  const app = build({ pg: fakePg() });
  t.after(() => app.close());

  for (const url of ['/api/v1/authorities?include=containingTaxa', '/api/v1/authorities/AUT-1-00?include=reference,taxa']) {
    const res = await get(app, url);
    assert.equal(res.statusCode, 400, url);
    assert.match(res.json().error.message, /^`include` has an unknown name `\w+`; this route accepts: `reference`, `legacyIDs`$/);
  }
});

test('with no database, include=reference is accepted and the stub link is unfilled', async (t) => {
  const app = build();
  t.after(() => app.close());

  for (const url of ['/api/v1/authorities?include=reference', '/api/v1/authorities/AUT-1-00?include=reference', '/api/v1/authorities/AUT-1-00']) {
    const res = await get(app, url);
    assert.equal(res.statusCode, 200, url);
    const [item] = [res.json().data].flat();
    assert.deepEqual(item.reference, { permid: 'ref-00000000', title: 'Stub reference', href: `${BASE}/api/v1/references/ref-00000000` }, url);
  }
});

const CSV = { accept: 'text/csv' };

test('CSV with include=reference has the reference columns; the header depends on the include set only', async (t) => {
  const app = build({ pg: fakePg() });
  t.after(() => app.close());

  const plain = readCsv((await get(app, '/api/v1/authorities?limit=5', CSV)).body);
  const res = await get(app, '/api/v1/authorities?limit=5&include=reference', CSV);
  assert.equal(res.statusCode, 200);
  const included = readCsv(res.body);
  const empty = readCsv((await get(app, '/api/v1/authorities?ids=AUT-99-00&include=reference', CSV)).body);

  assert.deepEqual(empty.header, included.header, 'an empty page has the same header');
  assert.notDeepEqual(plain.header, included.header);
  assert.deepEqual(plain.header.slice(2, 4), ['reference.permid', 'reference.title']);
  assert.deepEqual(included.header.slice(2, 7), [
    'reference.permid', 'reference.title', 'reference.publicationType', 'reference.authors.familyName',
    'reference.authors.givenName',
  ]);
  assert.equal(included.header.some((name) => name.includes('legacyIDs')), false);
  assert.equal(included.header.includes('reference.href'), false);

  const [first] = included.records;
  assert.equal(first['reference.authors.familyName'], 'Green|Lee');
  assert.equal(first['reference.authors.givenName'], 'A|');
  assert.equal(first['reference.journalTitle'], 'Palaeontology');
  assert.equal(first.citation, 'Green 1974');

  // The whole result, streamed, fills each batch too.
  const whole = readCsv((await get(app, '/api/v1/authorities?include=reference', CSV)).body);
  assert.deepEqual(whole.records.map((r) => r['reference.publicationYear']), ['1974', '1990', '', '1974']);
});

test('an include that does not flatten is still refused in CSV', async (t) => {
  const app = build();
  t.after(() => app.close());

  const res = await get(app, '/api/v1/taxa?include=containingTaxa', CSV);
  assert.equal(res.statusCode, 400);
  assert.equal(res.json().error.message, '`include=containingTaxa` is not available as text/csv');
});

test('a filled reference carries no citedBy, in JSON or CSV, and no count query runs', async (t) => {
  const pg = fakePg();
  const app = build({ pg });
  t.after(() => app.close());

  const single = (await app.inject({ method: 'GET', url: '/api/v1/authorities/AUT-1-00' })).json();
  const list = (await app.inject({ method: 'GET', url: '/api/v1/authorities?include=reference' })).json();
  for (const reference of [single.data.reference, ...list.data.map((record) => record.reference)]) {
    assert.equal('citedBy' in (reference ?? {}), false);
  }
  const csv = await app.inject({
    method: 'GET',
    url: '/api/v1/authorities?include=reference',
    headers: { accept: 'text/csv' },
  });
  assert.equal(readCsv(csv.body).header.some((column) => column.includes('citedBy')), false);
  assert.equal(pg.calls.some((c) => c.text.includes('count(*)')), false);
});
