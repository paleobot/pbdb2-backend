import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { build, DEFAULT_PUBLIC_BASE_URL as BASE } from '../../src/app.js';
import {
  setupTestDb, mintPermid, mintPermids, seedPerson, insertRef, insertCollection, insertTaxon,
} from './helpers.js';
import { assertPublished, assertEnvelope } from '../published.js';
import { readCsv } from '../csv-parse.js';
import { csvColumns } from '../../src/lib/csv.js';
import { occurrenceSource } from '../../../payloadSchemas/occurrence.schema.js';

/**
 * Occurrence reads against a REAL PostgreSQL loaded with the backend schema
 * (occurrence-reads). The fixtures are identifications and an abundance,
 * inserted into the ledger tables, and the `occurrences` cache is then built by
 * the backend's own `rebuild_occurrences()`, so the winner rule, the root vs.
 * winner reference and the organs are the database's, not this file's.
 *
 * The orphan taxon is a registered TXN permid with no `taxa` row. In real data
 * it is a root name opinion's permid; `identifications.taxon_permid` references
 * only the permid registry, and the API never reads `name_opinions`, so the
 * opinion row itself would add nothing to what is tested here.
 *
 * Skips cleanly, never fails, when no database is reachable.
 */

let db;
let app;
const f = {}; // fixture permids

async function insertIdentification(pool, { permid, occurrencePermid, collectionId = null, taxonPermid = null, referenceId, personId, identification }) {
  await pool.query(
    `INSERT INTO identifications
       (permid, authorizer_person_id, enterer_person_id, occurrence_permid, collection_id, taxon_permid, reference_id, identification)
     VALUES ($1, $2, $2, $3, $4, $5, $6, $7::jsonb)`,
    [permid, personId, occurrencePermid, collectionId, taxonPermid, referenceId, JSON.stringify(identification)],
  );
}

