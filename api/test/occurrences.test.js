import { test } from 'node:test';
import assert from 'node:assert/strict';

import { build, DEFAULT_PUBLIC_BASE_URL as BASE } from '../src/app.js';
import { makeOccurrenceRepository } from '../src/lib/occurrence-repository.js';
import { csvColumns } from '../src/lib/csv.js';
import { occurrenceSource } from '../../payloadSchemas/occurrence.schema.js';
import { assertPublished, assertEnvelope } from './published.js';
import { readCsv } from './csv-parse.js';

/**
 * The `occurrences` group and its nested identifications (occurrence-reads),
 * with no database: a fake postgres answers each query by its shape, returning
 * rows as the real statements would. Everything is checked against the
 * published `Occurrence` and `Identification` components.
 */

const OCC = 'OCC-131786-68';          // an occurrence whose reidentification wins
const WINNER = 'OCC-10000002-23';
const ORPHAN = 'OCC-936707-23';       // identified as a taxon permid with no taxa row

// Cache rows as occurrence-repository.js selects them (links already resolved).
const OCCURRENCE_ROWS = [
  {
    permid: OCC,
    ranks: { genus: { name: 'Dielasma' }, species: { name: 'bovidens', resolution: 'cf.' } },
    plant_organs: ['leaf'],
    oldpbdb_occurrence_no: 131786,
    taxon_permid: 'TXN-2-00',
    winner_permid: WINNER,
    taxon_name: 'Dielasma junior',
    abundance: { unit: 'specimens', value: '4', legacyIDs: { oldpbdbID: '1' } },
    collection: { permid: 'COL-1-00', name: 'A quarry' },
    reference: { permid: 'REF-1-00', title: 'Where it was found' },
    'identification.reference': { permid: 'REF-2-00', title: 'Where it was renamed' },
    acceptedTaxon: { permid: 'TXN-1-00', name: 'Dielasma senior' },
  },
  {
    permid: ORPHAN,
    ranks: { genus: { resolution: '?', name: 'Osperlioceras' }, species: { name: 'sp.' } },
    plant_organs: null,
    oldpbdb_occurrence_no: null,
    taxon_permid: 'TXN-9-00',
    winner_permid: ORPHAN,
    taxon_name: null,
    abundance: null,
    collection: { permid: 'COL-1-00', name: 'A quarry' },
    reference: { permid: 'REF-1-00', title: 'Where it was found' },
    'identification.reference': { permid: 'REF-1-00', title: 'Where it was found' },
    acceptedTaxon: null,
  },
];

// Identification heads as the nested reads select them.
const IDENTIFICATION_ROWS = [
  {
    occurrence_permid: OCC, permid: OCC, taxon_permid: 'TXN-3-00', reference_id: '1',
    payload: { identification: { genus: { name: 'Zosterophyllum' } }, plantOrgans: ['leaf'], legacyIDs: { oldpbdbID: '131786' } },
  },
  {
    occurrence_permid: OCC, permid: WINNER, taxon_permid: 'TXN-2-00', reference_id: '2',
    payload: {
      identification: { genus: { name: 'Dielasma' }, species: { name: 'bovidens', resolution: 'cf.' } },
      comments: 'Reidentified', legacyIDs: { oldpbdbID: '131786', oldpbdbReidID: '3' },
    },
  },
  {
    occurrence_permid: ORPHAN, permid: ORPHAN, taxon_permid: null, reference_id: '1',
    payload: { identification: {} },
  },
];

const TAXA = [{ k: 'TXN-2-00', v: 'TXN-2-00', l0: 'Dielasma junior' }, { k: 'TXN-3-00', v: 'TXN-3-00', l0: 'Zosterophyllum' }];
const REFS = [
  { k: '1', v: 'REF-1-00', l0: 'Where it was found', removed: false },
  { k: '2', v: 'REF-2-00', l0: 'Where it was renamed', removed: false },
];

