import { test } from 'node:test';
import assert from 'node:assert/strict';

import { build, DEFAULT_PUBLIC_BASE_URL as BASE } from '../src/app.js';
import { assertEnvelope } from './published.js';
import { readCsv } from './csv-parse.js';

/**
 * `include=primaryReference` and `include=additionalReferences` on collections
 * and schemas (reference-enrichment, csv-output; collection-schema-include-references),
 * driven with a fake postgres that serves the heads, their child rows, the codec
 * lookup of the references' labels, the references route's own head reads and the
 * schema tree. Every JSON response is validated against the published `Collection`
 * or `Schema`.
 */

const place = { toponym: { administrativeArea: { admin0: 'US', admin1: 'US-MT' } }, scale: 'outcrop' };

//   COL-1: primary ref 15; child rows citing ref 7 and untitled ref 9
//   COL-2: primary ref 9, no child rows
//   COL-3: a removed primary (ref 12), and a removed child row beside ref 7
const COLLECTION_ROWS = [
  { id: '101', permid: 'COL-1-00', payload: { name: 'Alpha', location: place }, location: null, reference_id: '15' },
  { id: '102', permid: 'COL-2-00', payload: { name: 'Beta', location: place }, location: null, reference_id: '9' },
  { id: '103', permid: 'COL-3-00', payload: { name: 'Gamma', location: place }, location: null, reference_id: '12' },
];
const COLLECTION_CHILD_ROWS = [
  { parent: '101', id: '30', reference_id: '7' },
  { parent: '101', id: '31', reference_id: '9' },
  { parent: '103', id: '40', reference_id: '7' },
  { parent: '103', id: '41', reference_id: '12' },
];
const SCHEMA_ROWS = [
  { id: '4', permid: 'SCH-1-00', payload: { title: 'Leaves', year: '2023' }, reference_id: '15' },
  { id: '5', permid: 'SCH-2-00', payload: { title: 'Stems', year: '2024' }, reference_id: '9' },
];
const SCHEMA_CHILD_ROWS = [
  { parent: '4', id: '1', reference_id: '7' },
  { parent: '4', id: '2', reference_id: '9' },
];
// The codec lookup: refs.id → permid and title; ref 12 is soft-removed.
const REFS_ROWS = [
  { k: '7', v: 'REF-7-00', l0: 'Fossil leaves', removed: false },
  { k: '9', v: 'REF-9-00', l0: null, removed: false },
  { k: '12', v: 'REF-12-00', l0: 'Withdrawn', removed: true },
  { k: '15', v: 'REF-15-00', l0: 'Leaf margins', removed: false },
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
      legacyIDs: { oldpbdbID: '70' },
    },
  },
  { permid: 'REF-9-00', payload: { publicationType: 'other', authors: [{ familyName: 'Smith' }], publicationYear: '1990' } },
  {
    permid: 'REF-15-00',
    payload: {
      publicationType: 'journal article',
      title: 'Leaf margins',
      authors: [{ familyName: 'Hall', givenName: 'B' }],
      publicationYear: '1980',
      legacyIDs: { oldpbdbID: '150' },
    },
  },
];

const href = (permid) => `${BASE}/api/v1/references/${permid}`;
// The references list's records: no `legacyIDs`, which no fill asks for (legacy-ids.js).
const FULL_7 = {
  permid: 'REF-7-00',
  title: 'Fossil leaves',
  publicationType: 'journal article',
  authors: [{ familyName: 'Green', givenName: 'A' }, { familyName: 'Lee' }],
  publicationYear: '1974',
  href: href('REF-7-00'),
};
const FULL_9 = { permid: 'REF-9-00', publicationType: 'other', authors: [{ familyName: 'Smith' }], publicationYear: '1990', href: href('REF-9-00') };
const FULL_15 = {
  permid: 'REF-15-00',
  title: 'Leaf margins',
  publicationType: 'journal article',
  authors: [{ familyName: 'Hall', givenName: 'B' }],
  publicationYear: '1980',
  href: href('REF-15-00'),
};
const STUB_15 = { permid: 'REF-15-00', title: 'Leaf margins', href: href('REF-15-00') };
const STUB_7 = { permid: 'REF-7-00', title: 'Fossil leaves', href: href('REF-7-00') };
const STUB_9 = { permid: 'REF-9-00', href: href('REF-9-00') };

const FILL = '"reference" AS payload FROM "refs"';