before(async () => {
  db = await setupTestDb();
  if (!db.available) return;
  const { pool } = db;
  const personId = await seedPerson(pool);

  const r1 = await insertRef(pool, { permid: await mintPermid(pool, 'REF'), personId, reference: { title: 'Where they were found', publicationYear: '2000' } });
  const r2 = await insertRef(pool, { permid: await mintPermid(pool, 'REF'), personId, reference: { title: 'A later revision', publicationYear: '2010' } });
  Object.assign(f, { r1: r1.permid, r2: r2.permid });

  const c1 = await insertCollection(pool, { permid: await mintPermid(pool, 'COL'), personId, referenceId: r1.id, collection: { name: 'Quarry one' } });
  const c2 = await insertCollection(pool, { permid: await mintPermid(pool, 'COL'), personId, referenceId: r1.id, collection: { name: 'Quarry two' } });
  // c3: no occurrence cites it.
  const c3 = await insertCollection(pool, { permid: await mintPermid(pool, 'COL'), personId, referenceId: r1.id, collection: { name: 'Quarry three' } });
  Object.assign(f, { c1: c1.permid, c2: c2.permid, c3: c3.permid });

  // A genus, a species in it, and a junior synonym of the species; plus a
  // registered permid with no taxa row (the orphan).
  [f.genus, f.species, f.synonym, f.orphan] = await mintPermids(pool, 'TXN', 4);
  await insertTaxon(pool, { permid: f.genus, name: 'Dielasma', rank: 'genus', conceptPath: [f.genus] });
  await insertTaxon(pool, { permid: f.species, name: 'Dielasma bovidens', rank: 'species', containing: f.genus, conceptPath: [f.genus, f.species] });
  await insertTaxon(pool, {
    permid: f.synonym, name: 'Terebratula bovidens', rank: 'species', conceptPermid: f.species,
    containing: f.genus, conceptPath: [f.genus, f.species],
  });

  // A: recorded in r1 as the genus (naming a leaf), reidentified in r2 as the species, which wins.
  [f.a, f.aReid] = await mintPermids(pool, 'OCC', 2);
  await insertIdentification(pool, {
    permid: f.a, occurrencePermid: f.a, collectionId: c1.id, taxonPermid: f.genus, referenceId: r1.id, personId,
    identification: { identification: { genus: { name: 'Dielasma' }, species: { name: 'sp.' } }, plantOrgans: ['leaf'], legacyIDs: { oldpbdbID: '1' } },
  });
  await insertIdentification(pool, {
    permid: f.aReid, occurrencePermid: f.a, taxonPermid: f.species, referenceId: r2.id, personId,
    identification: { identification: { genus: { name: 'Dielasma' }, species: { resolution: 'cf.', name: 'bovidens' } }, comments: 'Revised', legacyIDs: { oldpbdbID: '1', oldpbdbReidID: '7' } },
  });
  // B: identified as the junior synonym.  C: as the orphan.  D: as the genus, with an abundance.  E: unresolved.
  [f.b, f.c, f.d, f.e] = await mintPermids(pool, 'OCC', 4);
  const root = (permid, collectionId, taxonPermid, identification) => insertIdentification(pool, {
    permid, occurrencePermid: permid, collectionId, taxonPermid, referenceId: r1.id, personId, identification,
  });
  await root(f.b, c1.id, f.synonym, { identification: { genus: { name: 'Terebratula' }, species: { name: 'bovidens' } } });
  await root(f.c, c2.id, f.orphan, { identification: { genus: { resolution: '?', name: 'Osperlioceras' }, species: { name: 'sp.' } } });
  await root(f.d, c2.id, f.genus, { identification: { genus: { name: 'Dielasma' }, species: { name: 'sp.' } } });
  await root(f.e, c2.id, null, { identification: { genus: { resolution: 'informal', name: 'Bigfoot' } } });
  await pool.query(
    `INSERT INTO occurrence_abundances (permid, authorizer_person_id, enterer_person_id, occurrence_permid, reference_id, abundance)
     VALUES ($1, $2, $2, $3, $4, '{"value": "12", "unit": "specimens"}'::jsonb)`,
    [await mintPermid(pool, 'ABD'), personId, f.d, r1.id],
  );

  await pool.query('SELECT rebuild_occurrences()');

  app = build({ pg: pool });
  await app.ready();
});

after(async () => {
  if (app) await app.close();
  if (db?.available) await db.teardown();
});

const get = (url, headers = {}) => app.inject({ method: 'GET', url, headers });
const permidsOf = async (query) => {
  const res = await get(`/api/v1/occurrences?${query}`);
  assert.equal(res.statusCode, 200, query);
  assertPublished('Occurrence', res.json().data);
  return res.json().data.map((o) => o.permid);
};

// ---------- 7.2 reads ----------

test('the root\'s reference and the winner\'s are kept apart', async (t) => {
  if (!db.available) return t.skip(db.reason);
  const res = await get(`/api/v1/occurrences/${f.a}`);
  assert.equal(res.statusCode, 200);
  const body = res.json();
  assertEnvelope('single', 'Occurrence', body);
  const { data } = body;
  assert.deepEqual(Object.keys(data), ['permid', 'collection', 'reference', 'identification', 'acceptedTaxon', 'plantOrgans', 'abundance']);
  assert.equal(data.reference.permid, f.r1);
  assert.equal(data.identification.reference.permid, f.r2);
  assert.equal(data.identification.reference.title, 'A later revision');
  assert.equal(data.identification.permid, f.aReid);
  assert.equal(data.identification.name, 'Dielasma cf. bovidens');
  assert.deepEqual(data.identification.taxon, { permid: f.species, name: 'Dielasma bovidens', href: `${BASE}/api/v1/taxa/${f.species}` });
  assert.deepEqual(data.collection, { permid: f.c1, name: 'Quarry one', href: `${BASE}/api/v1/collections/${f.c1}` });
  assert.deepEqual(data.plantOrgans, ['leaf'], 'the organs come from the root, not the winner');
  assert.equal('plantOrgans' in data.identification, false);
  assert.equal(data.abundance, null);
});