// The include targets' rows. COL-1-00's primary is ref 1 and its additional refs 1 and 2.
const place = { toponym: { administrativeArea: { admin0: 'US', admin1: 'US-MT' } }, scale: 'outcrop' };
const COLLECTION_HEADS = [
  { id: '101', permid: 'COL-1-00', payload: { name: 'A quarry', location: place, legacyIDs: { oldpbdbID: '1' } }, location: null, reference_id: '1' },
];
const COLLECTION_CHILD_ROWS = [{ parent: '101', id: '30', reference_id: '1' }, { parent: '101', id: '31', reference_id: '2' }];
const REFERENCE_HEADS = [
  { permid: 'REF-1-00', payload: { publicationType: 'other', title: 'Where it was found', authors: [{ familyName: 'Smith' }], publicationYear: '1990' } },
  { permid: 'REF-2-00', payload: { publicationType: 'other', title: 'Where it was renamed', authors: [{ familyName: 'Lee' }], publicationYear: '2001' } },
];
// The accepted taxon, two levels below a class; its own concept ends its path.
const TAXON_ROWS = [
  {
    permid: 'TXN-1-00', name: 'Dielasma senior', rank: 'species', nomenclaturalStatus: null,
    classification_path: 'TXN-5-00.TXN-6-00.TXN-1-00',
    authority: { citation: 'King 1859', permid: 'AUT-1-00' },
    accepted: { name: 'Dielasma senior', permid: 'TXN-1-00' },
  },
];
const ANCESTORS = [
  { concept_permid: 'TXN-5-00', permid: 'TXN-5-00', name: 'Rhynchonellata', rank: 'class' },
  { concept_permid: 'TXN-6-00', permid: 'TXN-6-00', name: 'Dielasma', rank: 'genus' },
];

/** The rows whose permid is among the `= ANY($1)` values, as a `readHeads({ ids })` statement selects. */
const byIds = (rows, values) => rows.filter((r) => values[0].includes(r.permid));

/** A fake pg answering each statement by its shape. Rows are cloned per call: hydration mutates. */
function fakeOccurrencePg() {
  const calls = [];
  const clone = (rows) => rows.map((row) => structuredClone(row));
  return {
    calls,
    async query(text, values = []) {
      calls.push({ text, values });
      if (text.startsWith('WITH RECURSIVE')) return { rows: [{ permid: 'TXN-1-00' }, { permid: 'TXN-2-00' }] };
      if (text.startsWith('SELECT 1 FROM occurrences')) {
        return { rows: OCCURRENCE_ROWS.some((r) => r.permid === values[0]) ? [{}] : [] };
      }
      // The include targets' own reads (lib/target-reads.js).
      if (text.includes('count(*)::int AS count')) return { rows: [{ permid: 'COL-1-00', count: 2 }] };
      if (text.includes('"reference" AS payload FROM "refs"')) return { rows: clone(byIds(REFERENCE_HEADS, values)) };
      if (text.includes('FROM "collections" WHERE')) return { rows: clone(byIds(COLLECTION_HEADS, values)) };
      if (text.includes('FROM "additional_collection_refs"')) return { rows: clone(COLLECTION_CHILD_ROWS) };
      if (/FROM taxa t .*concept_permid = ANY/.test(text)) return { rows: clone(ANCESTORS) };
      if (/FROM "taxa"/.test(text)) return { rows: clone(TAXA) };
      if (/FROM "refs"/.test(text)) return { rows: clone(REFS) };
      if (/FROM identifications i/.test(text)) {
        let rows = IDENTIFICATION_ROWS;
        if (/i\.permid = \$1 AND i\.occurrence_permid = \$2/.test(text)) {
          rows = rows.filter((r) => r.permid === values[0] && r.occurrence_permid === values[1]);
        } else {
          rows = rows.filter((r) => r.occurrence_permid === values[0]);
        }
        return { rows: clone(rows) };
      }
      if (/FROM occurrences o/.test(text)) {
        let rows = OCCURRENCE_ROWS;
        if (/WHERE o\.permid = \$1/.test(text)) rows = rows.filter((r) => r.permid === values[0]);
        if (/o\.permid = ANY\(\$1\)/.test(text)) rows = byIds(rows, values);
        return { rows: clone(rows) };
      }
      if (/FROM taxa t /.test(text)) return { rows: clone(byIds(TAXON_ROWS, values)) };
      throw new Error(`unexpected query: ${text}`);
    },
  };
}

const app = (t, opts = { pg: fakeOccurrencePg() }) => {
  const instance = build(opts);
  t.after(() => instance.close());
  return instance;
};
const get = (instance, url, headers = {}) => instance.inject({ method: 'GET', url, headers });

