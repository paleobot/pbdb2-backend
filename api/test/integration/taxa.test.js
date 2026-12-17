import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { build, DEFAULT_PUBLIC_BASE_URL as BASE } from '../../src/app.js';
import {
  setupTestDb,
  mintPermid,
  mintPermids,
  seedPerson,
  insertRef,
  insertAuthority,
  insertTaxon,
} from './helpers.js';
import { assertPublished, assertEnvelope } from '../published.js';

/**
 * Taxa reads against a REAL PostgreSQL loaded with the backend schema.
 *
 * What only a real database can prove, and what the fake-pg suite therefore
 * cannot: that the `dictionaries`-schema joins resolve (those names are
 * schema-qualified and cannot pass through `bareIdent()`), that the ltree
 * column round-trips through the decoder, that the self-referential `accepted`
 * link resolves against the same table it is read from, and that a synonym's
 * chain correctly excludes the concept its own path ends at.
 *
 * Skips cleanly — never fails — when no database is reachable.
 */

let db;
let app;

// The fixture tree, root-ward:  Life > Animalia > Calymene > C. blumenbachii.
// Taxa are identified by their names' TXN permids, minted once the database exists.
let life;
let animalia;
let calymene;
let blumenbachii;
let synonym;

before(async () => {
  db = await setupTestDb();
  if (!db.available) return;
  [life, animalia, calymene, blumenbachii, synonym] = await mintPermids(db.pool, 'TXN', 5);

  const personId = await seedPerson(db.pool);
  const ref = await insertRef(db.pool, {
    permid: await mintPermid(db.pool, 'REF'),
    personId,
    reference: { title: 'On the Trilobites' },
  });
  const authority = await insertAuthority(db.pool, {
    permid: await mintPermid(db.pool, 'AUT'),
    personId,
    authority: { citation: 'Brongniart 1822', publishedInReference: false },
    referenceId: ref.id,
  });

  await insertTaxon(db.pool, {
    permid: life,
    name: 'Life',
    rank: 'unranked clade',
    conceptPath: [life],
  });
  await insertTaxon(db.pool, {
    permid: animalia,
    name: 'Animalia',
    rank: 'kingdom',
    containing: life,
    conceptPath: [life, animalia],
  });
  await insertTaxon(db.pool, {
    permid: calymene,
    name: 'Calymene',
    rank: 'genus',
    containing: animalia,
    conceptPath: [life, animalia, calymene],
  });
  await insertTaxon(db.pool, {
    permid: blumenbachii,
    name: 'Calymene blumenbachii',
    rank: 'species',
    containing: calymene,
    conceptPath: [life, animalia, calymene, blumenbachii],
    authorityId: authority.id,
  });

  // A synonym: a DIFFERENT row whose concept is `blumenbachii`. Its path ends at
  // that concept — which is another row's permid, not its own — so the decoder
  // must still exclude the final element.
  await insertTaxon(db.pool, {
    permid: synonym,
    name: 'Odontochile blumenbachii',
    rank: 'species',
    conceptPermid: blumenbachii,
    containing: calymene,
    conceptPath: [life, animalia, calymene, blumenbachii],
    nomenclaturalStatus: 'nomen dubium',
  });

  app = build({ pg: db.pool });
  await app.ready();
});

after(async () => {
  if (app) await app.close();
  if (db?.available) await db.teardown();
});

/** Flatten a nested chain into `[{rank, name, permid}]`, outermost first. */
function flatten(chain) {
  const out = [];
  for (let n = chain; n; n = n.containingTaxa) {
    out.push({ rank: n.rank, name: n.name, permid: n.permid, href: n.href });
  }
  return out;
}

test('dictionary values resolve to text from the dictionaries schema', async (t) => {
  if (!db.available) return t.skip(db.reason);

  const { data } = (
    await app.inject({ method: 'GET', url: `/api/v1/taxa/${blumenbachii}` })
  ).json();

  assert.equal(data.rank, 'species', 'rank joined from dictionaries.taxonomy_ranks');
  assert.equal(data.nomenclaturalStatus, null, 'no status recorded reads as null');

  const syn = (await app.inject({ method: 'GET', url: `/api/v1/taxa/${synonym}` })).json().data;
  assert.equal(syn.nomenclaturalStatus, 'nomen dubium', 'joined from nomenclatural_statuses');
  assertPublished('Taxon', [data, syn]);
});

