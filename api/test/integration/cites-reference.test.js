import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { build } from '../../src/app.js';
import {
  setupTestDb, mintPermid, seedPerson, insertRef, insertAuthority, insertCollection, insertSchema,
  insertAdditionalCollectionRef, insertAdditionalSchemaRef,
} from './helpers.js';
import { assertPublished } from '../published.js';
import { readCsv } from '../csv-parse.js';

/**
 * The `reference` link filter (add-reference-filters) against a REAL PostgreSQL loaded with
 * the backend schema: on collections and schemas it matches the primary or an additional
 * reference, on authorities the one reference, and on occurrences the root's or the current
 * winner's. The occurrences cache is built by the backend's own `rebuild_occurrences()`, so
 * which identification wins is the database's rule (the latest publication year).
 *
 * A reference's `citedBy` (add-reference-reverse-relations) is checked here too, on
 * the same fixtures: each count is the number of records its `href` lists.
 *
 * Skips cleanly, never fails, when no database is reachable.
 */

let db;
let app;
const f = {}; // fixture permids

async function insertIdentification(pool, { permid, occurrencePermid, collectionId = null, referenceId, personId }) {
  await pool.query(
    `INSERT INTO identifications
       (permid, authorizer_person_id, enterer_person_id, occurrence_permid, collection_id, reference_id, identification)
     VALUES ($1, $2, $2, $3, $4, $5, $6::jsonb)`,
    [permid, personId, occurrencePermid, collectionId, referenceId,
      JSON.stringify({ identification: { genus: { name: 'Dielasma' } } })],
  );
}

before(async () => {
  db = await setupTestDb();
  if (!db.available) return;
  const { pool } = db;
  const personId = await seedPerson(pool);
  const ref = async (key, title, publicationYear) => {
    const row = await insertRef(pool, { permid: await mintPermid(pool, 'REF'), personId, reference: { title, publicationYear } });
    f[key] = row.permid;
    return row;
  };

  const rP = await ref('rP', 'Primary', '2000');
  const rA = await ref('rA', 'Additional', '2010');
  const rQ = await ref('rQ', 'Another primary', '2001');
  const rS = await ref('rS', 'Superseded', '2005');
  await ref('rNone', 'Cited by nothing', '1999');
  const rV1 = await ref('rV', 'Versioned v1', '2002');
  const rX = await insertRef(pool, { permid: await mintPermid(pool, 'REF'), personId, reference: { title: 'Removed' }, removed: true });
  f.rX = rX.permid;

  // Collections: X cites rP (primary) and rA (additional); Y cites rA as its primary;
  // Z cites rQ alone; V cites rV1 (primary) and W cites it as an additional; R cites rX.
  const col = async (key, referenceId) => {
    const row = await insertCollection(pool, { permid: await mintPermid(pool, 'COL'), personId, referenceId });
    f[key] = row.permid;
    return row;
  };
  const x = await col('x', rP.id);
  await insertAdditionalCollectionRef(pool, { collectionId: x.id, referenceId: rA.id, personId });
  await col('y', rA.id);
  await col('z', rQ.id);
  await col('v', rV1.id);
  const w = await col('w', rQ.id);
  await insertAdditionalCollectionRef(pool, { collectionId: w.id, referenceId: rV1.id, personId });
  await col('r', rX.id);

  // Schemas: S1 cites rP; S2 cites rQ and rA (additional).
  const schema = (title) => ({ title, year: '2023' });
  f.s1 = (await insertSchema(pool, { permid: await mintPermid(pool, 'SCH'), personId, schema: schema('S1'), referenceId: rP.id })).permid;
  const s2 = await insertSchema(pool, { permid: await mintPermid(pool, 'SCH'), personId, schema: schema('S2'), referenceId: rQ.id });
  f.s2 = s2.permid;
  await insertAdditionalSchemaRef(pool, { schemaId: s2.id, referenceId: rA.id, personId });

  // Authorities: A1 and A2 cite rP, A3 cites rQ.
  for (const [key, referenceId] of [['a1', rP.id], ['a2', rP.id], ['a3', rQ.id]]) {
    f[key] = (await insertAuthority(pool, { permid: await mintPermid(pool, 'AUT'), personId, referenceId })).permid;
  }
  // A removed collection and a removed authority cite rP: no list shows them, no count counts them.
  await insertCollection(pool, { permid: await mintPermid(pool, 'COL'), personId, referenceId: rP.id, removed: true });
  await insertAuthority(pool, { permid: await mintPermid(pool, 'AUT'), personId, referenceId: rP.id, removed: true });

  // Occurrences, all in collection X except O4 (in Z):
  //   O1: recorded in rP, never reidentified (both fields cite rP);
  //   O2: recorded in rP, reidentified in rA (2010), which wins;
  //   O3: recorded in rP, reidentified in rS (2005) and in rA (2010): rA wins, rS is superseded;
  //   O4: recorded in rP, in collection Z.
  const occ = async (key, collectionId, refs) => {
    const root = await mintPermid(pool, 'OCC');
    f[key] = root;
    await insertIdentification(pool, { permid: root, occurrencePermid: root, collectionId, referenceId: refs[0], personId });
    for (const referenceId of refs.slice(1)) {
      await insertIdentification(pool, { permid: await mintPermid(pool, 'OCC'), occurrencePermid: root, referenceId, personId });
    }
  };
  const zId = (await pool.query('SELECT id FROM collections WHERE permid = $1', [f.z])).rows[0].id;
  await occ('o1', x.id, [rP.id]);
  await occ('o2', x.id, [rP.id, rA.id]);
  await occ('o3', x.id, [rP.id, rS.id, rA.id]);
  await occ('o4', zId, [rP.id]);
  await pool.query('SELECT rebuild_occurrences()');

  // A new version of rV: the swing moves every FK on rV1, the child row's included.
  await insertRef(pool, { permid: f.rV, personId, reference: { title: 'Versioned v2', publicationYear: '2002' } });

  app = build({ pg: pool });
  await app.ready();
});