const NESTED_LIST = `/api/v1/occurrences/${OCC}/identifications`;
const NESTED_SINGLE = `${NESTED_LIST}/${WINNER}`;

// ---------- 6.1 routing ----------

test('write verbs on occurrences answer 405 with Allow', async (t) => {
  const instance = app(t);
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    for (const url of ['/api/v1/occurrences', `/api/v1/occurrences/${OCC}`]) {
      const res = await instance.inject({ method, url });
      assert.equal(res.statusCode, 405, `${method} ${url}`);
      assert.equal(res.headers.allow, 'GET, HEAD, OPTIONS');
    }
  }
  // The nested routes are not a group: no write verbs at all.
  assert.equal((await instance.inject({ method: 'POST', url: NESTED_LIST })).statusCode, 404);
});

test('with no database every occurrence read answers 503', async (t) => {
  const instance = app(t, {});
  for (const url of ['/api/v1/occurrences', `/api/v1/occurrences/${OCC}`, NESTED_LIST, NESTED_SINGLE]) {
    const res = await get(instance, url);
    assert.equal(res.statusCode, 503, url);
    assert.match(res.json().error.message, /requires a PostgreSQL connection/);
  }
});

test('an unknown parameter is a 400 naming it on all four reads', async (t) => {
  const instance = app(t);
  for (const url of ['/api/v1/occurrences', `/api/v1/occurrences/${OCC}`, NESTED_LIST, NESTED_SINGLE]) {
    const res = await get(instance, `${url}?bogus=1`);
    assert.equal(res.statusCode, 400, url);
    assert.match(res.json().error.message, /`bogus`/);
  }
  // A link filter is an occurrence-list parameter only.
  assert.equal((await get(instance, `${NESTED_LIST}?taxon=TXN-1-00`)).statusCode, 400);
});

test('link filter values: a wrong prefix, not a permid, empty or repeated are 400s', async (t) => {
  const instance = app(t);
  const cases = [
    ['collection=TXN-1-00', /`collection` must be a COL permid/],
    ['collection=123', /`collection` must be a COL permid/],
    ['withinTaxon=COL-1-00', /`withinTaxon` must be a TXN permid/],
    ['taxon=', /`taxon` must have a value/],
    ['taxon=TXN-1-00&taxon=TXN-2-00', /`taxon` must be sent once/],
  ];
  for (const [query, message] of cases) {
    const res = await get(instance, `/api/v1/occurrences?${query}`);
    assert.equal(res.statusCode, 400, query);
    assert.match(res.json().error.message, message, query);
  }
});

test('the nested reads offer no CSV', async (t) => {
  const instance = app(t);
  for (const url of [NESTED_LIST, NESTED_SINGLE, `/api/v1/occurrences/${OCC}`]) {
    assert.equal((await get(instance, url, { accept: 'text/csv' })).statusCode, 406, url);
  }
});

test('unknown occurrences and identifications of another occurrence are 404s', async (t) => {
  const instance = app(t);
  assert.equal((await get(instance, '/api/v1/occurrences/OCC-1-00')).statusCode, 404);
  assert.equal((await get(instance, '/api/v1/occurrences/OCC-1-00/identifications')).statusCode, 404);
  assert.equal((await get(instance, `/api/v1/occurrences/OCC-1-00/identifications/${WINNER}`)).statusCode, 404);
  assert.equal((await get(instance, `/api/v1/occurrences/${ORPHAN}/identifications/${WINNER}`)).statusCode, 404);
});

// ---------- 6.2 representation ----------