function fakePg() {
  const calls = [];
  const limited = (rows, text, values) => {
    const ids = text.match(/permid = ANY\(\$(\d)\)/);
    let out = ids ? rows.filter((r) => values[Number(ids[1]) - 1].includes(r.permid)) : rows;
    if (text.includes('WHERE permid = $1')) out = rows.filter((r) => r.permid === values[0]);
    const limit = text.match(/LIMIT \$(\d)/);
    return limit ? out.slice(0, values[Number(limit[1]) - 1]) : out;
  };
  const children = (rows, values) => rows.filter((r) => values[0].includes(r.parent));
  return {
    calls,
    query: async (text, values) => {
      calls.push({ text, values });
      if (text.includes('WITH RECURSIVE')) return { rows: [{ characters: [], states: [] }] };
      if (text.includes(FILL)) return { rows: limited(REFERENCE_HEADS, text, values) };
      if (text.includes('FROM "refs"')) return { rows: REFS_ROWS.filter((r) => values[0].includes(r.k)) };
      if (text.includes('FROM "additional_collection_refs"')) return { rows: children(COLLECTION_CHILD_ROWS, values) };
      if (text.includes('FROM "additional_schema_refs"')) return { rows: children(SCHEMA_CHILD_ROWS, values) };
      if (text.includes('FROM "schemas"')) return { rows: limited(SCHEMA_ROWS, text, values) };
      return { rows: limited(COLLECTION_ROWS, text, values) };
    },
  };
}

const fills = (pg) => pg.calls.filter((c) => c.text.includes(FILL));
const get = (app, url, headers) => app.inject({ method: 'GET', url, headers });
const without = (obj, keys) => Object.fromEntries(Object.entries(obj).filter(([k]) => !keys.includes(k)));

test('the collections list carries stubs by default, and each include fills only its field', async (t) => {
  const pg = fakePg();
  const app = build({ pg });
  t.after(() => app.close());

  const plain = (await get(app, '/api/v1/collections')).json();
  assertEnvelope('list', 'Collection', plain);
  assert.deepEqual(plain.data.map((d) => d.primaryReference), [STUB_15, STUB_9, null]);
  assert.deepEqual(plain.data.map((d) => d.additionalReferences), [[STUB_7, STUB_9], [], [STUB_7]]);
  assert.equal(fills(pg).length, 0, 'no include, no fill');

  const primary = (await get(app, '/api/v1/collections?include=primaryReference')).json();
  assertEnvelope('list', 'Collection', primary);
  assert.deepEqual(primary.data.map((d) => d.primaryReference), [FULL_15, FULL_9, null]);
  assert.deepEqual(primary.data.map((d) => d.additionalReferences), [[STUB_7, STUB_9], [], [STUB_7]]);

  const additional = (await get(app, '/api/v1/collections?include=additionalReferences')).json();
  assertEnvelope('list', 'Collection', additional);
  assert.deepEqual(additional.data.map((d) => d.primaryReference), [STUB_15, STUB_9, null]);
  // Same items, order and length; the removed one still omitted.
  assert.deepEqual(additional.data.map((d) => d.additionalReferences), [[FULL_7, FULL_9], [], [FULL_7]]);
});

test('both includes are filled by one read of the page\'s distinct references', async (t) => {
  const pg = fakePg();
  const app = build({ pg });
  t.after(() => app.close());

  const both = (await get(app, '/api/v1/collections?include=primaryReference,additionalReferences')).json();
  assertEnvelope('list', 'Collection', both);
  assert.deepEqual(both.data[0].primaryReference, FULL_15);
  assert.deepEqual(both.data[0].additionalReferences, [FULL_7, FULL_9]);
  assert.equal(fills(pg).length, 1);
  const [fill] = fills(pg);
  // REF-9-00 is COL-1's additional reference and COL-2's primary; read once.
  assert.deepEqual([...fill.values[0]].sort(), ['REF-15-00', 'REF-7-00', 'REF-9-00']);
  assert.equal(fill.values.at(-1), 4, 'limit 3, plus one');
});

test('the collection single read fills the primary by default, and equals the ids read with it', async (t) => {
  const app = build({ pg: fakePg() });
  t.after(() => app.close());

  const plain = (await get(app, '/api/v1/collections/COL-1-00')).json();
  const asked = (await get(app, '/api/v1/collections/COL-1-00?include=primaryReference')).json();
  assertEnvelope('single', 'Collection', plain);
  assert.deepEqual(plain.data.primaryReference, FULL_15);
  assert.deepEqual(plain.data.additionalReferences, [STUB_7, STUB_9], 'additional references are opt-in');
  assert.deepEqual(asked.data, plain.data, 'asking for a default changes nothing');

  const both = (await get(app, '/api/v1/collections/COL-1-00?include=additionalReferences')).json();
  assert.deepEqual(both.data.additionalReferences, [FULL_7, FULL_9]);

  for (const permid of ['COL-1-00', 'COL-2-00', 'COL-3-00']) {
    const single = (await get(app, `/api/v1/collections/${permid}`)).json();
    const list = (await get(app, `/api/v1/collections?ids=${permid}&include=primaryReference`)).json();
    assert.deepEqual(list.data, [single.data], permid);
  }
  assert.equal((await get(app, '/api/v1/collections/COL-3-00')).json().data.primaryReference, null, 'a removed primary');
});

