import { test } from 'node:test';
import assert from 'node:assert/strict';

import { build, DEFAULT_PUBLIC_BASE_URL as BASE } from '../src/app.js';
import { makeTaxaRepository } from '../src/lib/taxa-repository.js';
import { assertPublished, assertEnvelope } from './published.js';
import { readCsv } from './csv-parse.js';

/**
 * The taxa resource: the API's first read-only, non-JSONB, non-version-chained
 * group. These cover what makes it different — the SQL it must NOT emit, the
 * 405 surface, the containing chain and its per-endpoint rules — driven through
 * `app.inject()` over a fake pg, so no database is required.
 */

// One depth-3 taxon with a real-shaped ltree path. The last element is its own
// concept, which must never appear in its own chain.
const OWN_CONCEPT = 'TXN-69296-73';
const PARENT = 'TXN-52941-56';
const GRANDPARENT = 'TXN-28595-53';
const PATH = [GRANDPARENT, PARENT, OWN_CONCEPT].join('.');

const TAXON = {
  permid: OWN_CONCEPT,
  name: 'Calymene blumenbachii',
  rank: 'species',
  nomenclaturalStatus: null,
  classification_path: PATH,
  authority: { citation: 'Brongniart 1822', permid: 'AUT-1-33' },
  accepted: { name: 'Calymene blumenbachii', permid: OWN_CONCEPT },
};

const ANCESTORS = [
  { concept_permid: GRANDPARENT, permid: GRANDPARENT, name: 'Trilobita', rank: 'class' },
  { concept_permid: PARENT, permid: PARENT, name: 'Calymene', rank: 'genus' },
];

// The taxon's authority and its reference, as their own routes' repositories read them.
// The name was not published in the reference, as for half of the migrated taxa.
const AUTHORITY_HEADS = [{
  permid: 'AUT-1-33', reference_id: '7',
  payload: {
    citation: 'Brongniart 1822', descriptors: ['Brongniart'], year: '1822', publishedInReference: false,
    legacyIDs: { oldpbdbIDs: ['1'] },
  },
}];
const REFERENCE_HEADS = [{
  permid: 'REF-7-00',
  payload: {
    publicationType: 'other', title: 'Trilobites revised', authors: [{ familyName: 'Hall', givenName: 'J.' }, { familyName: 'Lee' }],
    publicationYear: '1950', legacyIDs: { oldpbdbID: '7' },
  },
}];
const REFS_ROWS = [{ k: '7', v: 'REF-7-00', l0: 'Trilobites revised', removed: false }];

/**
 * A fake pg that answers the query shapes a taxa read issues: the breadcrumb fetch
 * (matched by its `= ANY` predicate), the authority and reference reads its includes
 * make, and the taxa rows.
 *
 * Rows are cloned per call. Hydration mutates the records it is handed, and a
 * real driver hands back fresh objects each query — a fake that shared
 * references would leak one test's hrefs into the next.
 */
function fakeTaxaPg({ taxa = [TAXON], ancestors = ANCESTORS } = {}) {
  const calls = [];
  const clone = (rows) => rows.map((row) => structuredClone(row));
  return {
    calls,
    query: async (text, values) => {
      calls.push({ text, values });
      if (/concept_permid = ANY/.test(text)) return { rows: clone(ancestors) };
      const byPermid = (rows) => clone(rows.filter((r) => [values[0]].flat().includes(r.permid)));
      if (text.includes('"authority" AS payload')) return { rows: byPermid(AUTHORITY_HEADS) };
      if (text.includes('"reference" AS payload')) return { rows: byPermid(REFERENCE_HEADS) };
      if (text.includes('FROM "refs"')) return { rows: clone(REFS_ROWS) };
      return { rows: clone(taxa) };
    },
  };
}

