import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

import {
  insertAdditionalCollectionRef,
  insertAdditionalSchemaRef,
  insertCollection,
  insertRef,
  insertSchema,
  mintPermid,
  seedPerson,
  setupTestDb,
} from './helpers.js';

/**
 * The additional-references guarantees in db/02-core.sql
 * (openspec/specs/additional-refs-integrity): UNIQUE (parent, reference_id) on both
 * child tables, and deferred constraint triggers that refuse, at COMMIT, a child row
 * citing its parent's primary. One ephemeral database for the file; each test builds
 * its own references and parents.
 */
let ctx = { available: false, reason: 'not initialized' };
let personId;

before(async () => {
  ctx = await setupTestDb();
  if (ctx.available) personId = await seedPerson(ctx.pool);
});

after(async () => {
  if (ctx.teardown) await ctx.teardown();
});

const CHECK_VIOLATION = { code: '23514' };
const UNIQUE_VIOLATION = { code: '23505' };

async function refs(n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push(await insertRef(ctx.pool, { permid: await mintPermid(ctx.pool, 'REF'), personId, reference: { title: `R${i}` } }));
  }
  return out;
}

const newCollection = async (db, referenceId, permid) =>
  insertCollection(db, { permid: permid ?? (await mintPermid(ctx.pool, 'COL')), personId, referenceId });

const newSchema = async (db, referenceId) =>
  insertSchema(db, { permid: await mintPermid(ctx.pool, 'SCH'), personId, referenceId });

const childRefs = async (table, fk, parentId) =>
  (await ctx.pool.query(`SELECT reference_id FROM ${table} WHERE ${fk} = $1 ORDER BY reference_id`, [parentId]))
    .rows.map((r) => r.reference_id);