test('a deep taxon carries its full chain, matching the adjacency walk', async (t) => {
  if (!db.available) return t.skip(db.reason);

  const { data } = (
    await app.inject({ method: 'GET', url: `/api/v1/taxa/${blumenbachii}` })
  ).json();

  // Outermost is the immediate container, nesting root-ward.
  assert.deepEqual(
    flatten(data.containingTaxa).map((n) => n.name),
    ['Calymene', 'Animalia', 'Life'],
  );

  // Independently walk `containing_concept_permid` — the PRIMARY representation
  // the path is derived from — and assert the API agrees with it.
  const { rows } = await db.pool.query(
    `WITH RECURSIVE up AS (
       SELECT permid, name, containing_concept_permid, 0 AS depth
         FROM taxa WHERE permid = $1
       UNION ALL
       SELECT t.permid, t.name, t.containing_concept_permid, up.depth + 1
         FROM taxa t JOIN up ON t.concept_permid = up.containing_concept_permid
                              AND t.permid = t.concept_permid
     )
     SELECT name FROM up WHERE depth > 0 ORDER BY depth`,
    [blumenbachii],
  );
  assert.deepEqual(
    flatten(data.containingTaxa).map((n) => n.name),
    rows.map((r) => r.name),
    'the path-derived chain equals the adjacency walk',
  );
});

test('chain entries carry hrefs into the taxa group', async (t) => {
  if (!db.available) return t.skip(db.reason);

  const { data } = (
    await app.inject({ method: 'GET', url: `/api/v1/taxa/${blumenbachii}` })
  ).json();

  for (const node of flatten(data.containingTaxa)) {
    assert.equal(node.href, `${BASE}/api/v1/taxa/${node.permid}`);
  }
});

test('a root taxon has a null chain', async (t) => {
  if (!db.available) return t.skip(db.reason);

  const { data } = (await app.inject({ method: 'GET', url: `/api/v1/taxa/${life}` })).json();
  assert.equal(data.containingTaxa, null);
  assert.equal(data.rank, 'unranked clade');
});

test('a synonym excludes the concept its own path ends at', async (t) => {
  if (!db.available) return t.skip(db.reason);

  const { data } = (await app.inject({ method: 'GET', url: `/api/v1/taxa/${synonym}` })).json();
  const chain = flatten(data.containingTaxa);

  // The path is [Life, Animalia, Calymene, blumenbachii] and ends at the
  // synonym's CONCEPT — a different row. It is still not an ancestor.
  assert.deepEqual(
    chain.map((n) => n.name),
    ['Calymene', 'Animalia', 'Life'],
  );
  assert.ok(!chain.some((n) => n.permid === blumenbachii), 'its concept is not its ancestor');
  assert.ok(!chain.some((n) => n.permid === synonym), 'nor is it its own ancestor');
});

test('accepted resolves self-referentially to a different taxon', async (t) => {
  if (!db.available) return t.skip(db.reason);

  const { data } = (await app.inject({ method: 'GET', url: `/api/v1/taxa/${synonym}` })).json();

  assert.equal(data.name, 'Odontochile blumenbachii');
  assert.deepEqual(data.accepted, {
    name: 'Calymene blumenbachii',
    permid: blumenbachii,
    href: `${BASE}/api/v1/taxa/${blumenbachii}`,
  });
});

test('an accepted name points at itself', async (t) => {
  if (!db.available) return t.skip(db.reason);

  const { data } = (
    await app.inject({ method: 'GET', url: `/api/v1/taxa/${blumenbachii}` })
  ).json();
  assert.equal(data.accepted.permid, blumenbachii);
});

test('the authority link resolves across groups', async (t) => {
  if (!db.available) return t.skip(db.reason);

  const { data } = (
    await app.inject({ method: 'GET', url: `/api/v1/taxa?ids=${blumenbachii}` })
  ).json();
  const [taxon] = data;

  assert.equal(taxon.authority.citation, 'Brongniart 1822');
  assert.ok(taxon.authority.href.startsWith(`${BASE}/api/v1/authorities/`), taxon.authority.href);
  assert.deepEqual(Object.keys(taxon.authority), ['permid', 'citation', 'href']);
  assert.deepEqual(Object.keys(taxon.accepted), ['permid', 'name', 'href']);
});

