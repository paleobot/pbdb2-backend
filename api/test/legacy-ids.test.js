/**
 * The `legacyIDs` include (resource-routes, "The `legacyIDs` include"): on no read
 * by default, there when asked for, never on a filled record. Occurrences and their
 * identifications are covered in occurrences.test.js, beside their fixtures.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { build } from '../src/app.js';
import { withLegacyIdsIf } from '../src/lib/legacy-ids.js';
import { assertEnvelope } from './published.js';
import { readCsv } from './csv-parse.js';

// Each group's first head was migrated (a PBot reference among them); its second was not.
const HEADS = {
  refs: [
    { permid: 'REF-1-00', payload: { publicationType: 'other', title: 'From PBot', publicationYear: '1990', legacyIDs: { pbotID: 'r1' } } },
    { permid: 'REF-2-00', payload: { publicationType: 'other', title: 'New here', publicationYear: '2026' } },
  ],
  authorities: [
    {
      permid: 'AUT-1-00', reference_id: '1',
      payload: { citation: 'Green 1974', descriptors: ['Green'], year: '1974', publishedInReference: true, legacyIDs: { oldpbdbIDs: ['1', '5'] } },
    },
    { permid: 'AUT-2-00', reference_id: '1', payload: { citation: 'New 2026', descriptors: ['New'], year: '2026', publishedInReference: true } },
  ],
  collections: [
    {
      id: '1', permid: 'COL-1-00', reference_id: '1', location: null,
      payload: {
        name: 'A quarry', legacyIDs: { oldpbdbID: '1' },
        location: { toponym: { administrativeArea: { admin0: 'US', admin1: 'US-MT' } }, scale: 'outcrop' },
      },
    },
    {
      id: '2', permid: 'COL-2-00', reference_id: '1', location: null,
      payload: { name: 'New here', location: { toponym: { administrativeArea: { admin0: 'US', admin1: 'US-MT' } }, scale: 'outcrop' } },
    },
  ],
  schemas: [
    { id: '1', permid: 'SCH-1-00', reference_id: '1', payload: { title: 'Leaves', year: '2023', legacyIDs: { pbotID: 's1' } } },
    { id: '2', permid: 'SCH-2-00', reference_id: '1', payload: { title: 'New here', year: '2026' } },
  ],
};
const TREE = {
  characters: [
    { id: 1, permid: 'CHR-1-00', payload: { name: 'Leaf', legacyIDs: { pbotID: 'c1' } }, sortOrder: 1, parentCharacterId: null },
    { id: 2, permid: 'CHR-2-00', payload: { name: 'Margin', legacyIDs: { pbotID: 'c2' } }, sortOrder: 1, parentCharacterId: 1 },
  ],
  states: [
    { id: 10, permid: 'STA-1-00', payload: { name: 'Toothed', legacyIDs: { pbotID: 't1' } }, quantitative: false, sortOrder: 1, parentCharacterId: 2, parentStateId: null },
    { id: 11, permid: 'STA-2-00', payload: { name: 'Serrate', legacyIDs: { pbotID: 't2' } }, quantitative: false, sortOrder: 1, parentCharacterId: null, parentStateId: 10 },
    { id: 12, permid: 'STA-3-00', payload: { name: 'New here' }, quantitative: false, sortOrder: 2, parentCharacterId: 2, parentStateId: null },
  ],
};

/** A fake pg answering each statement by its shape. Rows are cloned: the reads mutate them. */
const fakePg = () => ({
  async query(text, values = []) {
    if (text.includes('WITH RECURSIVE')) return { rows: [structuredClone(TREE)] };
    if (/count\(\*\)|additional_\w+_refs|^SELECT id, permid FROM refs/.test(text)) return { rows: [] };
    const [, table] = text.match(/ AS payload.* FROM "(\w+)"/) ?? [];
    if (!table) return { rows: [{ k: '1', v: 'REF-1-00', l0: 'From PBot', removed: false }] };
    let rows = HEADS[table];
    if (text.includes('WHERE permid = $1')) rows = rows.filter((r) => r.permid === values[0]);
    else if (text.includes('permid = ANY($1)')) rows = rows.filter((r) => values[0].includes(r.permid));
    return { rows: structuredClone(rows) };
  },
});