test('an occurrence single read: field order, lifted ranks, two references, abundance', async (t) => {
  const res = await get(app(t), `/api/v1/occurrences/${OCC}`);
  assert.equal(res.statusCode, 200);
  const body = res.json();
  assertEnvelope('single', 'Occurrence', body);
  assert.equal(body.meta.type, 'occurrence');
  const { data } = body;

  assert.deepEqual(Object.keys(data), [
    'permid', 'collection', 'reference', 'identification', 'acceptedTaxon', 'plantOrgans', 'abundance',
  ]);
  assert.deepEqual(Object.keys(data.identification), [
    'permid', 'href', 'name', 'genus', 'species', 'taxon', 'reference',
  ]);
  assert.equal('identification' in data.identification, false, 'the ranks are lifted');
  assert.deepEqual(data.identification.species, { resolution: 'cf.', name: 'bovidens' }, 'resolution first');
  assert.equal(data.identification.name, 'Dielasma cf. bovidens');
  assert.equal(data.identification.href, `${BASE}/api/v1/occurrences/${OCC}/identifications/${WINNER}`);

  // The root's reference and the winner's are kept apart.
  assert.equal(data.reference.permid, 'REF-1-00');
  assert.equal(data.identification.reference.permid, 'REF-2-00');
  assert.equal(data.identification.reference.href, `${BASE}/api/v1/references/REF-2-00`);

  assert.deepEqual(data.collection, { permid: 'COL-1-00', name: 'A quarry', href: `${BASE}/api/v1/collections/COL-1-00` });
  assert.deepEqual(data.identification.taxon, { permid: 'TXN-2-00', name: 'Dielasma junior', href: `${BASE}/api/v1/taxa/TXN-2-00` });
  assert.deepEqual(data.acceptedTaxon, { permid: 'TXN-1-00', name: 'Dielasma senior', href: `${BASE}/api/v1/taxa/TXN-1-00` });
  assert.deepEqual(data.abundance, { value: '4', unit: 'specimens' }, 'value and unit only');
});

test('legacyIDs comes only with its include, last, on occurrences and their identifications', async (t) => {
  const instance = app(t);
  const read = async (url, include = '') => (await get(instance, `${url}${include}`)).json();
  const ASK = '?include=legacyIDs';

  for (const url of ['/api/v1/occurrences', `/api/v1/occurrences/${OCC}`, NESTED_LIST, NESTED_SINGLE]) {
    const { data } = await read(url);
    for (const record of [data].flat()) assert.equal('legacyIDs' in record, false, url);
  }

  const single = await read(`/api/v1/occurrences/${OCC}`, ASK);
  assertEnvelope('single', 'Occurrence', single);
  assert.deepEqual(single.data.legacyIDs, { oldpbdbID: '131786' });
  assert.equal(Object.keys(single.data).at(-1), 'legacyIDs');
  assert.equal('legacyIDs' in single.data.identification, false, 'not on the embedded winner');
  const [item] = (await read('/api/v1/occurrences', `${ASK}&ids=${OCC}`)).data;
  assert.deepEqual(item, single.data);

  // A migrated occurrence keeps it; one with no Classic number has no key.
  const orphan = await read(`/api/v1/occurrences/${ORPHAN}`, ASK);
  assert.equal('legacyIDs' in orphan.data, false);

  // A reidentification's Classic numbers are nowhere else.
  const winner = await read(NESTED_SINGLE, ASK);
  assertEnvelope('single', 'Identification', winner);
  assert.deepEqual(winner.data.legacyIDs, { oldpbdbID: '131786', oldpbdbReidID: '3' });
  assert.equal(Object.keys(winner.data).at(-1), 'legacyIDs');
  const nested = await read(NESTED_LIST, ASK);
  assertEnvelope('list', 'Identification', nested);
  assert.deepEqual(nested.data[1], winner.data);

  const bad = await get(instance, `${NESTED_LIST}?include=reference`);
  assert.equal(bad.statusCode, 400);
  assert.match(bad.json().error.message, /unknown name `reference`; this route accepts: `legacyIDs`$/);
});

test('an included legacyIDs does not reach a filled record, and has a CSV column', async (t) => {
  const instance = app(t);
  const [filled] = (await get(instance, '/api/v1/occurrences?include=collection,legacyIDs')).json().data;
  assert.deepEqual(filled.legacyIDs, { oldpbdbID: '131786' });
  assert.equal(filled.collection.name, 'A quarry');
  assert.equal('legacyIDs' in filled.collection, false);

  const csv = readCsv((await get(instance, '/api/v1/occurrences?include=collection,legacyIDs&limit=5', { accept: 'text/csv' })).body);
  assert.deepEqual(csv.header.filter((name) => name.includes('legacyIDs')), ['legacyIDs.oldpbdbID']);
  assert.equal(csv.records[0]['legacyIDs.oldpbdbID'], '131786');
});