test('a synonym\'s accepted taxon, an orphan taxon, an unresolved name and an abundance', async (t) => {
  if (!db.available) return t.skip(db.reason);
  const b = (await get(`/api/v1/occurrences/${f.b}`)).json().data;
  assert.equal(b.identification.taxon.permid, f.synonym);
  assert.deepEqual(b.acceptedTaxon, { permid: f.species, name: 'Dielasma bovidens', href: `${BASE}/api/v1/taxa/${f.species}` });

  const c = (await get(`/api/v1/occurrences/${f.c}`)).json().data;
  assert.deepEqual(c.identification.taxon, { permid: f.orphan });
  assert.equal(c.acceptedTaxon, null);

  const d = (await get(`/api/v1/occurrences/${f.d}`)).json().data;
  assert.deepEqual(d.abundance, { value: '12', unit: 'specimens' });

  const e = (await get(`/api/v1/occurrences/${f.e}`)).json().data;
  assert.equal(e.identification.taxon, null);
  assert.equal(e.acceptedTaxon, null);
  assert.equal(e.identification.name, 'Bigfoot');
  assertPublished('Occurrence', [b, c, d, e]);
});

test('the list pages in permid order; ids reads a set; unknown permids are 404s', async (t) => {
  if (!db.available) return t.skip(db.reason);
  const seen = [];
  let url = '/api/v1/occurrences?limit=2';
  while (url) {
    const body = (await get(url.replace(BASE, ''))).json();
    assertEnvelope('list', 'Occurrence', body);
    seen.push(...body.data.map((o) => o.permid));
    url = body.links.next;
  }
  assert.deepEqual(seen, [f.a, f.b, f.c, f.d, f.e]);

  const ids = (await get(`/api/v1/occurrences?ids=${f.d},${f.b},OCC-1-00`)).json();
  assert.deepEqual(ids.data.map((o) => o.permid), [f.b, f.d]);
  assert.deepEqual(ids.meta.missing, ['OCC-1-00']);

  assert.equal((await get('/api/v1/occurrences/OCC-1-00')).statusCode, 404);
  assert.equal((await get(`/api/v1/occurrences/${f.aReid}`)).statusCode, 404, 'a reidentification is not an occurrence');
});

// ---------- a collection's occurrences link ----------

test('a collection counts and links to its occurrences; following the link lists exactly them', async (t) => {
  if (!db.available) return t.skip(db.reason);
  const follow = async (href) => {
    assert.ok(href.startsWith(BASE), href);
    const res = await get(href.slice(BASE.length));
    assert.equal(res.statusCode, 200, href);
    assertEnvelope('list', 'Occurrence', res.json());
    return res.json().data;
  };
  const href = (permid) => `${BASE}/api/v1/occurrences?collection=${permid}`;

  const single = await get(`/api/v1/collections/${f.c1}`);
  assert.equal(single.statusCode, 200);
  assertEnvelope('single', 'Collection', single.json());
  const one = single.json().data;
  assert.deepEqual(one.occurrences, { count: 2, href: href(f.c1) });
  assert.equal(Object.keys(one).at(-1), 'occurrences');
  const listed = await follow(one.occurrences.href);
  assert.deepEqual(listed.map((o) => o.permid), [f.a, f.b]);
  for (const occurrence of listed) assert.equal(occurrence.collection.permid, f.c1);

  const ids = (await get(`/api/v1/collections?ids=${f.c1},${f.c2},${f.c3}`)).json();
  assertEnvelope('list', 'Collection', ids);
  assert.equal(ids.data.length, 3);
  const expected = { [f.c1]: 2, [f.c2]: 3, [f.c3]: 0 };
  for (const item of ids.data) {
    assert.deepEqual(item.occurrences, { count: expected[item.permid], href: href(item.permid) });
    assert.equal((await follow(item.occurrences.href)).length, item.occurrences.count, 'the count is what the link lists');
  }

  const none = (await get(`/api/v1/collections/${f.c3}`)).json().data;
  assert.deepEqual(none.occurrences, { count: 0, href: href(f.c3) }, 'present with no occurrences');
  assert.deepEqual(await follow(none.occurrences.href), [], 'an empty first page');
});