test('descriptor links and the chain start with the configured base', async (t) => {
  const base = 'https://pbdb2.example.org/base';
  const app = build({ pg: fakeTaxaPg(), publicBaseUrl: base });
  t.after(() => app.close());

  const { data } = (await app.inject({ method: 'GET', url: `/api/v1/taxa/${OWN_CONCEPT}` })).json();
  assert.equal(data.authority.href, `${base}/api/v1/authorities/AUT-1-33`);
  assert.equal(data.accepted.href, `${base}/api/v1/taxa/${OWN_CONCEPT}`);
  assert.equal(data.containingTaxa.href, `${base}/api/v1/taxa/${PARENT}`);
  assert.equal(data.containingTaxa.containingTaxa.href, `${base}/api/v1/taxa/${GRANDPARENT}`);
});

test('taxa single read returns the representation with a nested chain', async (t) => {
  const app = build({ pg: fakeTaxaPg() });
  t.after(() => app.close());

  const res = await app.inject({ method: 'GET', url: `/api/v1/taxa/${OWN_CONCEPT}` });
  assert.equal(res.statusCode, 200);

  const body = res.json();
  assertEnvelope('single', 'Taxon', body);
  const { data, meta } = body;
  assert.equal(meta.type, 'taxon');
  assert.equal(data.permid, OWN_CONCEPT);
  assert.equal(data.name, 'Calymene blumenbachii');
  assert.equal(data.rank, 'species');
  assert.equal(data.nomenclaturalStatus, null);

  // Links carry their own group's href; the chain points back into taxa.
  assert.equal(data.authority.href, `${BASE}/api/v1/authorities/AUT-1-33`);
  assert.equal(data.accepted.href, `${BASE}/api/v1/taxa/${OWN_CONCEPT}`);

  // Outermost chain entry is the IMMEDIATE container, nesting root-ward.
  assert.equal(data.containingTaxa.name, 'Calymene');
  assert.equal(data.containingTaxa.rank, 'genus');
  assert.equal(data.containingTaxa.href, `${BASE}/api/v1/taxa/${PARENT}`);
  assert.equal(data.containingTaxa.containingTaxa.name, 'Trilobita');
  assert.equal(data.containingTaxa.containingTaxa.containingTaxa, null, 'root ends the chain');
});

test('a taxon never appears in its own containing chain', async (t) => {
  const app = build({ pg: fakeTaxaPg() });
  t.after(() => app.close());

  const { data } = (
    await app.inject({ method: 'GET', url: `/api/v1/taxa/${OWN_CONCEPT}` })
  ).json();

  const chain = [];
  for (let n = data.containingTaxa; n; n = n.containingTaxa) chain.push(n.permid);
  assert.ok(!chain.includes(OWN_CONCEPT), 'the path ends at its own concept, never an ancestor');
});

test('the classification path is machinery, never part of the representation', async (t) => {
  const app = build({ pg: fakeTaxaPg() });
  t.after(() => app.close());

  const { data } = (
    await app.inject({ method: 'GET', url: `/api/v1/taxa/${OWN_CONCEPT}` })
  ).json();
  assert.ok(!('classification_path' in data));
  assert.ok(!('classificationPath' in data));
});

test('a missing taxon is a structured 404', async (t) => {
  const app = build({ pg: fakeTaxaPg({ taxa: [] }) });
  t.after(() => app.close());

  const res = await app.inject({ method: 'GET', url: '/api/v1/taxa/nope' });
  assert.equal(res.statusCode, 404);
  assert.equal(res.json().error.statusCode, 404);
});

test('taxa reads emit no version-chain and no soft-removal predicate', async (t) => {
  const pg = fakeTaxaPg();
  const app = build({ pg });
  t.after(() => app.close());

  await app.inject({ method: 'GET', url: `/api/v1/taxa/${OWN_CONCEPT}` });
  const [{ text }] = pg.calls;

  // `succeeded_by_id` does not exist on taxa — emitting it is a 42703, not a
  // degradation. `removed` exists but is never written by rebuild_taxa().
  assert.doesNotMatch(text, /succeeded_by_id/);
  assert.doesNotMatch(text, /t\.removed/);
  assert.doesNotMatch(text, /preceded_by_id/);
});

