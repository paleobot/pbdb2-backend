import { test } from 'node:test';
import assert from 'node:assert/strict';

import { build, DEFAULT_PUBLIC_BASE_URL as BASE } from '../src/app.js';
import { assertEnvelope } from './published.js';
import { readCsv } from './csv-parse.js';
import { publishedComponents } from '../src/lib/published-schemas.js';

/**
 * A reference's `citedBy` include (resource-routes, "A reference's `citedBy`
 * include"; add-reference-reverse-relations), driven with a fake postgres serving
 * reference heads and the four count queries. Every JSON response is validated
 * against the published `Reference`.
 */

const RELATIONS = ['authorities', 'collections', 'occurrences', 'schemas'];

const REFERENCE_HEADS = [
  { permid: 'REF-1-00', payload: { publicationType: 'journal article', title: 'Cited', publicationYear: '1974' } },
  { permid: 'REF-2-00', payload: { publicationType: 'other', title: 'Uncited', publicationYear: '1990' } },
];
// Per relation, the counts the fake database holds (REF-2-00 is cited by nothing).
const COUNTS = { authorities: { 'REF-1-00': 2 }, collections: { 'REF-1-00': 5 }, occurrences: { 'REF-1-00': 11 }, schemas: {} };

const isCount = (text) => text.includes('count(*)');
const isLookup = (text) => text.startsWith('SELECT id, permid FROM refs');
// The fake's refs ids: REF-1-00 is 1, REF-2-00 is 2.
const ID = { 'REF-1-00': '1', 'REF-2-00': '2' };

function fakePg() {
  const calls = [];
  return {
    calls,
    query: async (text, values) => {
      calls.push({ text, values });
      if (isLookup(text)) {
        return { rows: values[0].filter((permid) => ID[permid]).map((permid) => ({ id: ID[permid], permid })) };
      }
      if (isCount(text)) {
        const relation = RELATIONS.find((group) => text.includes(`FROM ${group} `));
        return {
          rows: Object.entries(COUNTS[relation])
            .filter(([permid]) => values[0].includes(ID[permid]))
            .map(([permid, n]) => ({ rid: ID[permid], n: String(n) })),
        };
      }
      if (text.includes('WHERE permid = $1')) return { rows: REFERENCE_HEADS.filter((r) => r.permid === values[0]) };
      const ids = text.match(/permid = ANY\(\$(\d)\)/);
      return { rows: ids ? REFERENCE_HEADS.filter((r) => values[Number(ids[1]) - 1].includes(r.permid)) : REFERENCE_HEADS };
    },
  };
}

const counts = (pg) => pg.calls.filter((c) => isCount(c.text));

const citedBy = (permid, values) =>
  Object.fromEntries(
    RELATIONS.map((group, i) => [group, { count: values[i], href: `${BASE}/api/v1/${group}?reference=${permid}` }]),
  );

async function get(app, url, headers = {}) {
  return app.inject({ method: 'GET', url, headers });
}

test('the single read carries citedBy last, its four relations in order, from four count queries', async (t) => {
  const pg = fakePg();
  const app = build({ pg });
  t.after(() => app.close());

  const body = (await get(app, '/api/v1/references/REF-1-00')).json();
  assertEnvelope('single', 'Reference', body);
  assert.deepEqual(body.data.citedBy, citedBy('REF-1-00', [2, 5, 11, 0]));
  assert.equal(Object.keys(body.data).at(-1), 'citedBy');
  assert.deepEqual(Object.keys(body.data.citedBy), RELATIONS);
  for (const group of RELATIONS) assert.deepEqual(Object.keys(body.data.citedBy[group]), ['count', 'href']);
  assert.equal(counts(pg).length, 4);

  // Asking for the default changes nothing.
  const asked = (await get(app, '/api/v1/references/REF-1-00?include=citedBy')).json();
  assert.deepEqual(asked.data, body.data);
});

test('a reference nothing cites has four zero counts', async (t) => {
  const app = build({ pg: fakePg() });
  t.after(() => app.close());

  const { data } = (await get(app, '/api/v1/references/REF-2-00')).json();
  assert.deepEqual(data.citedBy, citedBy('REF-2-00', [0, 0, 0, 0]));
});

