import { test } from 'node:test';
import assert from 'node:assert/strict';

import { build, DEFAULT_PUBLIC_BASE_URL as BASE } from '../src/app.js';
import { makeReadRepository } from '../src/lib/repository.js';
import { referenceSource } from '../../payloadSchemas/reference.schema.js';
import { RESOURCE_DESCRIPTORS } from '../src/lib/resource-tables.js';

/**
 * DB-backed reads, driven with NO database: `build({ pg })` injects a fake
 * postgres client so the repository/route logic runs in-process. This keeps the
 * default `npm test` database-free while still exercising the real read path
 * (the integration tier verifies behavior against actual PostgreSQL + triggers).
 */
function fakePg(handler) {
  const calls = [];
  return {
    calls,
    query: async (text, values) => {
      calls.push({ text, values });
      return handler(text, values);
    },
  };
}

test('DB-backed single read returns the head record in the envelope', async (t) => {
  const pg = fakePg(() => ({
    rows: [{ permid: 'ref-1', payload: { title: 'On Trilobites', year: '1959' } }],
  }));
  const app = build({ pg });
  t.after(() => app.close());

  const res = await app.inject({ method: 'GET', url: '/api/v1/references/ref-1' });
  assert.equal(res.statusCode, 200);

  const body = res.json();
  assert.equal(body.data.permid, 'ref-1');
  assert.equal(body.data.title, 'On Trilobites');
  // The query filters to the current, non-removed head, bound by permid.
  const single = pg.calls.find((c) => c.text.includes('WHERE permid = $1'));
  assert.ok(single, 'a permid-bound head query ran');
  assert.match(single.text, /succeeded_by_id IS NULL/);
  assert.match(single.text, /NOT COALESCE\(removed, false\)/);
  assert.deepEqual(single.values, ['ref-1']);
});

test('DB-backed single read with no head returns a structured 404', async (t) => {
  const pg = fakePg(() => ({ rows: [] }));
  const app = build({ pg });
  t.after(() => app.close());

  const res = await app.inject({ method: 'GET', url: '/api/v1/references/does-not-exist' });
  assert.equal(res.statusCode, 404);

  const body = res.json();
  assert.ok(body.error, 'error body is structured');
  assert.equal(body.error.statusCode, 404);
  assert.match(body.error.message, /does-not-exist/);
});

test('DB-backed list returns the mapped heads with counts', async (t) => {
  const pg = fakePg(() => ({
    rows: [
      { permid: 'ref-1', payload: { title: 'Alpha' } },
      { permid: 'ref-2', payload: { title: 'Beta' } },
    ],
  }));
  const app = build({ pg });
  t.after(() => app.close());

  const res = await app.inject({ method: 'GET', url: '/api/v1/references' });
  assert.equal(res.statusCode, 200);

  const body = res.json();
  assert.ok(Array.isArray(body.data));
  assert.equal(body.data.length, 2);
  assert.equal(body.meta.returned, 2);
  assert.deepEqual(
    body.data.map((d) => d.permid),
    ['ref-1', 'ref-2'],
  );
});

test('reads expose only permid + payload — no internal ids or chain columns leak', async (t) => {
  // The single read's `citedBy` counts find nothing citing it.
  const pg = fakePg((text) => ({
    rows: text.includes('count(*)') ? [] : [{ permid: 'ref-1', payload: { title: 'On Trilobites', year: '1959' } }],
  }));
  const app = build({ pg });
  t.after(() => app.close());

  const res = await app.inject({ method: 'GET', url: '/api/v1/references/ref-1' });
  const { data } = res.json();
  assert.deepEqual(Object.keys(data).sort(), ['citedBy', 'permid', 'title', 'year']);
  for (const forbidden of ['id', 'preceded_by_id', 'succeeded_by_id', 'removed']) {
    assert.ok(!(forbidden in data), `${forbidden} must not be exposed`);
  }
});

// A schema head as the source path selects it (id and reference_id are bigints,
// so strings), one child row citing another reference, and the tree query's row:
// a character holding a quantitative state and a qualitative one.
const SCHEMA_HEAD = { id: '4', permid: 'sch-1', payload: { title: 'Leaf architecture', year: '2023' }, reference_id: '7' };
const SCHEMA_TREE_ROW = {
  characters: [
    { id: 1, permid: 'chr-1', payload: { name: 'Margin' }, sortOrder: 1, parentCharacterId: null },
  ],
  states: [
    { id: 11, permid: 'stt-2', payload: { name: 'Length' }, quantitative: true, sortOrder: 2, parentCharacterId: 1, parentStateId: null },
    { id: 10, permid: 'stt-1', payload: { name: 'Entire' }, quantitative: false, sortOrder: 1, parentCharacterId: 1, parentStateId: null },
  ],
};