test('an orphan taxon is its permid alone, with no href, and has no accepted taxon', async (t) => {
  const { data } = (await get(app(t), `/api/v1/occurrences/${ORPHAN}`)).json();
  assertPublished('Occurrence', data);
  assert.deepEqual(data.identification.taxon, { permid: 'TXN-9-00' });
  assert.equal(data.acceptedTaxon, null);
  assert.equal(data.abundance, null);
  assert.equal('plantOrgans' in data, false);
  assert.equal('legacyIDs' in data, false);
  assert.equal(data.identification.name, '? Osperlioceras sp.');
});

test('no internal column reaches an occurrence', async (t) => {
  const { data } = (await get(app(t), '/api/v1/occurrences')).json();
  assertPublished('Occurrence', data);
  const text = JSON.stringify(data);
  for (const internal of ['winner_permid', 'taxon_name', 'ranks', 'oldpbdb_occurrence_no', 'winningIdentificationId', 'createdAt']) {
    assert.equal(text.includes(internal), false, internal);
  }
  assert.doesNotMatch(text, /"id":/);
});

test('an occurrence\'s identifications: the root first, each a full record with links', async (t) => {
  const body = (await get(app(t), NESTED_LIST)).json();
  assertEnvelope('list', 'Identification', body);
  assert.equal(body.meta.type, 'identification');
  assert.deepEqual(body.data.map((r) => r.permid), [OCC, WINNER]);

  const [root, winner] = body.data;
  assert.deepEqual(Object.keys(winner), ['permid', 'name', 'identification', 'taxon', 'reference', 'comments']);
  assert.equal(winner.name, 'Dielasma cf. bovidens');
  assert.deepEqual(winner.identification.species, { resolution: 'cf.', name: 'bovidens' }, 'the ranks stay nested');
  assert.equal(winner.taxon.href, `${BASE}/api/v1/taxa/TXN-2-00`);
  assert.equal(winner.reference.href, `${BASE}/api/v1/references/REF-2-00`);
  assert.deepEqual(root.plantOrgans, ['leaf']);
});

test('one identification\'s full record, and one whose name did not resolve', async (t) => {
  const instance = app(t);
  const body = (await get(instance, NESTED_SINGLE)).json();
  assertEnvelope('single', 'Identification', body);
  assert.equal(body.data.permid, WINNER);

  const unresolved = (await get(instance, `/api/v1/occurrences/${ORPHAN}/identifications/${ORPHAN}`)).json();
  assertEnvelope('single', 'Identification', unresolved);
  assert.equal(unresolved.data.taxon, null);
  assert.equal(unresolved.data.name, null);
});

// ---------- filters, at the repository ----------

test('filters compose into one statement; a whole-subtree filter is resolved once per request', async () => {
  const pg = fakeOccurrencePg();
  const repository = makeOccurrenceRepository({ pg });
  const fields = { collection: 'COL-1-00', withinTaxon: 'TXN-2-00', taxon: 'TXN-2-00' };
  await repository.readHeads({ fields, page: { limit: 10 } });
  await repository.readHeads({ fields, page: { limit: 10, cursor: { permid: OCC, direction: 'next' } } });

  assert.equal(pg.calls.filter((c) => c.text.startsWith('WITH RECURSIVE')).length, 1, 'one walk for both batches');
  const reads = pg.calls.filter((c) => /FROM occurrences o/.test(c.text));
  assert.equal(reads.length, 2);
  const [first] = reads;
  assert.match(first.text, /o\.collection_id = \(SELECT id FROM collections WHERE permid = \$1 AND succeeded_by_id IS NULL\)/);
  assert.match(first.text, /o\.taxon_permid = \$2/);
  assert.match(first.text, /o\.taxon_permid = ANY\(ARRAY\(SELECT unnest\(\$3::text\[\]\)\)\)/);
  assert.deepEqual(first.values, ['COL-1-00', 'TXN-2-00', ['TXN-1-00', 'TXN-2-00'], 11]);
  assert.doesNotMatch(first.text, /removed IS NOT TRUE AND o\.|o\.removed/, 'no removed predicate on the cache');
});