test('a list carries citedBy only when asked, in four count queries whatever the page size', async (t) => {
  const pg = fakePg();
  const app = build({ pg });
  t.after(() => app.close());

  const plain = (await get(app, '/api/v1/references')).json();
  assertEnvelope('list', 'Reference', plain);
  assert.equal(plain.data.some((record) => 'citedBy' in record), false);
  assert.equal(counts(pg).length, 0, 'no count query without the include');

  for (const url of ['/api/v1/references?include=citedBy', '/api/v1/references?ids=REF-1-00,REF-2-00&include=citedBy']) {
    pg.calls.length = 0;
    const body = (await get(app, url)).json();
    assertEnvelope('list', 'Reference', body);
    assert.deepEqual(
      body.data.map((record) => record.citedBy),
      [citedBy('REF-1-00', [2, 5, 11, 0]), citedBy('REF-2-00', [0, 0, 0, 0])],
      url,
    );
    assert.equal(counts(pg).length, 4, url);
    // One lookup of the page's ids, then each count over all of them.
    assert.equal(pg.calls.filter((c) => isLookup(c.text)).length, 1, url);
    for (const call of counts(pg)) assert.deepEqual([...call.values[0]].sort(), ['1', '2']);
  }
});

test('the stub reads carry citedBy, every count 0, where the include set has it', async (t) => {
  const app = build();
  t.after(() => app.close());

  const single = (await get(app, '/api/v1/references/REF-9-00')).json();
  assertEnvelope('single', 'Reference', single);
  assert.deepEqual(single.data.citedBy, citedBy('REF-9-00', [0, 0, 0, 0]));

  assert.equal('citedBy' in (await get(app, '/api/v1/references')).json().data[0], false);
  const list = (await get(app, '/api/v1/references?include=citedBy')).json();
  assertEnvelope('list', 'Reference', list);
  assert.deepEqual(list.data[0].citedBy, citedBy(list.data[0].permid, [0, 0, 0, 0]));
});

test('the published Reference describes citedBy; ReferenceLink does not', () => {
  const components = Object.fromEntries(publishedComponents().map((c) => [c.$id, c]));
  const { citedBy: published } = components.Reference.properties;
  assert.equal(published.readOnly, true);
  assert.equal(components.Reference.required?.includes('citedBy') ?? false, false);
  assert.deepEqual(Object.keys(published.properties), RELATIONS);
  assert.deepEqual(published.required, RELATIONS);
  for (const group of RELATIONS) {
    assert.deepEqual(published.properties[group].required, ['count', 'href']);
    assert.equal(published.properties[group].properties.count.type, 'integer');
  }
  // A filled reference never carries it; the link component describes the rest of the record.
  assert.equal('citedBy' in components.ReferenceLink.properties, false);
  assert.ok('publicationYear' in components.ReferenceLink.properties);
});

test('CSV: the four count columns end the header only with include=citedBy', async (t) => {
  const app = build({ pg: fakePg() });
  t.after(() => app.close());
  const csv = { accept: 'text/csv' };

  const plain = readCsv((await get(app, '/api/v1/references', csv)).body);
  assert.equal(plain.header.some((column) => column.startsWith('citedBy')), false);

  const res = await get(app, '/api/v1/references?include=citedBy', csv);
  assert.equal(res.statusCode, 200);
  const { header, records } = readCsv(res.body);
  assert.deepEqual(header.slice(-4), RELATIONS.map((group) => `citedBy.${group}.count`));
  assert.equal(header.some((column) => column.endsWith('.href')), false);
  assert.deepEqual(header.slice(0, -4), plain.header);
  assert.deepEqual(RELATIONS.map((group) => records[0][`citedBy.${group}.count`]), ['2', '5', '11', '0']);
});

test('RIS is unchanged, and include=citedBy is not served as RIS', async (t) => {
  const pg = fakePg();
  const app = build({ pg });
  t.after(() => app.close());
  const ris = { accept: 'application/x-research-info-systems' };

  for (const url of ['/api/v1/references/REF-1-00', '/api/v1/references']) {
    const res = await get(app, url, ris);
    assert.equal(res.statusCode, 200, url);
    assert.doesNotMatch(res.body, /citedBy|reference=|\b11\b/, url);
  }
  const refused = await get(app, '/api/v1/references?include=citedBy', ris);
  assert.equal(refused.statusCode, 400);
  assert.match(refused.json().error.message, /`include=citedBy` is not available as application\/x-research-info-systems/);
});