test('taxa reads select no internal ids and no opinion provenance', async (t) => {
  const pg = fakeTaxaPg();
  const app = build({ pg });
  t.after(() => app.close());

  await app.inject({ method: 'GET', url: `/api/v1/taxa/${OWN_CONCEPT}` });
  const select = pg.calls[0].text.slice(0, pg.calls[0].text.indexOf('FROM taxa'));

  assert.doesNotMatch(select, /winning_/, 'opinion provenance is never projected');
  assert.doesNotMatch(select, /original_permid/);
  assert.doesNotMatch(select, /accepted_spelling_permid/);
  assert.doesNotMatch(select, /\bt\.id\b/, 'the serial id is never projected');
});

test('the ancestor fetch pins permid = concept_permid', async (t) => {
  const pg = fakeTaxaPg();
  const app = build({ pg });
  t.after(() => app.close());

  await app.inject({ method: 'GET', url: `/api/v1/taxa/${OWN_CONCEPT}` });
  const breadcrumbs = pg.calls.find((c) => /concept_permid = ANY/.test(c.text));

  // Load-bearing: a concept is shared by up to 88 rows (synonyms and alternate
  // spellings), so matching on concept_permid alone fans one chain level out
  // into every synonym of it.
  assert.match(breadcrumbs.text, /t\.permid = t\.concept_permid/);
});

test('the chain costs one extra query regardless of depth', async (t) => {
  const pg = fakeTaxaPg();
  const app = build({ pg });
  t.after(() => app.close());

  await app.inject({ method: 'GET', url: `/api/v1/taxa/${OWN_CONCEPT}` });
  const taxaReads = pg.calls.filter((c) => c.text.includes('FROM taxa'));
  assert.equal(taxaReads.length, 2, 'one row read plus one pooled ancestor fetch — never per level');
});

test('the list omits the chain by default and includes it on request', async (t) => {
  const app = build({ pg: fakeTaxaPg() });
  t.after(() => app.close());

  const bare = (await app.inject({ method: 'GET', url: '/api/v1/taxa' })).json();
  assertEnvelope('list', 'Taxon', bare);
  assert.ok(!('containingTaxa' in bare.data[0]), 'omitted by default — ~457 kB per page');

  const included = (
    await app.inject({ method: 'GET', url: '/api/v1/taxa?include=containingTaxa' })
  ).json();
  assertEnvelope('list', 'Taxon', included);
  assert.equal(included.data[0].containingTaxa.name, 'Calymene');
  assert.equal(included.data[0].containingTaxa.href, `${BASE}/api/v1/taxa/${PARENT}`);
});

test('whitespace, empty entries and a repeated name in include are ignored', async (t) => {
  const app = build({ pg: fakeTaxaPg() });
  t.after(() => app.close());

  const res = await app.inject({
    method: 'GET',
    url: '/api/v1/taxa?include=%20containingTaxa%20,,containingTaxa',
  });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().data[0].containingTaxa.name, 'Calymene');
});

test('the containingTaxa include is accepted alongside ids', async (t) => {
  const app = build({ pg: fakeTaxaPg() });
  t.after(() => app.close());

  // Unlike limit/cursor, which `ids` rejects: a multi-entity read is a list and
  // carries list semantics, so it accepts the same includes.
  const res = await app.inject({
    method: 'GET',
    url: `/api/v1/taxa?ids=${OWN_CONCEPT}&include=containingTaxa`,
  });
  assert.equal(res.statusCode, 200);

  const body = res.json();
  assert.equal(body.meta.requested, 1);
  assert.deepEqual(body.meta.missing, []);
  assert.equal(body.data[0].containingTaxa.name, 'Calymene');
});

test('an unknown include name is rejected, naming it and the accepted ones', async (t) => {
  const app = build({ pg: fakeTaxaPg() });
  t.after(() => app.close());

  for (const url of ['/api/v1/taxa?include=synonyms', `/api/v1/taxa/${OWN_CONCEPT}?include=containingTaxa,synonyms`]) {
    const res = await app.inject({ method: 'GET', url });
    assert.equal(res.statusCode, 400, url);
    assert.equal(
      res.json().error.message,
      '`include` has an unknown name `synonyms`; this route accepts: `containingTaxa`, `authority`',
    );
  }
});