test('reference matches the root or the winner, by one bound permid, inside the page subquery', async () => {
  const pg = fakeOccurrencePg();
  const repository = makeOccurrenceRepository({ pg });
  await repository.readHeads({ fields: { collection: 'COL-1-00', reference: 'REF-7-00' }, page: { limit: 10 } });
  const [read] = pg.calls.filter((c) => /FROM occurrences o/.test(c.text));
  const ref = String.raw`\(SELECT id FROM refs WHERE permid = \$2 AND succeeded_by_id IS NULL\)`;
  const page = read.text.slice(read.text.indexOf('(SELECT * FROM occurrences o'));
  assert.match(
    page,
    new RegExp(
      String.raw`AND o\.id IN \(SELECT id FROM occurrences WHERE reference_id = ${ref} UNION ALL ` +
        String.raw`SELECT id FROM occurrences WHERE winning_identification_reference_id = ${ref} ` +
        String.raw`AND reference_id <> winning_identification_reference_id\) ORDER BY o\.permid_no`,
    ),
  );
  assert.deepEqual(read.values, ['COL-1-00', 'REF-7-00', 11]);
});

test('a subtree with no names matches nothing, without reading the cache', async () => {
  const pg = fakeOccurrencePg();
  pg.query = async (text, values) => {
    pg.calls.push({ text, values });
    return { rows: [] };
  };
  const repository = makeOccurrenceRepository({ pg });
  assert.deepEqual(await repository.readHeads({ fields: { withinTaxon: 'TXN-5-00' } }), { records: [], hasMore: false });
  assert.equal(pg.calls.length, 1);
});

// ---------- 6.3 discovery, description, CSV ----------

test('discovery lists occurrences and no identifications', async (t) => {
  const body = (await get(app(t), '/api/v1')).json();
  assertEnvelope('index', undefined, body);
  assert.equal(body.data.resources.occurrences.href, `${BASE}/api/v1/occurrences`);
  assert.equal('identifications' in body.data.resources, false);
});

test('the description documents four occurrence GETs, the four link filters and no writes', async (t) => {
  const doc = (await get(app(t), '/api/v1/openapi.json')).json();
  const paths = Object.keys(doc.paths).filter((p) => p.startsWith('/api/v1/occurrences'));
  assert.deepEqual(paths.sort(), [
    '/api/v1/occurrences',
    '/api/v1/occurrences/{permid}',
    '/api/v1/occurrences/{permid}/identifications',
    '/api/v1/occurrences/{permid}/identifications/{identificationPermid}',
  ]);
  for (const path of paths) assert.deepEqual(Object.keys(doc.paths[path]), ['get'], path);

  const params = Object.fromEntries(doc.paths['/api/v1/occurrences'].get.parameters.map((p) => [p.name, p]));
  assert.deepEqual(Object.keys(params), [
    'ids', 'limit', 'cursor', 'collection', 'taxon', 'withinTaxon', 'reference', 'include',
  ]);
  assert.equal(params.collection.schema.pattern, '^COL-\\d+-\\d{2}$');
  assert.equal(params.reference.schema.pattern, '^REF-\\d+-\\d{2}$');
  assert.match(params.reference.description, /`reference`.*`identification\.reference`.*not a superseded/s);
  assert.equal(params.withinTaxon.schema.pattern, '^TXN-\\d+-\\d{2}$');
  const nested = doc.paths['/api/v1/occurrences/{permid}/identifications'].get.parameters.map((p) => p.name);
  assert.deepEqual(nested.sort(), ['cursor', 'ids', 'include', 'limit', 'permid']);
  assert.ok(doc.components.schemas.Occurrence && doc.components.schemas.Identification && doc.components.schemas.CollectionLink);
});

test('occurrence CSV columns come from the occurrence source, with no href', async (t) => {
  const names = csvColumns(occurrenceSource).map((c) => c.name).filter((name) => !name.startsWith('legacyIDs.'));
  for (const column of [
    'identification.name', 'identification.taxon.permid', 'identification.taxon.name',
    'identification.reference.permid', 'acceptedTaxon.name', 'collection.name', 'abundance.value',
  ]) assert.ok(names.includes(column), column);
  assert.equal(names.some((n) => n.endsWith('href')), false);

  const res = await get(app(t), '/api/v1/occurrences?collection=COL-1-00&limit=5', { accept: 'text/csv' });
  assert.equal(res.statusCode, 200);
  const { header, records } = readCsv(res.body);
  assert.deepEqual(header, names);
  assert.equal(records.length, 2, 'one record per occurrence');
  const [row] = records;
  assert.equal(row['identification.reference.permid'], 'REF-2-00');
  assert.equal(row['reference.permid'], 'REF-1-00');
  assert.equal(row['identification.name'], 'Dielasma cf. bovidens');
});