// Runs `body` in one transaction on its own client, and returns the COMMIT's promise.
async function inTransaction(body) {
  const client = await ctx.pool.connect();
  try {
    await client.query('BEGIN');
    await body(client);
    return await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

test('the primary inserted as an additional reference fails, for collections and schemas', async (t) => {
  if (!ctx.available) return t.skip(ctx.reason);
  const [a] = await refs(1);

  const col = await newCollection(ctx.pool, a.id);
  await assert.rejects(insertAdditionalCollectionRef(ctx.pool, { collectionId: col.id, referenceId: a.id, personId }), CHECK_VIOLATION);
  assert.deepEqual(await childRefs('additional_collection_refs', 'collection_id', col.id), [], 'nothing stored');

  const sch = await newSchema(ctx.pool, a.id);
  await assert.rejects(
    inTransaction((db) => insertAdditionalSchemaRef(db, { schemaId: sch.id, referenceId: a.id, personId })),
    CHECK_VIOLATION,
  );
  assert.deepEqual(await childRefs('additional_schema_refs', 'schema_id', sch.id), []);
});

test('the error names the child table, its row, the reference and the parent', async (t) => {
  if (!ctx.available) return t.skip(ctx.reason);
  const [a] = await refs(1);
  const col = await newCollection(ctx.pool, a.id);
  await assert.rejects(
    insertAdditionalCollectionRef(ctx.pool, { collectionId: col.id, referenceId: a.id, personId }),
    (err) => {
      assert.match(err.message, new RegExp(`^additional_collection_refs row \\d+ cites reference_id ${a.id}, the primary reference of collections row ${col.id}$`));
      return true;
    },
  );
});

test('a swap in one transaction commits', async (t) => {
  if (!ctx.available) return t.skip(ctx.reason);
  const [a, b, c] = await refs(3);
  const v1 = await newCollection(ctx.pool, a.id);
  await insertAdditionalCollectionRef(ctx.pool, { collectionId: v1.id, referenceId: b.id, personId });
  await insertAdditionalCollectionRef(ctx.pool, { collectionId: v1.id, referenceId: c.id, personId });

  let v2;
  await inTransaction(async (db) => {
    // v2 with primary B: the swing moves [B, C] onto v2, which breaks the rule until
    // B's row goes and A's arrives. Only the state at COMMIT is checked.
    v2 = await newCollection(db, b.id, v1.permid);
    await db.query('DELETE FROM additional_collection_refs WHERE collection_id = $1 AND reference_id = $2', [v2.id, b.id]);
    await insertAdditionalCollectionRef(db, { collectionId: v2.id, referenceId: a.id, personId });
  });

  const { rows: [head] } = await ctx.pool.query(
    'SELECT id, reference_id FROM collections WHERE permid = $1 AND succeeded_by_id IS NULL', [v1.permid]);
  assert.equal(head.id, v2.id);
  assert.equal(head.reference_id, b.id);
  assert.deepEqual(await childRefs('additional_collection_refs', 'collection_id', v2.id), [a.id, c.id].sort((x, y) => x - y));
  assert.deepEqual(await childRefs('additional_collection_refs', 'collection_id', v1.id), [], 'the swing moved them');
});

test('a swap left half-done fails at COMMIT and changes nothing', async (t) => {
  if (!ctx.available) return t.skip(ctx.reason);
  const [a, b, c] = await refs(3);
  const v1 = await newCollection(ctx.pool, a.id);
  await insertAdditionalCollectionRef(ctx.pool, { collectionId: v1.id, referenceId: b.id, personId });
  await insertAdditionalCollectionRef(ctx.pool, { collectionId: v1.id, referenceId: c.id, personId });

  await assert.rejects(inTransaction((db) => newCollection(db, b.id, v1.permid)), CHECK_VIOLATION);

  const { rows } = await ctx.pool.query('SELECT id FROM collections WHERE permid = $1', [v1.permid]);
  assert.deepEqual(rows.map((r) => r.id), [v1.id], 'v1 is still the only version');
  assert.deepEqual(await childRefs('additional_collection_refs', 'collection_id', v1.id), [b.id, c.id].sort((x, y) => x - y));
});

test('an in-place change of the primary to a child reference fails at COMMIT', async (t) => {
  if (!ctx.available) return t.skip(ctx.reason);
  const [a, b] = await refs(2);
  const col = await newCollection(ctx.pool, a.id);
  await insertAdditionalCollectionRef(ctx.pool, { collectionId: col.id, referenceId: b.id, personId });
  await assert.rejects(ctx.pool.query('UPDATE collections SET reference_id = $1 WHERE id = $2', [b.id, col.id]), CHECK_VIOLATION);

  const sch = await newSchema(ctx.pool, a.id);
  await insertAdditionalSchemaRef(ctx.pool, { schemaId: sch.id, referenceId: b.id, personId });
  await assert.rejects(ctx.pool.query('UPDATE schemas SET reference_id = $1 WHERE id = $2', [b.id, sch.id]), CHECK_VIOLATION);
});

test('a new version of a cited reference commits', async (t) => {
  if (!ctx.available) return t.skip(ctx.reason);
  const [a, b] = await refs(2);
  const col = await newCollection(ctx.pool, a.id);
  await insertAdditionalCollectionRef(ctx.pool, { collectionId: col.id, referenceId: b.id, personId });

  // Both pointers into each lineage swing together, in place.
  const b2 = await insertRef(ctx.pool, { permid: b.permid, personId, reference: { title: 'R1, edited' } });
  const a2 = await insertRef(ctx.pool, { permid: a.permid, personId, reference: { title: 'R0, edited' } });

  const { rows: [row] } = await ctx.pool.query('SELECT reference_id FROM collections WHERE id = $1', [col.id]);
  assert.equal(row.reference_id, a2.id);
  assert.deepEqual(await childRefs('additional_collection_refs', 'collection_id', col.id), [b2.id]);
});

test('a row inserted and deleted in one transaction is not checked', async (t) => {
  if (!ctx.available) return t.skip(ctx.reason);
  const [a] = await refs(1);
  const col = await newCollection(ctx.pool, a.id);
  await inTransaction(async (db) => {
    await insertAdditionalCollectionRef(db, { collectionId: col.id, referenceId: a.id, personId });
    await db.query('DELETE FROM additional_collection_refs WHERE collection_id = $1', [col.id]);
  });
  assert.deepEqual(await childRefs('additional_collection_refs', 'collection_id', col.id), []);
});

test('a duplicate (parent, reference) fails at once, on both tables', async (t) => {
  if (!ctx.available) return t.skip(ctx.reason);
  const [a, b] = await refs(2);

  const col = await newCollection(ctx.pool, a.id);
  await insertAdditionalCollectionRef(ctx.pool, { collectionId: col.id, referenceId: b.id, personId });
  await assert.rejects(insertAdditionalCollectionRef(ctx.pool, { collectionId: col.id, referenceId: b.id, personId }), UNIQUE_VIOLATION);

  const sch = await newSchema(ctx.pool, a.id);
  await insertAdditionalSchemaRef(ctx.pool, { schemaId: sch.id, referenceId: b.id, personId });
  await assert.rejects(insertAdditionalSchemaRef(ctx.pool, { schemaId: sch.id, referenceId: b.id, personId }), UNIQUE_VIOLATION);
});

test('a version swing moves child rows without a unique violation', async (t) => {
  if (!ctx.available) return t.skip(ctx.reason);
  const [a, b, c] = await refs(3);
  const v1 = await newCollection(ctx.pool, a.id);
  await insertAdditionalCollectionRef(ctx.pool, { collectionId: v1.id, referenceId: b.id, personId });
  await insertAdditionalCollectionRef(ctx.pool, { collectionId: v1.id, referenceId: c.id, personId });

  const v2 = await newCollection(ctx.pool, a.id, v1.permid);
  assert.deepEqual(await childRefs('additional_collection_refs', 'collection_id', v2.id), [b.id, c.id].sort((x, y) => x - y));
});