test('the former include name classification is rejected like any unknown name', async (t) => {
  const app = build({ pg: fakeTaxaPg() });
  t.after(() => app.close());

  // Renamed to the field it adds (rename-classification-include), with no alias.
  for (const url of ['/api/v1/taxa?include=classification', `/api/v1/taxa/${OWN_CONCEPT}?include=classification`]) {
    const res = await app.inject({ method: 'GET', url });
    assert.equal(res.statusCode, 400, url);
    assert.equal(
      res.json().error.message,
      '`include` has an unknown name `classification`; this route accepts: `containingTaxa`, `authority`',
    );
  }
});

test('an include with no name, or sent twice, is rejected', async (t) => {
  const app = build({ pg: fakeTaxaPg() });
  t.after(() => app.close());

  for (const query of ['include=', 'include=,', 'include=%20', 'include']) {
    const res = await app.inject({ method: 'GET', url: `/api/v1/taxa?${query}` });
    assert.equal(res.statusCode, 400, query);
    assert.equal(res.json().error.message, '`include` must have a value');
  }

  const repeated = await app.inject({
    method: 'GET',
    url: '/api/v1/taxa?include=containingTaxa&include=containingTaxa',
  });
  assert.equal(repeated.statusCode, 400);
  assert.equal(repeated.json().error.message, '`include` must be sent once, with a single value');
});

test('the retired includeContainingTaxa is an unrecognized parameter that points at include', async (t) => {
  const app = build({ pg: fakeTaxaPg() });
  t.after(() => app.close());

  const res = await app.inject({ method: 'GET', url: '/api/v1/taxa?includeContainingTaxa=true' });
  assert.equal(res.statusCode, 400);
  assert.equal(
    res.json().error.message,
    'Unrecognized query parameter: `includeContainingTaxa`. This resource accepts `ids`, `limit`, `cursor`, `include`',
  );
});

test('the single read carries the chain by default, and include=containingTaxa changes nothing', async (t) => {
  const app = build({ pg: fakeTaxaPg() });
  t.after(() => app.close());

  const plain = await app.inject({ method: 'GET', url: `/api/v1/taxa/${OWN_CONCEPT}` });
  const asked = await app.inject({ method: 'GET', url: `/api/v1/taxa/${OWN_CONCEPT}?include=containingTaxa` });
  assert.equal(asked.statusCode, 200);
  assert.equal(plain.json().data.containingTaxa.name, 'Calymene');
  // `links.self` echoes the request, so only the record is compared.
  assert.deepEqual(asked.json().data, plain.json().data);
});

test('a single read and an ids read with all its default includes return the same record', async (t) => {
  const app = build({ pg: fakeTaxaPg() });
  t.after(() => app.close());

  const single = (await app.inject({ method: 'GET', url: `/api/v1/taxa/${OWN_CONCEPT}` })).json();
  const list = (
    await app.inject({
      method: 'GET', url: `/api/v1/taxa?ids=${OWN_CONCEPT}&include=containingTaxa,authority`,
    })
  ).json();
  assert.equal(list.data.length, 1);
  assert.deepEqual(list.data[0], single.data);
});

// ---------- the authority include (taxa-include-authority) ----------

const AUTHORITY_STUB = { permid: 'AUT-1-33', citation: 'Brongniart 1822', href: `${BASE}/api/v1/authorities/AUT-1-33` };
const without = (record, key) => Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));
const authorityReads = (pg) => pg.calls.filter((c) => c.text.includes('"authority" AS payload'));