// ---------- includes (occurrence-includes) ----------

const INCLUDES = ['collection', 'reference', 'identification.reference', 'acceptedTaxon.containingTaxa'];
const withoutHref = ({ href: _href, ...rest }) => rest;

test('each include fills only its field; no include reads no target', async (t) => {
  const pg = fakeOccurrencePg();
  const instance = app(t, { pg });
  const plain = (await get(instance, '/api/v1/occurrences')).json().data;
  assert.equal(pg.calls.some((c) => /FROM "collections"|AS payload FROM "refs"|FROM taxa t /.test(c.text)), false);

  const field = {
    collection: (o) => o.collection,
    reference: (o) => o.reference,
    'identification.reference': (o) => o.identification.reference,
    'acceptedTaxon.containingTaxa': (o) => o.acceptedTaxon,
  };
  for (const name of INCLUDES) {
    const body = (await get(instance, `/api/v1/occurrences?include=${name}`)).json();
    assert.equal(body.data.length, plain.length, name);
    assertEnvelope('list', 'Occurrence', body);
    const [filled] = body.data;
    assert.notDeepEqual(field[name](filled), field[name](plain[0]), `${name} fills its field`);
    for (const other of INCLUDES.filter((n) => n !== name)) {
      assert.deepEqual(field[other](filled), field[other](plain[0]), `${name} leaves ${other}`);
    }
  }
});

test('the single read has no default include set, and with an include equals the ids item', async (t) => {
  const instance = app(t);
  const { data } = (await get(instance, `/api/v1/occurrences/${OCC}`)).json();
  assert.deepEqual(Object.keys(data.collection), ['permid', 'name', 'href']);
  assert.deepEqual(Object.keys(data.reference), ['permid', 'title', 'href']);
  assert.deepEqual(Object.keys(data.identification.reference), ['permid', 'title', 'href']);
  assert.deepEqual(Object.keys(data.acceptedTaxon), ['permid', 'name', 'href']);

  const all = INCLUDES.join(',');
  const single = (await get(instance, `/api/v1/occurrences/${OCC}?include=${all}`)).json();
  assertEnvelope('single', 'Occurrence', single);
  const [item] = (await get(instance, `/api/v1/occurrences?ids=${OCC}&include=${all}`)).json().data;
  assert.deepEqual(single.data, item);
});

test('a filled collection is the collections ids item, with its count and hrefs, its primary a stub', async (t) => {
  const instance = app(t);
  const { data: [occ] } = (await get(instance, `/api/v1/occurrences?ids=${OCC}&include=collection`)).json();
  const { data: [collection] } = (await get(instance, '/api/v1/collections?ids=COL-1-00')).json();

  assert.equal(occ.collection.href, `${BASE}/api/v1/collections/COL-1-00`);
  assert.deepEqual(withoutHref(occ.collection), collection);
  assert.deepEqual(occ.collection.occurrences, { count: 2, href: `${BASE}/api/v1/occurrences?collection=COL-1-00` });
  assert.deepEqual(occ.collection.primaryReference, {
    permid: 'REF-1-00', title: 'Where it was found', href: `${BASE}/api/v1/references/REF-1-00`,
  });
  assert.deepEqual(occ.collection.additionalReferences.map((r) => r.href), [
    `${BASE}/api/v1/references/REF-1-00`, `${BASE}/api/v1/references/REF-2-00`,
  ]);
});