const app = (t) => {
  const instance = build({ pg: fakePg() });
  t.after(() => instance.close());
  return instance;
};
const get = (instance, url, accept) =>
  instance.inject({ method: 'GET', url, headers: accept ? { accept } : {} });

const GROUPS = [
  { group: 'references', component: 'Reference', rows: HEADS.refs },
  { group: 'authorities', component: 'Authority', rows: HEADS.authorities },
  { group: 'collections', component: 'Collection', rows: HEADS.collections },
  { group: 'schemas', component: 'Schema', rows: HEADS.schemas },
];

for (const { group, component, rows } of GROUPS) {
  test(`${group}: legacyIDs is absent by default and present when asked for, on every read`, async (t) => {
    const instance = app(t);
    const [migrated, fresh] = rows;
    const url = `/api/v1/${group}`;
    const reads = [
      [url, 'list'], [`${url}?ids=${migrated.permid},${fresh.permid}`, 'list'],
      [`${url}/${migrated.permid}`, 'single'], [`${url}/${fresh.permid}`, 'single'],
    ];
    for (const [read, kind] of reads) {
      const plain = (await get(instance, read)).json();
      const asked = (await get(instance, `${read}${read.includes('?') ? '&' : '?'}include=legacyIDs`)).json();
      assertEnvelope(kind, component, plain);
      assertEnvelope(kind, component, asked);
      for (const record of [plain.data].flat()) assert.equal('legacyIDs' in record, false, read);
      for (const record of [asked.data].flat()) {
        if (record.permid === migrated.permid) assert.deepEqual(record.legacyIDs, migrated.payload.legacyIDs, read);
        else assert.equal('legacyIDs' in record, false, `${read}: a record with none has no key`);
      }
      // The include adds the one field and changes nothing else.
      if (group === 'schemas' && kind === 'single') continue; // it also reaches the tree, below
      const stripped = [asked.data].flat().map(({ legacyIDs: _ids, ...rest }) => rest);
      assert.deepEqual(stripped, [plain.data].flat(), read);
    }
  });
}

test('one name covers a schema\'s whole tree', async (t) => {
  const instance = app(t);
  const nodes = (list = []) => list.flatMap((n) => [n, ...nodes(n.characters), ...nodes(n.states)]);

  const plain = (await get(instance, '/api/v1/schemas/SCH-1-00')).json().data;
  assert.equal(nodes(plain.characters).length, 5);
  for (const node of nodes(plain.characters)) assert.equal('legacyIDs' in node, false, node.permid);

  const asked = (await get(instance, '/api/v1/schemas/SCH-1-00?include=legacyIDs')).json().data;
  assert.deepEqual(asked.legacyIDs, { pbotID: 's1' });
  assert.deepEqual(
    Object.fromEntries(nodes(asked.characters).map((n) => [n.permid, n.legacyIDs?.pbotID])),
    { 'CHR-1-00': 'c1', 'CHR-2-00': 'c2', 'STA-1-00': 't1', 'STA-2-00': 't2', 'STA-3-00': undefined },
  );
});

test('a filled record never carries it, whatever the citing record was asked for', async (t) => {
  const instance = app(t);
  const [authority] = (await get(instance, '/api/v1/authorities?include=reference,legacyIDs')).json().data;
  assert.deepEqual(authority.legacyIDs, { oldpbdbIDs: ['1', '5'] });
  assert.equal(authority.reference.publicationType, 'other', 'the reference is filled');
  assert.equal('legacyIDs' in authority.reference, false);

  const collection = (await get(instance, '/api/v1/collections/COL-1-00?include=legacyIDs')).json().data;
  assert.equal(collection.primaryReference.publicationType, 'other', "filled by the single read's default");
  assert.equal('legacyIDs' in collection.primaryReference, false);
});

