import { test } from 'node:test';
import assert from 'node:assert/strict';

import { build, DEFAULT_PUBLIC_BASE_URL as BASE } from '../src/app.js';
import { makeTaxaRepository } from '../src/lib/taxa-repository.js';
import { assertPublished, assertEnvelope } from './published.js';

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

/**
 * A fake pg that answers the two query shapes the taxa repository issues: the
 * breadcrumb fetch (matched by its `= ANY` predicate) and everything else.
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
  assert.equal(pg.calls.length, 2, 'one row read plus one pooled ancestor fetch — never per level');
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
      '`include` has an unknown name `synonyms`; this route accepts: `containingTaxa`',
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
      '`include` has an unknown name `classification`; this route accepts: `containingTaxa`',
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

test('a single read and an ids read with include=containingTaxa return the same record', async (t) => {
  const app = build({ pg: fakeTaxaPg() });
  t.after(() => app.close());

  const single = (await app.inject({ method: 'GET', url: `/api/v1/taxa/${OWN_CONCEPT}` })).json();
  const list = (
    await app.inject({ method: 'GET', url: `/api/v1/taxa?ids=${OWN_CONCEPT}&include=containingTaxa` })
  ).json();
  assert.equal(list.data.length, 1);
  assert.deepEqual(list.data[0], single.data);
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