after(async () => {
  if (app) await app.close();
  if (db?.available) await db.teardown();
});

const COMPONENT = { collections: 'Collection', schemas: 'Schema', authorities: 'Authority', occurrences: 'Occurrence' };

/** Every permid a filtered list reaches, following `links.next`, each page checked against its component. */
async function reach(list, query, limit = 100) {
  const permids = [];
  let url = `/api/v1/${list}?${query}${query.includes('ids=') ? '' : `&limit=${limit}`}`;
  while (url) {
    const res = await app.inject({ method: 'GET', url });
    assert.equal(res.statusCode, 200, url);
    const body = res.json();
    assertPublished(COMPONENT[list], body.data);
    permids.push(...body.data.map((r) => r.permid));
    url = body.links.next ? new URL(body.links.next).pathname + new URL(body.links.next).search : null;
  }
  return permids;
}

test('collections: by primary, by additional, never twice; a reference no collection cites is empty', async (t) => {
  if (!db.available) return t.skip(db.reason);
  assert.deepEqual(await reach('collections', `reference=${f.rP}`), [f.x]);
  assert.deepEqual(await reach('collections', `reference=${f.rA}`), [f.x, f.y], 'additional on X, primary on Y');
  assert.deepEqual(await reach('collections', `reference=${f.rA}`, 1), [f.x, f.y], 'one page at a time');
  assert.deepEqual(await reach('collections', `reference=${f.rNone}`), []);
  assert.deepEqual(await reach('collections', 'reference=REF-999999-00'), [], 'a permid naming nothing');
  assert.deepEqual(await reach('collections', `reference=${f.rA}&ids=${f.y},${f.z}`), [f.y], 'composes with ids');
});

test('collections: the permid finds the reference through its head, after a new version and when removed', async (t) => {
  if (!db.available) return t.skip(db.reason);
  assert.deepEqual(await reach('collections', `reference=${f.rV}`), [f.v, f.w], 'primary and additional, both swung');
  assert.deepEqual(await reach('collections', `reference=${f.rX}`), [f.r], 'a removed reference still matches');
});

test('collections CSV: the rows are the JSON list\'s, paged and whole', async (t) => {
  if (!db.available) return t.skip(db.reason);
  for (const query of [`reference=${f.rA}&limit=100`, `reference=${f.rA}`]) {
    const res = await app.inject({ method: 'GET', url: `/api/v1/collections?${query}`, headers: { accept: 'text/csv' } });
    assert.equal(res.statusCode, 200, query);
    const { records } = readCsv(res.body);
    assert.deepEqual(records.map((r) => r.permid), [f.x, f.y], query);
  }
});

test('schemas: by primary and by additional', async (t) => {
  if (!db.available) return t.skip(db.reason);
  assert.deepEqual(await reach('schemas', `reference=${f.rP}`), [f.s1]);
  assert.deepEqual(await reach('schemas', `reference=${f.rA}`), [f.s2]);
  assert.deepEqual(await reach('schemas', `reference=${f.rQ}`), [f.s2]);
});