function schemasPg() {
  return fakePg((text, values) => {
    if (text.includes('WITH RECURSIVE')) return { rows: values[0] === 'sch-1' ? [SCHEMA_TREE_ROW] : [] };
    if (text.includes('FROM "additional_schema_refs"')) return { rows: [{ parent: '4', id: '1', reference_id: '8' }] };
    if (text.includes('FROM "refs"')) {
      return {
        rows: [{ k: '7', v: 'ref-7', l0: 'Primary', removed: false }, { k: '8', v: 'ref-8', l0: 'Additional', removed: false }]
          .filter((r) => values[0].includes(r.k)),
      };
    }
    return { rows: [SCHEMA_HEAD].filter((r) => r.permid === values[0]) };
  });
}

test('schemas single read: the repository head, then the tree, each node merged', async (t) => {
  const pg = schemasPg();
  const app = build({ pg });
  t.after(() => app.close());

  const res = await app.inject({ method: 'GET', url: '/api/v1/schemas/sch-1' });
  assert.equal(res.statusCode, 200);

  const { data } = res.json();
  assert.equal(data.permid, 'sch-1');
  assert.equal(data.title, 'Leaf architecture');
  assert.equal(data.characters.length, 1);

  const char = data.characters[0];
  assert.equal(char.permid, 'chr-1');
  assert.equal(char.name, 'Margin');
  assert.deepEqual(char.states.map((s) => [s.permid, s.quantitative]), [['stt-1', false], ['stt-2', true]]);

  // Heads, their child rows, the refs they cite, the primary reference's fill
  // (the single read's default include), then the tree: no link columns.
  const [head, children, refs, fill, tree] = pg.calls;
  assert.match(head.text, /^SELECT permid, "schema" AS payload, id, "reference_id" FROM "schemas" WHERE permid = \$1/);
  assert.match(children.text, /FROM "additional_schema_refs" WHERE "schema_id" = ANY\(\$1\)/);
  assert.match(refs.text, /FROM "refs"/);
  assert.match(fill.text, /^SELECT permid, "reference" AS payload FROM "refs" .*permid = ANY\(\$1\)/);
  assert.deepEqual(fill.values[0], ['ref-7']);
  assert.match(tree.text, /WITH RECURSIVE/);
  assert.equal(pg.calls.length, 5);
  for (const leaked of ['reference_id', 'json_build_object(\'title\'', 'additional_schema_refs']) {
    assert.equal(tree.text.includes(leaked), false, `the tree query selects no ${leaked}`);
  }

  // No node carries a storage internal.
  const internals = ['id', 'reference_id', 'parent_schema_id', 'parent_character_id', 'parent_state_id', 'sort_order',
    'sortOrder', 'parentCharacterId', 'parentStateId'];
  for (const node of [data, char, ...char.states]) {
    for (const forbidden of internals) assert.ok(!(forbidden in node), `${forbidden} must not be exposed`);
  }
  assert.equal('quantitative' in char, false, 'a character has no quantitative');
});

test('schemas single read with no head returns a structured 404', async (t) => {
  const pg = fakePg(() => ({ rows: [] }));
  const app = build({ pg });
  t.after(() => app.close());

  const res = await app.inject({ method: 'GET', url: '/api/v1/schemas/missing' });
  assert.equal(res.statusCode, 404);
  assert.equal(res.json().error.statusCode, 404);
  assert.equal(pg.calls.length, 1, 'the head read answers it; no tree query runs');
});

test('specimens read stays stubbed and never touches the database', async (t) => {
  const pg = fakePg(() => {
    throw new Error('specimens must not query the database');
  });
  const app = build({ pg });
  t.after(() => app.close());

  const res = await app.inject({ method: 'GET', url: '/api/v1/specimens/spc-1' });
  assert.equal(res.statusCode, 200);
  assert.equal(pg.calls.length, 0, 'no query should have run for specimens');
});

test('a repository without a payload source is refused, naming its table', () => {
  const pg = fakePg(() => {
    throw new Error('no query may run');
  });
  assert.throws(
    () => makeReadRepository({ pg, table: 'collections', jsonbColumn: 'collection' }),
    /Resource table 'collections' has no payload source/,
  );
  assert.equal(pg.calls.length, 0);
});

test('a filter naming an unknown match kind is refused when the repository is built', () => {
  const pg = fakePg(() => {
    throw new Error('no query may run');
  });
  assert.throws(
    () => makeReadRepository({
      pg, table: 'refs', jsonbColumn: 'reference', source: referenceSource,
      filters: { title: { jsonPath: 'title', op: 'like' } },
    }),
    /Unknown field-filter op 'like'/,
  );
  assert.equal(pg.calls.length, 0);
});