test('the collections CSV carries each collection\'s occurrence count', async (t) => {
  if (!db.available) return t.skip(db.reason);
  const res = await get(`/api/v1/collections?ids=${f.c1},${f.c2},${f.c3}`, { accept: 'text/csv' });
  assert.equal(res.statusCode, 200);
  const { header, records } = readCsv(res.body);
  assert.equal(header.at(-1), 'occurrences.count');
  assert.deepEqual(
    Object.fromEntries(records.map((record) => [record.permid, record['occurrences.count']])),
    { [f.c1]: '2', [f.c2]: '3', [f.c3]: '0' },
  );
});

// ---------- 7.3 filters ----------

test('collection, exact taxon and subtree filters', async (t) => {
  if (!db.available) return t.skip(db.reason);
  assert.deepEqual(await permidsOf(`collection=${f.c1}`), [f.a, f.b]);
  assert.deepEqual(await permidsOf(`taxon=${f.genus}`), [f.d], 'the genus misses its species and A, whose root named it');
  assert.deepEqual(await permidsOf(`taxon=${f.orphan}`), [f.c], 'an exact match needs no taxa row');
  assert.deepEqual(await permidsOf(`withinTaxon=${f.genus}`), [f.a, f.b, f.d], 'species and synonym found; orphan and unresolved not');
  assert.deepEqual(await permidsOf(`withinTaxon=${f.synonym}`), await permidsOf(`withinTaxon=${f.species}`), 'a synonym selects its senior\'s subtree');
  assert.deepEqual(await permidsOf(`withinTaxon=${f.species}`), [f.a, f.b]);
  assert.deepEqual(await permidsOf(`withinTaxon=${f.orphan}`), []);
  assert.deepEqual(await permidsOf(`collection=${f.c2}&withinTaxon=${f.genus}`), [f.d], 'filters combine');
  assert.deepEqual(await permidsOf(`ids=${f.a},${f.d}&collection=${f.c1}`), [f.a], 'and compose with ids');
  assert.deepEqual(await permidsOf('taxon=TXN-999999-99'), [], 'a well-formed permid naming nothing');
  assert.deepEqual(await permidsOf('collection=COL-999999-99'), []);
  assert.equal((await get('/api/v1/occurrences?collection=TXN-1-00')).statusCode, 400);
});

// ---------- 7.4 nested ----------

test('an occurrence\'s identifications: the root first, each full record valid', async (t) => {
  if (!db.available) return t.skip(db.reason);
  const body = (await get(`/api/v1/occurrences/${f.a}/identifications`)).json();
  assertEnvelope('list', 'Identification', body);
  assert.deepEqual(body.data.map((i) => i.permid), [f.a, f.aReid]);
  const [rootId, reid] = body.data;
  assert.deepEqual(rootId.identification, { genus: { name: 'Dielasma' }, species: { name: 'sp.' } }, 'ranks nested, as stored');
  assert.equal(rootId.taxon.permid, f.genus);
  assert.equal(rootId.reference.permid, f.r1);
  for (const identification of body.data) assert.equal('legacyIDs' in identification, false);
  const asked = (await get(`/api/v1/occurrences/${f.a}/identifications?include=legacyIDs`)).json();
  assertEnvelope('list', 'Identification', asked);
  assert.deepEqual(asked.data.map((i) => i.legacyIDs), [{ oldpbdbID: '1' }, { oldpbdbID: '1', oldpbdbReidID: '7' }]);
  assert.equal(reid.comments, 'Revised');
  assert.equal(reid.reference.href, `${BASE}/api/v1/references/${f.r2}`);

  const orphan = (await get(`/api/v1/occurrences/${f.c}/identifications/${f.c}`)).json();
  assertEnvelope('single', 'Identification', orphan);
  assert.deepEqual(orphan.data.taxon, { permid: f.orphan }, 'no name and no href in the full record either');
  const unresolved = (await get(`/api/v1/occurrences/${f.e}/identifications/${f.e}`)).json().data;
  assert.equal(unresolved.taxon, null);
});