test('a list\'s authority: a stub by default, then filled with its reference, as its own single read returns it', async (t) => {
  const pg = fakeTaxaPg();
  const app = build({ pg });
  t.after(() => app.close());
  const get = async (url) => (await app.inject({ method: 'GET', url: `/api/v1${url}` })).json();

  const plain = await get('/taxa');
  assertEnvelope('list', 'Taxon', plain);
  assert.deepEqual(plain.data[0].authority, AUTHORITY_STUB);
  assert.equal(authorityReads(pg).length, 0, 'no include, no authority read');

  const included = await get('/taxa?include=authority');
  assertEnvelope('list', 'Taxon', included);
  const { authority } = included.data[0];
  assert.deepEqual(without(authority, 'href'), (await get('/authorities/AUT-1-33')).data);
  assert.equal(authority.href, AUTHORITY_STUB.href);
  // The reference never comes without the flag that says what it is.
  assert.equal(authority.reference.publicationType, 'other');
  assert.equal(authority.publishedInReference, false);
  for (const record of [authority, authority.reference]) assert.equal('legacyIDs' in record, false);
});

test('authority.reference is not an include name', async (t) => {
  const app = build({ pg: fakeTaxaPg() });
  t.after(() => app.close());
  const res = await app.inject({ method: 'GET', url: '/api/v1/taxa?include=authority.reference' });
  assert.equal(res.statusCode, 400);
  assert.match(res.json().error.message, /unknown name `authority\.reference`; this route accepts: `containingTaxa`, `authority`$/);
});

test('the single read fills the authority and its reference by default, reading each once', async (t) => {
  const pg = fakeTaxaPg();
  const app = build({ pg });
  t.after(() => app.close());

  const body = (await app.inject({ method: 'GET', url: `/api/v1/taxa/${OWN_CONCEPT}` })).json();
  assertEnvelope('single', 'Taxon', body);
  const { authority } = body.data;
  assert.equal(authority.year, '1822');
  assert.equal(authority.publishedInReference, false);
  assert.equal(authority.reference.publicationYear, '1950');
  assert.equal(authority.reference.href, `${BASE}/api/v1/references/REF-7-00`);
  assert.equal(authorityReads(pg).length, 1);
  assert.equal(pg.calls.filter((c) => c.text.includes('"reference" AS payload')).length, 1);

  const asked = (await app.inject({ method: 'GET', url: `/api/v1/taxa/${OWN_CONCEPT}?include=authority` })).json();
  assert.deepEqual(asked.data, body.data);
});

test('a null authority stays null, and an authority no longer current keeps its stub', async (t) => {
  const gone = { ...TAXON, permid: 'TXN-9-00', authority: { citation: 'Gone 1900', permid: 'AUT-9-00' } };
  const app = build({ pg: fakeTaxaPg({ taxa: [{ ...TAXON, authority: null }, gone] }) });
  t.after(() => app.close());
  const { data } = (await app.inject({ method: 'GET', url: '/api/v1/taxa?include=authority' })).json();
  assert.equal(data[0].authority, null);
  assert.deepEqual(data[1].authority, { permid: 'AUT-9-00', citation: 'Gone 1900', href: `${BASE}/api/v1/authorities/AUT-9-00` });
});

test('CSV with include=authority has the authority\'s columns and its reference\'s; the chain is still a 400', async (t) => {
  const app = build({ pg: fakeTaxaPg() });
  t.after(() => app.close());
  const get = (url) => app.inject({ method: 'GET', url: `/api/v1${url}`, headers: { accept: 'text/csv' } });
  const csv = async (url) => readCsv((await get(url)).body);
  const ofAuthority = (name) => name.startsWith('authority.');

  const plain = await csv('/taxa?limit=5');
  assert.deepEqual(plain.header.filter(ofAuthority), ['authority.permid', 'authority.citation']);

  const authorities = (await csv('/authorities?limit=5&include=reference')).header;
  const included = await csv('/taxa?limit=5&include=authority');
  assert.deepEqual(included.header.filter(ofAuthority), authorities.map((name) => `authority.${name}`));
  assert.equal(included.header.some((name) => name.endsWith('href') || name.includes('legacyIDs')), false);
  const rest = (header) => header.filter((name) => !ofAuthority(name));
  assert.deepEqual(rest(included.header), rest(plain.header));

  const [row] = included.records;
  assert.equal(row['authority.year'], '1822');
  assert.equal(row['authority.publishedInReference'], 'false');
  assert.equal(row['authority.reference.authors.familyName'], 'Hall|Lee');
  assert.equal(row['accepted.permid'], OWN_CONCEPT);

  for (const include of ['containingTaxa', 'authority,containingTaxa']) {
    const refused = await get(`/taxa?limit=5&include=${include}`);
    assert.equal(refused.statusCode, 400, include);
    assert.match(refused.json().error.message, /include=containingTaxa/);
  }
});

