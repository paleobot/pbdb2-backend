import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { setupTestDb, mintPermid, seedPerson, insertRef, insertCollection } from './helpers.js';

/**
 * The occurrences cache's `winning_identification_reference_id`
 * (add-reference-reverse-relations, occurrence-derivation): the rebuild records the
 * winning identification's reference beside the root's `reference_id`, keeps it
 * current, counts a change in it, and the version swing keeps it on the reference's
 * head. Against the real DDL; skips cleanly when no database is reachable.
 */

let db;
let personId;
let collectionId;

before(async () => {
  db = await setupTestDb();
  if (!db.available) return;
  personId = await seedPerson(db.pool);
  const ref = await insertRef(db.pool, { permid: await mintPermid(db.pool, 'REF'), personId, reference: { title: 'Collection ref' } });
  collectionId = (await insertCollection(db.pool, { permid: await mintPermid(db.pool, 'COL'), personId, referenceId: ref.id })).id;
});

after(async () => {
  if (db?.available) await db.teardown();
});

async function ref(title, publicationYear) {
  return insertRef(db.pool, { permid: await mintPermid(db.pool, 'REF'), personId, reference: { title, publicationYear } });
}

async function identify(occurrencePermid, referenceId, { root = false } = {}) {
  const permid = root ? occurrencePermid : await mintPermid(db.pool, 'OCC');
  await db.pool.query(
    `INSERT INTO identifications
       (permid, authorizer_person_id, enterer_person_id, occurrence_permid, collection_id, reference_id, identification)
     VALUES ($1, $2, $2, $3, $4, $5, '{"identification": {"genus": {"name": "Dielasma"}}}'::jsonb)`,
    [permid, personId, occurrencePermid, root ? collectionId : null, referenceId],
  );
}

const rebuild = async () => (await db.pool.query('SELECT rebuild_occurrences() AS changed')).rows[0].changed;
const cached = async (permid) =>
  (await db.pool.query(
    'SELECT reference_id, winning_identification_reference_id FROM occurrences WHERE permid = $1',
    [permid],
  )).rows[0];

test('the root wins: both columns name its reference; a reidentification wins: they differ', async (t) => {
  if (!db.available) return t.skip(db.reason);
  const a = await ref('A', '2000');
  const b = await ref('B', '2010');
  const solo = await mintPermid(db.pool, 'OCC');
  await identify(solo, a.id, { root: true });
  const reid = await mintPermid(db.pool, 'OCC');
  await identify(reid, a.id, { root: true });
  await identify(reid, b.id);
  await rebuild();

  assert.deepEqual(await cached(solo), { reference_id: a.id, winning_identification_reference_id: a.id });
  assert.deepEqual(await cached(reid), { reference_id: a.id, winning_identification_reference_id: b.id });
  assert.equal(await rebuild(), 0, 'a second rebuild changes nothing');
});

test('a new winner from another reference updates the column and counts as a change', async (t) => {
  if (!db.available) return t.skip(db.reason);
  const a = await ref('A2', '2000');
  const b = await ref('B2', '2005');
  const c = await ref('C2', '2020');
  const occ = await mintPermid(db.pool, 'OCC');
  await identify(occ, a.id, { root: true });
  await identify(occ, b.id);
  await rebuild();
  assert.equal((await cached(occ)).winning_identification_reference_id, b.id);

  await identify(occ, c.id);
  const changed = await rebuild();
  assert.ok(changed >= 1, 'the occurrence is counted as changed');
  assert.deepEqual(await cached(occ), { reference_id: a.id, winning_identification_reference_id: c.id });
  assert.equal(await rebuild(), 0);
});

test('a new version of the winning reference: the swing moves the column to the head', async (t) => {
  if (!db.available) return t.skip(db.reason);
  const a = await ref('A3', '2000');
  const b = await ref('B3', '2010');
  const occ = await mintPermid(db.pool, 'OCC');
  await identify(occ, a.id, { root: true });
  await identify(occ, b.id);
  await rebuild();

  const v2 = await insertRef(db.pool, { permid: b.permid, personId, reference: { title: 'B3 v2', publicationYear: '2010' } });
  assert.deepEqual(await cached(occ), { reference_id: a.id, winning_identification_reference_id: v2.id });
  assert.equal(await rebuild(), 0, 'the swing left the cache equal to the derivation');
});