test('schemas: the list fills on request; the single read fills the primary and keeps its tree', async (t) => {
  const app = build({ pg: fakePg() });
  t.after(() => app.close());

  const plain = (await get(app, '/api/v1/schemas')).json();
  assertEnvelope('list', 'Schema', plain);
  assert.deepEqual(plain.data.map((d) => d.primaryReference), [STUB_15, STUB_9]);

  const both = (await get(app, '/api/v1/schemas?include=primaryReference,additionalReferences')).json();
  assertEnvelope('list', 'Schema', both);
  assert.deepEqual(both.data.map((d) => d.primaryReference), [FULL_15, FULL_9]);
  assert.deepEqual(both.data[0].additionalReferences, [FULL_7, FULL_9]);

  const single = (await get(app, '/api/v1/schemas/SCH-1-00')).json();
  assertEnvelope('single', 'Schema', single);
  assert.deepEqual(single.data.primaryReference, FULL_15);
  assert.deepEqual(single.data.additionalReferences, [STUB_7, STUB_9]);
  assert.deepEqual(single.data.characters, []);
  const [item] = (await get(app, '/api/v1/schemas?ids=SCH-1-00&include=primaryReference')).json().data;
  assert.deepEqual(without(single.data, ['characters']), item, 'the schema part is the ids read under the same include set');

  const asked = (await get(app, '/api/v1/schemas/SCH-1-00?include=primaryReference,additionalReferences')).json();
  assert.deepEqual(asked.data.additionalReferences, [FULL_7, FULL_9]);
});

test('with no database, the reference includes are accepted and the stub links are unfilled', async (t) => {
  const app = build();
  t.after(() => app.close());

  const stub = { permid: 'ref-00000000', title: 'Stub reference', href: href('ref-00000000') };
  for (const group of ['collections', 'schemas']) {
    for (const url of [`/api/v1/${group}?include=primaryReference,additionalReferences`, `/api/v1/${group}/X?include=additionalReferences`]) {
      const res = await get(app, url);
      assert.equal(res.statusCode, 200, url);
      const [item] = [res.json().data].flat();
      assert.deepEqual(item.primaryReference, stub, url);
    }
  }
});

const CSV = { accept: 'text/csv' };

test('collections CSV: each include set has its own header, the same for an empty page', async (t) => {
  const app = build({ pg: fakePg() });
  t.after(() => app.close());

  const headers = {};
  for (const include of ['', 'primaryReference', 'additionalReferences', 'primaryReference,additionalReferences']) {
    const query = include ? `&include=${include}` : '';
    const res = await get(app, `/api/v1/collections?limit=5${query}`, CSV);
    assert.equal(res.statusCode, 200, include);
    headers[include] = readCsv(res.body).header;
    const empty = readCsv((await get(app, `/api/v1/collections?ids=COL-99-00${query}`, CSV)).body);
    assert.deepEqual(empty.header, headers[include], `an empty page has the same header: ${include}`);
  }
  assert.equal(new Set(Object.values(headers).map((h) => h.join())).size, 4, 'four include sets, four headers');

  const refCols = (header, field) => header.filter((name) => name.startsWith(`${field}.`));
  assert.deepEqual(refCols(headers[''], 'primaryReference'), ['primaryReference.permid', 'primaryReference.title']);
  assert.deepEqual(refCols(headers[''], 'additionalReferences'), ['additionalReferences.permid']);
  assert.deepEqual(refCols(headers.primaryReference, 'primaryReference').slice(0, 5), [
    'primaryReference.permid', 'primaryReference.title', 'primaryReference.publicationType',
    'primaryReference.authors.familyName', 'primaryReference.authors.givenName',
  ]);
  assert.deepEqual(refCols(headers.primaryReference, 'additionalReferences'), ['additionalReferences.permid']);
  assert.deepEqual(refCols(headers.additionalReferences, 'additionalReferences').slice(0, 4), [
    'additionalReferences.permid', 'additionalReferences.title', 'additionalReferences.publicationType',
    'additionalReferences.authors.familyName',
  ]);
  for (const header of Object.values(headers)) assert.equal(header.some((name) => name.endsWith('.href')), false);
});

test('collections CSV with both includes: | across references, ; across one reference\'s authors', async (t) => {
  const app = build({ pg: fakePg() });
  t.after(() => app.close());

  const { records } = readCsv(
    (await get(app, '/api/v1/collections?include=primaryReference,additionalReferences', CSV)).body,
  );
  const [alpha, beta, gamma] = records;
  assert.equal(alpha['primaryReference.authors.familyName'], 'Hall');
  assert.equal(Object.keys(alpha).some((name) => name.includes('legacyIDs')), false);
  assert.equal(alpha['additionalReferences.permid'], 'REF-7-00|REF-9-00');
  assert.equal(alpha['additionalReferences.title'], 'Fossil leaves|');
  assert.equal(alpha['additionalReferences.authors.familyName'], 'Green;Lee|Smith');
  assert.equal(alpha['additionalReferences.publicationYear'], '1974|1990');
  assert.equal(beta['additionalReferences.permid'], '');
  assert.equal(gamma['primaryReference.permid'], '', 'a removed primary is empty');
  assert.equal(gamma['additionalReferences.permid'], 'REF-7-00');
});