test('CSV has the columns only with the include, in schema order', async (t) => {
  const instance = app(t);
  const COLUMNS = {
    references: ['legacyIDs.oldpbdbID', 'legacyIDs.pbotID'],
    authorities: ['legacyIDs.oldpbdbIDs'],
    collections: ['legacyIDs.oldpbdbID', 'legacyIDs.pbotID'],
  };
  for (const [group, columns] of Object.entries(COLUMNS)) {
    const plain = readCsv((await get(instance, `/api/v1/${group}?limit=5`, 'text/csv')).body);
    const asked = readCsv((await get(instance, `/api/v1/${group}?limit=5&include=legacyIDs`, 'text/csv')).body);
    assert.equal(plain.header.some((name) => name.includes('legacyIDs')), false, group);
    assert.deepEqual(asked.header.filter((name) => !plain.header.includes(name)), columns, group);
  }
  const collections = readCsv((await get(instance, '/api/v1/collections?limit=5&include=legacyIDs', 'text/csv')).body);
  assert.equal(collections.header.at(-1), 'occurrences.count', 'before what the API appends');

  // Beside a link include: the citing record's columns, none under the link.
  const both = readCsv((await get(instance, '/api/v1/authorities?limit=5&include=reference,legacyIDs', 'text/csv')).body);
  assert.deepEqual(both.header.filter((name) => name.includes('legacyIDs')), ['legacyIDs.oldpbdbIDs']);
  assert.ok(both.header.includes('reference.publicationType'));
  assert.equal(both.records[0]['legacyIDs.oldpbdbIDs'], '1|5');
  assert.equal(both.records[1]['legacyIDs.oldpbdbIDs'], '');
});

test('RIS does not export it: a list refuses the include, a single read ignores it', async (t) => {
  const instance = app(t);
  const RIS = 'application/x-research-info-systems';
  const list = await get(instance, '/api/v1/references?include=legacyIDs&limit=5', RIS);
  assert.equal(list.statusCode, 400);
  assert.match(list.json().error.message, /`include=legacyIDs` is not available as application\/x-research-info-systems/);

  const plain = await get(instance, '/api/v1/references/REF-1-00', RIS);
  const asked = await get(instance, '/api/v1/references/REF-1-00?include=legacyIDs', RIS);
  assert.equal(asked.statusCode, 200);
  assert.equal(asked.body, plain.body);
});

test('with no database the stub authority follows the include set', async (t) => {
  const instance = build();
  t.after(() => instance.close());
  for (const url of ['/api/v1/authorities', '/api/v1/authorities/AUT-1-00']) {
    const [plain] = [(await get(instance, url)).json().data].flat();
    const [asked] = [(await get(instance, `${url}?include=legacyIDs`)).json().data].flat();
    assert.equal('legacyIDs' in plain, false, url);
    assert.deepEqual(asked.legacyIDs, { oldpbdbIDs: [] }, url);
  }
});

test('taxa have no legacyIDs and do not declare the include', async (t) => {
  const res = await get(app(t), '/api/v1/taxa?include=legacyIDs');
  assert.equal(res.statusCode, 400);
  assert.match(res.json().error.message, /unknown name `legacyIDs`; this route accepts: `containingTaxa`, `authority`$/);
});

test('withLegacyIdsIf keeps the field only when the set names it', () => {
  const record = () => ({ permid: 'x', legacyIDs: { pbotID: 'p' } });
  assert.deepEqual(withLegacyIdsIf(record(), new Set(['legacyIDs'])), record());
  assert.deepEqual(withLegacyIdsIf(record(), new Set(['reference'])), { permid: 'x' });
  assert.deepEqual(withLegacyIdsIf(record()), { permid: 'x' });
});