test('the embedded identification links to the winner\'s full record; other occurrences\' are 404s', async (t) => {
  if (!db.available) return t.skip(db.reason);
  const { identification } = (await get(`/api/v1/occurrences/${f.a}`)).json().data;
  const res = await get(identification.href.replace(BASE, ''));
  assert.equal(res.statusCode, 200);
  assertEnvelope('single', 'Identification', res.json());
  assert.equal(res.json().data.permid, identification.permid);

  assert.equal((await get(`/api/v1/occurrences/${f.b}/identifications/${f.aReid}`)).statusCode, 404);
  assert.equal((await get('/api/v1/occurrences/OCC-1-00/identifications')).statusCode, 404);
  assert.equal((await get(`/api/v1/occurrences/${f.aReid}/identifications`)).statusCode, 404, 'a reidentification is not an occurrence');
});

// ---------- 7.5 CSV ----------

test('CSV: a filtered export has one record per occurrence; a whole export streams', async (t) => {
  if (!db.available) return t.skip(db.reason);
  const columns = csvColumns(occurrenceSource).map((c) => c.name).filter((name) => !name.startsWith('legacyIDs.'));
  const filtered = await get(`/api/v1/occurrences?collection=${f.c1}`, { accept: 'text/csv' });
  assert.equal(filtered.statusCode, 200);
  const { header, records } = readCsv(filtered.body);
  assert.deepEqual(header, columns);
  assert.deepEqual(records.map((r) => r.permid), [f.a, f.b]);
  assert.equal(records[0]['reference.permid'], f.r1);
  assert.equal(records[0]['identification.reference.permid'], f.r2);
  assert.equal(records[0]['identification.taxon.name'], 'Dielasma bovidens');
  assert.equal(records[1]['acceptedTaxon.name'], 'Dielasma bovidens');

  const whole = await get(`/api/v1/occurrences?withinTaxon=${f.genus}`, { accept: 'text/csv' });
  assert.equal(whole.statusCode, 200);
  assert.deepEqual(readCsv(whole.body).records.map((r) => r.permid), [f.a, f.b, f.d]);
});

// ---------- includes (occurrence-includes) ----------

const INCLUDES = ['collection', 'reference', 'identification.reference', 'acceptedTaxon.containingTaxa'];
const withoutHref = ({ href: _href, ...rest }) => rest;
const firstItem = async (url) => {
  const res = await get(url);
  assert.equal(res.statusCode, 200, url);
  return res.json().data[0];
};