test('include=authority fills the link as the authority\'s own single read returns it', async (t) => {
  if (!db.available) return t.skip(db.reason);
  const get = async (url) => (await app.inject({ method: 'GET', url: `/api/v1${url}` })).json();

  const { data: [{ authority: stub }] } = await get(`/taxa?ids=${blumenbachii}`);
  const included = await get(`/taxa?ids=${blumenbachii}&include=authority`);
  assertEnvelope('list', 'Taxon', included);
  const { authority } = included.data[0];
  assert.deepEqual(authority, { ...(await get(`/authorities/${stub.permid}`)).data, href: stub.href });
  assert.equal(authority.reference.title, 'On the Trilobites');
  assert.equal(authority.publishedInReference, false, 'the flag beside the reference');

  // The single read's default.
  assert.deepEqual((await get(`/taxa/${blumenbachii}`)).data.authority, authority);
});

test('a taxon with no authority reads as null', async (t) => {
  if (!db.available) return t.skip(db.reason);

  const { data } = (await app.inject({ method: 'GET', url: `/api/v1/taxa/${life}` })).json();
  assert.equal(data.authority, null);
});

test('the list paginates and omits the chain unless asked', async (t) => {
  if (!db.available) return t.skip(db.reason);

  const first = (await app.inject({ method: 'GET', url: '/api/v1/taxa?limit=2' })).json();
  assertEnvelope('list', 'Taxon', first);
  assert.equal(first.data.length, 2);
  assert.ok(!('containingTaxa' in first.data[0]));
  assert.ok(first.links.next);

  // Following `next` reaches the rest without repeating.
  const second = (await app.inject({ method: 'GET', url: first.links.next })).json();
  const seen = [...first.data, ...second.data].map((r) => r.permid);
  assert.equal(new Set(seen).size, seen.length, 'no record appears on two pages');

  const included = (
    await app.inject({ method: 'GET', url: '/api/v1/taxa?limit=2&include=containingTaxa' })
  ).json();
  assertEnvelope('list', 'Taxon', included);
  assert.ok('containingTaxa' in included.data[0]);
});

test('a multi-entity read reports missing ids and accepts include=containingTaxa', async (t) => {
  if (!db.available) return t.skip(db.reason);

  const absent = await mintPermid(db.pool, 'TXN');
  const body = (
    await app.inject({
      method: 'GET',
      url: `/api/v1/taxa?ids=${blumenbachii},${absent}&include=containingTaxa`,
    })
  ).json();

  assert.equal(body.meta.requested, 2);
  assert.deepEqual(body.meta.missing, [absent]);
  assert.equal(body.data.length, 1);
  assert.equal(flatten(body.data[0].containingTaxa).length, 3);
});

test('a single read and an ids read with all its default includes return the same record', async (t) => {
  if (!db.available) return t.skip(db.reason);

  const single = (await app.inject({ method: 'GET', url: `/api/v1/taxa/${blumenbachii}` })).json();
  const asked = (
    await app.inject({ method: 'GET', url: `/api/v1/taxa/${blumenbachii}?include=containingTaxa` })
  ).json();
  const list = (
    await app.inject({
      method: 'GET', url: `/api/v1/taxa?ids=${blumenbachii}&include=containingTaxa,authority`,
    })
  ).json();

  assertEnvelope('single', 'Taxon', single);
  assertEnvelope('list', 'Taxon', list);
  assert.deepEqual(asked.data, single.data, 'the single read already includes containingTaxa');
  assert.equal(list.data.length, 1);
  assert.deepEqual(list.data[0], single.data);
});

test('write verbs are refused against a real database', async (t) => {
  if (!db.available) return t.skip(db.reason);

  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const res = await app.inject({ method, url: `/api/v1/taxa/${blumenbachii}` });
    assert.equal(res.statusCode, 405, method);
  }

  // And nothing was written.
  const { rows } = await db.pool.query('SELECT count(*)::int AS n FROM taxa');
  assert.equal(rows[0].n, 5, 'the fixture tree is untouched');
});