test('authorities: by their reference, every one reachable through the pages', async (t) => {
  if (!db.available) return t.skip(db.reason);
  assert.deepEqual(await reach('authorities', `reference=${f.rP}`, 1), [f.a1, f.a2]);
  assert.deepEqual(await reach('authorities', `reference=${f.rQ}`), [f.a3]);
  assert.deepEqual(await reach('authorities', `reference=${f.rA}`), []);
});

test('occurrences: by the root or the current winner, once each; not by a superseded identification', async (t) => {
  if (!db.available) return t.skip(db.reason);
  assert.deepEqual(await reach('occurrences', `reference=${f.rP}`), [f.o1, f.o2, f.o3, f.o4], 'the root; O1 once');
  assert.deepEqual(await reach('occurrences', `reference=${f.rP}`, 1), [f.o1, f.o2, f.o3, f.o4]);
  assert.deepEqual(await reach('occurrences', `reference=${f.rA}`), [f.o2, f.o3], 'the winner only');
  assert.deepEqual(await reach('occurrences', `reference=${f.rS}`), [], 'superseded');
  assert.deepEqual(await reach('occurrences', `reference=${f.rP}&collection=${f.z}`), [f.o4], 'composes with collection');

  const res = await app.inject({ method: 'GET', url: `/api/v1/occurrences/${f.o3}` });
  assert.equal(res.json().data.reference.permid, f.rP);
  assert.equal(res.json().data.identification.reference.permid, f.rA);
});

test('occurrences CSV: a filtered export has the JSON list\'s rows', async (t) => {
  if (!db.available) return t.skip(db.reason);
  const res = await app.inject({ method: 'GET', url: `/api/v1/occurrences?reference=${f.rA}`, headers: { accept: 'text/csv' } });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(readCsv(res.body).records.map((r) => r.permid), [f.o2, f.o3]);
});

const RELATIONS = ['authorities', 'collections', 'occurrences', 'schemas'];

test('citedBy: each count is the number of records its href lists', async (t) => {
  if (!db.available) return t.skip(db.reason);
  const expected = {
    rP: [2, 1, 4, 1], // two live authorities, X, O1-O4 (O1 once), S1
    rA: [0, 2, 2, 1], // X (additional) and Y, O2 and O3 by their winners, S2 (additional)
    rQ: [1, 2, 0, 1],
    rS: [0, 0, 0, 0], // cited only by a superseded identification
    rNone: [0, 0, 0, 0],
    rV: [0, 2, 0, 0], // through its new version's head
  };
  for (const [key, counts] of Object.entries(expected)) {
    const res = await app.inject({ method: 'GET', url: `/api/v1/references/${f[key]}` });
    assert.equal(res.statusCode, 200, key);
    const { citedBy } = res.json().data;
    assert.deepEqual(Object.keys(citedBy), RELATIONS, key);
    assert.deepEqual(RELATIONS.map((group) => citedBy[group].count), counts, key);
    for (const group of RELATIONS) {
      const href = new URL(citedBy[group].href);
      assert.equal(href.pathname + href.search, `/api/v1/${group}?reference=${f[key]}`, `${key} ${group}`);
      assert.equal((await reach(group, href.search.slice(1), 1)).length, citedBy[group].count, `${key} ${group}`);
    }
  }
});

test('citedBy: a list asked for it carries the single reads\' counts; a filled reference has none', async (t) => {
  if (!db.available) return t.skip(db.reason);
  const keys = ['rP', 'rA', 'rNone'];
  const ids = keys.map((key) => f[key]).join(',');
  const listed = (await app.inject({ method: 'GET', url: `/api/v1/references?ids=${ids}&include=citedBy` })).json().data;
  for (const record of listed) {
    const single = (await app.inject({ method: 'GET', url: `/api/v1/references/${record.permid}` })).json().data;
    assert.deepEqual(record, single);
  }
  const plain = (await app.inject({ method: 'GET', url: `/api/v1/references?ids=${ids}` })).json().data;
  assert.equal(plain.some((record) => 'citedBy' in record), false);

  const authority = (await app.inject({ method: 'GET', url: `/api/v1/authorities/${f.a1}` })).json().data;
  assert.equal(authority.reference.permid, f.rP);
  assert.equal('title' in authority.reference, true, 'filled');
  assert.equal('citedBy' in authority.reference, false);

  const csv = await app.inject({
    method: 'GET', url: `/api/v1/references?ids=${ids}&include=citedBy`, headers: { accept: 'text/csv' },
  });
  const rows = Object.fromEntries(readCsv(csv.body).records.map((r) => [r.permid, r]));
  assert.deepEqual(RELATIONS.map((group) => rows[f.rP][`citedBy.${group}.count`]), ['2', '1', '4', '1']);
});