test('each include fills its link with the target\'s ids item, or adds the chain, on a page and a single read', async (t) => {
  if (!db.available) return t.skip(db.reason);
  const page = await get(`/api/v1/occurrences?include=${INCLUDES.join(',')}`);
  assert.equal(page.statusCode, 200);
  assertEnvelope('list', 'Occurrence', page.json());
  const a = page.json().data.find((o) => o.permid === f.a);

  assert.deepEqual(withoutHref(a.collection), await firstItem(`/api/v1/collections?ids=${f.c1}`));
  assert.deepEqual(a.collection.occurrences, { count: 2, href: `${BASE}/api/v1/occurrences?collection=${f.c1}` });
  assert.deepEqual(Object.keys(a.collection.primaryReference), ['permid', 'title', 'href'], 'one level deep');
  assert.deepEqual(withoutHref(a.reference), await firstItem(`/api/v1/references?ids=${f.r1}`));
  assert.deepEqual(withoutHref(a.identification.reference), await firstItem(`/api/v1/references?ids=${f.r2}`));
  assert.deepEqual(Object.keys(a.acceptedTaxon), ['permid', 'name', 'containingTaxa', 'href'], 'the stub plus the chain');
  assert.deepEqual(
    a.acceptedTaxon.containingTaxa,
    (await firstItem(`/api/v1/taxa?ids=${f.species}&include=containingTaxa`)).containingTaxa,
  );
  assert.equal(a.acceptedTaxon.containingTaxa.permid, f.genus);
  assert.equal(a.acceptedTaxon.containingTaxa.href, `${BASE}/api/v1/taxa/${f.genus}`);

  for (const name of INCLUDES) {
    const single = await get(`/api/v1/occurrences/${f.a}?include=${name}`);
    assert.equal(single.statusCode, 200, name);
    assertEnvelope('single', 'Occurrence', single.json());
    assert.deepEqual(single.json().data, await firstItem(`/api/v1/occurrences?ids=${f.a}&include=${name}`), name);
  }

  // The unresolved name and the orphan keep a null accepted taxon.
  const unresolved = page.json().data.filter((o) => [f.c, f.e].includes(o.permid));
  assert.deepEqual(unresolved.map((o) => o.acceptedTaxon), [null, null]);
  // No include: stubs.
  const plain = (await get(`/api/v1/occurrences/${f.a}`)).json().data;
  assert.deepEqual(Object.keys(plain.collection), ['permid', 'name', 'href']);
  assert.deepEqual(Object.keys(plain.acceptedTaxon), ['permid', 'name', 'href']);
});

test('CSV with the collection and both references expanded; the chain include is a 400', async (t) => {
  if (!db.available) return t.skip(db.reason);
  const res = await get(`/api/v1/occurrences?ids=${f.a}&include=collection,reference,identification.reference`, {
    accept: 'text/csv',
  });
  assert.equal(res.statusCode, 200);
  const { header, records: [row] } = readCsv(res.body);
  for (const column of [
    'collection.name', 'collection.primaryReference.permid', 'collection.occurrences.count',
    'reference.title', 'reference.publicationYear', 'identification.reference.title',
    'identification.reference.publicationYear',
  ]) assert.ok(header.includes(column), column);
  assert.equal(header.some((n) => n.endsWith('href')), false);
  assert.equal(row['collection.name'], 'Quarry one');
  assert.equal(row['collection.occurrences.count'], '2');
  assert.equal(row['reference.publicationYear'], '2000');
  assert.equal(row['identification.reference.publicationYear'], '2010');

  const chain = await get('/api/v1/occurrences?include=acceptedTaxon.containingTaxa&limit=5', { accept: 'text/csv' });
  assert.equal(chain.statusCode, 400);
  assert.match(chain.json().error.message, /`include=acceptedTaxon\.containingTaxa`/);
});

test('an occurrence identified under a junior synonym: identified and accepted chains are the same', async (t) => {
  if (!db.available) return t.skip(db.reason);
  const b = (await get(`/api/v1/occurrences/${f.b}?include=acceptedTaxon.containingTaxa`)).json().data;
  assert.equal(b.identification.taxon.permid, f.synonym);
  assert.equal(b.acceptedTaxon.permid, f.species);
  const identified = (await get(`/api/v1/taxa/${f.synonym}`)).json().data;
  const accepted = (await get(`/api/v1/taxa/${f.species}`)).json().data;
  assert.deepEqual(identified.containingTaxa, accepted.containingTaxa);
  assert.deepEqual(b.acceptedTaxon.containingTaxa, accepted.containingTaxa);
});