test('the accepted taxon\'s chain is added to its stub, as the taxa read gives it, every entry with an href', async (t) => {
  const pg = fakeOccurrencePg();
  const instance = app(t, { pg });
  const url = `/api/v1/occurrences?ids=${OCC}&include=acceptedTaxon.containingTaxa`;
  const { data: [occ] } = (await get(instance, url)).json();
  // A taxon's own authority includes are not asked for: the stub gains the chain alone.
  assert.equal(pg.calls.some((c) => c.text.includes('"authority" AS payload')), false);
  const { data: [taxon] } = (await get(instance, '/api/v1/taxa?ids=TXN-1-00&include=containingTaxa')).json();

  assert.deepEqual(Object.keys(occ.acceptedTaxon), ['permid', 'name', 'containingTaxa', 'href']);
  assert.equal(occ.acceptedTaxon.href, `${BASE}/api/v1/taxa/TXN-1-00`);
  assert.deepEqual(occ.acceptedTaxon.containingTaxa, taxon.containingTaxa);
  const chain = [];
  for (let node = occ.acceptedTaxon.containingTaxa; node; node = node.containingTaxa) chain.push(node.href);
  assert.deepEqual(chain, [`${BASE}/api/v1/taxa/TXN-6-00`, `${BASE}/api/v1/taxa/TXN-5-00`]);
  // The identified taxon is not touched.
  assert.deepEqual(Object.keys(occ.identification.taxon), ['permid', 'name', 'href']);
});

test('the two reference includes are filled independently, from one references read', async (t) => {
  const pg = fakeOccurrencePg();
  const instance = app(t, { pg });
  const winner = (await get(instance, `/api/v1/occurrences/${OCC}?include=identification.reference`)).json().data;
  assert.equal(winner.identification.reference.publicationYear, '2001');
  assert.equal(winner.identification.reference.href, `${BASE}/api/v1/references/REF-2-00`);
  assert.deepEqual(Object.keys(winner.reference), ['permid', 'title', 'href']);

  pg.calls.length = 0;
  const both = (await get(instance, '/api/v1/occurrences?include=reference,identification.reference')).json();
  assertEnvelope('list', 'Occurrence', both);
  const reads = pg.calls.filter((c) => c.text.includes('"reference" AS payload FROM "refs"'));
  assert.equal(reads.length, 1);
  assert.deepEqual(reads[0].values[0].toSorted(), ['REF-1-00', 'REF-2-00']);
});

test('a null accepted taxon stays null, and an undeclared include is a 400 listing the five', async (t) => {
  const instance = app(t);
  const orphan = (await get(instance, `/api/v1/occurrences/${ORPHAN}?include=acceptedTaxon.containingTaxa`)).json();
  assertEnvelope('single', 'Occurrence', orphan);
  assert.equal(orphan.data.acceptedTaxon, null);

  for (const url of ['/api/v1/occurrences', `/api/v1/occurrences/${OCC}`]) {
    const res = await get(instance, `${url}?include=identification.taxon.containingTaxa`);
    assert.equal(res.statusCode, 400, url);
    assert.equal(
      res.json().error.message,
      '`include` has an unknown name `identification.taxon.containingTaxa`; this route accepts: ' +
        [...INCLUDES, 'legacyIDs'].map((n) => `\`${n}\``).join(', '),
    );
  }
});

test('occurrence CSV includes: the collection and the references expand, the chain is a 400', async (t) => {
  const instance = app(t);
  const res = await get(instance, `/api/v1/occurrences?ids=${OCC}&include=collection,identification.reference`, {
    accept: 'text/csv',
  });
  assert.equal(res.statusCode, 200);
  const { header, records: [row] } = readCsv(res.body);
  for (const column of [
    'collection.permid', 'collection.name', 'collection.location.scale', 'collection.primaryReference.permid',
    'collection.primaryReference.title', 'collection.additionalReferences.permid', 'collection.occurrences.count',
    'identification.reference.permid', 'identification.reference.title', 'identification.reference.authors.familyName',
    'reference.permid', 'reference.title',
  ]) assert.ok(header.includes(column), column);
  assert.equal(header.some((n) => n.endsWith('href')), false);
  assert.equal(header.includes('reference.authors.familyName'), false, 'the root reference is not expanded');
  assert.equal(row['collection.occurrences.count'], '2');
  assert.equal(row['collection.additionalReferences.permid'], 'REF-1-00|REF-2-00');
  assert.equal(row['identification.reference.authors.familyName'], 'Lee');

  const chain = await get(instance, '/api/v1/occurrences?include=acceptedTaxon.containingTaxa', { accept: 'text/csv' });
  assert.equal(chain.statusCode, 400);
  assert.match(chain.json().error.message, /`include=acceptedTaxon\.containingTaxa` is not available as text\/csv/);
});