test('a root taxon has a null chain', async (t) => {
  const root = { ...TAXON, classification_path: OWN_CONCEPT.replaceAll('-', '_') };
  const app = build({ pg: fakeTaxaPg({ taxa: [root], ancestors: [] }) });
  t.after(() => app.close());

  const { data } = (
    await app.inject({ method: 'GET', url: `/api/v1/taxa/${OWN_CONCEPT}` })
  ).json();
  assert.equal(data.containingTaxa, null);
});

test('taxa lists are paginated on the same terms as every other group', async (t) => {
  const many = Array.from({ length: 3 }, (_, i) => ({
    ...TAXON,
    permid: `TXN-${i + 1}-00`,
    classification_path: PATH,
  }));
  const app = build({ pg: fakeTaxaPg({ taxa: many }) });
  t.after(() => app.close());

  const res = await app.inject({ method: 'GET', url: '/api/v1/taxa?limit=2' });
  assert.equal(res.statusCode, 200);

  const body = res.json();
  assert.equal(body.data.length, 2, 'the extra row answers "is there more?", never data');
  assert.ok(body.links.next, 'a further page is linked');
  assert.equal(body.links.prev, null, 'the first page has no predecessor');
});

test('taxa declares no field filters, so a taxon attribute is an unknown param', async (t) => {
  const app = build({ pg: fakeTaxaPg() });
  t.after(() => app.close());

  const res = await app.inject({ method: 'GET', url: '/api/v1/taxa?rank=genus' });
  assert.equal(res.statusCode, 400);
  assert.match(res.json().error.message, /rank/);
});

test('meta carries the standard envelope fields: the type alone', async (t) => {
  const app = build({ pg: fakeTaxaPg() });
  t.after(() => app.close());

  const { meta } = (
    await app.inject({ method: 'GET', url: `/api/v1/taxa/${OWN_CONCEPT}` })
  ).json();

  // Uniform with every other resource: no single read carries removed/version
  // placeholders (tidy-response-shape), and for taxa they could never apply.
  assert.deepEqual(meta, { type: 'taxon' });
});

test('the repository is a plain module, usable without the route layer', async () => {
  const repo = makeTaxaRepository({ pg: fakeTaxaPg() });
  const taxon = await repo.readHead(OWN_CONCEPT);

  // No href anywhere: the persistence layer stays HTTP-agnostic, and hydration
  // happens at the route boundary.
  assert.equal(taxon.authority.href, undefined);
  assert.equal(taxon.containingTaxa.href, undefined);
  assert.equal(taxon.containingTaxa.name, 'Calymene');
});

test('the published Taxon describes a taxon with no authority, a root and a status', async (t) => {
  const root = { ...TAXON, authority: null, nomenclaturalStatus: 'nomen dubium', classification_path: OWN_CONCEPT.replaceAll('-', '_') };
  const app = build({ pg: fakeTaxaPg({ taxa: [root], ancestors: [] }) });
  t.after(() => app.close());

  const { data } = (await app.inject({ method: 'GET', url: `/api/v1/taxa/${OWN_CONCEPT}` })).json();
  assert.equal(data.containingTaxa, null);
  assertPublished('Taxon', data);
  // A stray field anywhere in the chain is outside the contract.
  const crumb = { permid: PARENT, name: 'Calymene', rank: 'genus', href: 'x', containingTaxa: null };
  assertPublished('Taxon', { ...data, containingTaxa: crumb });
  assert.throws(() => assertPublished('Taxon', { ...data, containingTaxa: { ...crumb, extra: 1 } }));
});