test('reference on collections: one bound permid, primary or additional, composed with ids and the cursor', async () => {
  const pg = fakePg(() => ({ rows: [] }));
  const repository = makeReadRepository({ pg, ...RESOURCE_DESCRIPTORS.collections });
  await repository.readHeads({
    ids: ['COL-1-00', 'COL-2-00'],
    fields: { reference: 'REF-7-00' },
    page: { limit: 5, cursor: { permid: 'COL-1-00', direction: 'next' } },
  });
  const [head] = pg.calls;
  const ref = String.raw`\(SELECT id FROM refs WHERE permid = \$2 AND succeeded_by_id IS NULL\)`;
  assert.match(
    head.text,
    new RegExp(
      String.raw`AND permid = ANY\(\$1\) AND id IN \(SELECT id FROM "collections" WHERE "reference_id" = ${ref} ` +
        String.raw`UNION SELECT "collection_id" FROM "additional_collection_refs" WHERE "reference_id" = ${ref}\) ` +
        String.raw`AND permid_no > \$3 ORDER BY permid_no ASC LIMIT \$4`,
    ),
  );
  assert.deepEqual(head.values, [['COL-1-00', 'COL-2-00'], 'REF-7-00', '1', 6]);
});

test('reference on schemas reads its own child table; on authorities, the one column', async () => {
  const pg = fakePg(() => ({ rows: [] }));
  await makeReadRepository({ pg, ...RESOURCE_DESCRIPTORS.schemas }).readHeads({ fields: { reference: 'REF-7-00' } });
  await makeReadRepository({ pg, ...RESOURCE_DESCRIPTORS.authorities }).readHeads({ fields: { reference: 'REF-7-00' } });
  const [schemas, authorities] = pg.calls.filter((c) => c.text.includes('ORDER BY permid_no'));
  assert.match(schemas.text, /UNION SELECT "schema_id" FROM "additional_schema_refs" WHERE "reference_id" = \(SELECT id FROM refs/);
  assert.match(
    authorities.text,
    /WHERE succeeded_by_id IS NULL AND NOT COALESCE\(removed, false\) AND "reference_id" = \(SELECT id FROM refs WHERE permid = \$1 AND succeeded_by_id IS NULL\) ORDER BY/,
  );
  assert.doesNotMatch(authorities.text, /UNION/);
  assert.deepEqual(authorities.values, ['REF-7-00', 101]);
});

test('a reference filter naming a child table the descriptor does not list is refused when built', () => {
  const pg = fakePg(() => {
    throw new Error('no query may run');
  });
  const { collections } = RESOURCE_DESCRIPTORS;
  assert.throws(
    () => makeReadRepository({
      pg, ...collections,
      filters: { reference: { ...collections.filters.reference, children: ['additional_colection_refs'] } },
    }),
    /Filter 'reference' on 'collections' names child table 'additional_colection_refs', which the descriptor does not list/,
  );
});

test('enriched single read carries href hydrated from the route prefix', async (t) => {
  // Collections' links are covered in test/source-reads.test.js.
  const app = build({ pg: schemasPg() });
  t.after(() => app.close());

  const res = await app.inject({ method: 'GET', url: '/api/v1/schemas/sch-1' });
  const { data } = res.json();
  assert.deepEqual(data.primaryReference, { permid: 'ref-7', title: 'Primary', href: `${BASE}/api/v1/references/ref-7` });
  assert.deepEqual(data.additionalReferences, [{ permid: 'ref-8', title: 'Additional', href: `${BASE}/api/v1/references/ref-8` }]);
});

test('stub reads expose the enriched reference shape with href (no DB configured)', async (t) => {
  const app = build(); // no pg → stub path
  t.after(() => app.close());

  const authority = (await app.inject({ method: 'GET', url: '/api/v1/authorities/aut-x' })).json().data;
  assert.equal(authority.reference.title, 'Stub reference');
  assert.equal(authority.reference.href, `${BASE}/api/v1/references/ref-00000000`);

  const collection = (await app.inject({ method: 'GET', url: '/api/v1/collections/col-x' })).json().data;
  assert.equal(collection.primaryReference.href, `${BASE}/api/v1/references/ref-00000000`);
  assert.deepEqual(collection.additionalReferences, []);

  const schema = (await app.inject({ method: 'GET', url: '/api/v1/schemas/sch-x' })).json().data;
  assert.deepEqual(schema.primaryReference, {
    permid: 'ref-00000000', title: 'Stub reference', href: `${BASE}/api/v1/references/ref-00000000`,
  });
  assert.deepEqual(schema.additionalReferences, []);
  assert.equal(schema.characters[0].states[0].quantitative, false);
});
