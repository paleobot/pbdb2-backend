import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Validator } from '@seriousme/openapi-schema-validator';

import { build } from '../src/app.js';
import { publishedComponents } from '../src/lib/published-schemas.js';
import { referenceSource } from '../../payloadSchemas/reference.schema.js';
import { assertPublished } from './published.js';

/**
 * The API description (api-description): an OpenAPI 3.1 document generated
 * from the route schemas. Built with no database, as `npm test` runs, so the
 * document checked here is the one a deployment serves.
 */

let app;
let doc;

before(async () => {
  app = build();
  const res = await app.inject({ method: 'GET', url: '/api/v1/openapi.json' });
  assert.equal(res.statusCode, 200);
  doc = res.json();
});
after(() => app.close());

const RESOURCES = ['authorities', 'collections', 'occurrences', 'references', 'schemas', 'taxa'];

test('the document is valid OpenAPI 3.1 and is not enveloped', async () => {
  assert.match(doc.openapi, /^3\.1\./);
  const result = await new Validator().validate(doc);
  assert.equal(result.valid, true, JSON.stringify(result.errors));
  for (const key of ['data', 'meta', 'links']) assert.equal(key in doc, false, key);
});

test('its paths are exactly the GET operations discovery reaches, single reads included', async () => {
  const reached = new Set();
  const walk = async (path) => {
    reached.add(path);
    const { data } = (await app.inject({ method: 'GET', url: path })).json();
    for (const { href } of Object.values(data.resources)) {
      const child = new URL(href).pathname;
      if (RESOURCES.includes(child.split('/').pop())) {
        reached.add(child).add(`${child}/{permid}`);
      } else {
        await walk(child);
      }
    }
  };
  await walk('/');
  // The nested reads are reached through each embedded identification's href.
  reached.add('/api/v1/occurrences/{permid}/identifications');
  reached.add('/api/v1/occurrences/{permid}/identifications/{identificationPermid}');

  assert.deepEqual(Object.keys(doc.paths).sort(), [...reached].sort());
  for (const [path, operations] of Object.entries(doc.paths)) {
    assert.deepEqual(Object.keys(operations), ['get'], `${path}: GET only`);
    assert.ok(operations.get.responses['200'], `${path}: describes its 200`);
  }
  assert.equal(Object.keys(doc.paths).some((p) => p.includes('specimens')), false);
});

test('a list documents its filters and bounds', () => {
  const params = Object.fromEntries(doc.paths['/api/v1/references'].get.parameters.map((p) => [p.name, p]));
  assert.deepEqual(Object.keys(params), [
    'ids', 'limit', 'cursor', 'publicationType', 'doi', 'title', 'authors', 'firstAuthor', 'publicationYear',
    'journalTitle', 'seriesTitle', 'bookTitle', 'publisher', 'publicationCity', 'bookType', 'include',
  ]);
  assert.deepEqual(params.publicationType.schema.enum, referenceSource.properties.publicationType.enum);
  assert.equal(params.limit.schema.type, 'integer');
  assert.equal(params.limit.schema.minimum, 1);
  assert.equal(params.limit.schema.maximum, 1000);
  assert.match(params.ids.description, /100/);
  assert.match(params.ids.description, /`limit` or `cursor`/);
  assert.match(params.cursor.description, /links\.next/);
});

test('an include is documented as a comma-separated array of its names, on the list and the single read', () => {
  const list = doc.paths['/api/v1/taxa'].get.parameters;
  const single = doc.paths['/api/v1/taxa/{permid}'].get.parameters;
  for (const params of [list, single]) {
    const include = params.find((p) => p.name === 'include');
    assert.equal(include.in, 'query');
    assert.equal(include.style, 'form');
    assert.equal(include.explode, false);
    assert.equal(include.schema.type, 'array');
    assert.deepEqual(include.schema.items.enum, ['containingTaxa', 'authority']);
    assert.equal(params.some((p) => p.name === 'includeContainingTaxa'), false);
  }
  const description = (params) => params.find((p) => p.name === 'include').description;
  assert.match(description(single), /always includes `containingTaxa`, `authority`/);
  for (const params of [list, single]) assert.match(description(params), /published only when the authority's `publishedInReference` is true/);
  // The include is named after its field, but stays findable by the word "classification".
  for (const params of [list, single]) assert.match(description(params), /classification/);
  assert.doesNotMatch(description(list), /always includes/);

  // References declare one include their read builds itself, a single-read default.
  const references = doc.paths['/api/v1/references'].get.parameters;
  const reference = doc.paths['/api/v1/references/{permid}'].get.parameters;
  for (const params of [references, reference]) {
    assert.deepEqual(params.find((p) => p.name === 'include').schema.items.enum, ['citedBy', 'legacyIDs']);
  }
  assert.match(description(reference), /always includes `citedBy`/);
  assert.doesNotMatch(description(references), /always includes/);
});

test('collections and schemas document the reference includes, the primary a default on the single read only', () => {
  for (const group of ['collections', 'schemas']) {
    const list = doc.paths[`/api/v1/${group}`].get.parameters.find((p) => p.name === 'include');
    const single = doc.paths[`/api/v1/${group}/{permid}`].get.parameters.find((p) => p.name === 'include');
    for (const include of [list, single]) {
      assert.deepEqual(include.schema.items.enum, ['primaryReference', 'additionalReferences', 'legacyIDs'], group);
      assert.equal(include.style, 'form');
      assert.equal(include.explode, false);
      assert.match(include.description, /`additionalReferences`: each additional reference's full record/);
    }
    assert.match(single.description, /always includes `primaryReference`, so/, group);
    assert.doesNotMatch(single.description, /always includes `primaryReference`, `additionalReferences`/);
    assert.doesNotMatch(list.description, /always includes/, group);
  }
});

test('authorities document the reference include, a default on the single read only', () => {
  const list = doc.paths['/api/v1/authorities'].get.parameters.find((p) => p.name === 'include');
  const single = doc.paths['/api/v1/authorities/{permid}'].get.parameters.find((p) => p.name === 'include');
  for (const include of [list, single]) {
    assert.deepEqual(include.schema.items.enum, ['reference', 'legacyIDs']);
    assert.equal(include.style, 'form');
    assert.equal(include.explode, false);
    assert.match(include.description, /full record/);
  }
  assert.match(single.description, /always includes `reference`/);
  assert.doesNotMatch(list.description, /always includes/);
});

test('ReferenceLink carries the reference\'s fields, optional; AuthorityLink the authority\'s', () => {
  const schemas = doc.components.schemas;
  const reference = schemas.ReferenceLink;
  for (const field of ['permid', 'title', 'href', 'publicationType', 'authors', 'publicationYear', 'doi']) {
    assert.ok(field in reference.properties, field);
  }
  // Fields only the target's own includes add: a filled reference never has them.
  for (const field of ['legacyIDs', 'citedBy']) assert.equal(field in reference.properties, false, field);
  assert.deepEqual(reference.required, ['permid']);
  assert.match(reference.description, /When the read includes the reference/);
  const authority = schemas.AuthorityLink;
  assert.deepEqual(Object.keys(authority.properties), [
    'permid', 'citation', 'href', 'reference', 'descriptors', 'year', 'publishedInReference',
  ]);
  assert.match(JSON.stringify(authority.properties.reference), /ReferenceLink/);
  assert.deepEqual(authority.required, ['permid']);
  assert.match(authority.description, /When the read includes the authority.*\?ids=\{permid\}&include=reference` returns it/);
});

test('occurrences document five includes, none a default', () => {
  for (const path of ['/api/v1/occurrences', '/api/v1/occurrences/{permid}']) {
    const include = doc.paths[path].get.parameters.find((p) => p.name === 'include');
    assert.deepEqual(
      include.schema.items.enum,
      ['collection', 'reference', 'identification.reference', 'acceptedTaxon.containingTaxa', 'legacyIDs'],
      path,
    );
    assert.equal(include.style, 'form');
    assert.equal(include.explode, false);
    assert.doesNotMatch(include.description, /always includes/, path);
    assert.match(include.description, /Nothing is included unless named here/, path);
    assert.match(include.description, /`identification\.taxon`\) always has the same classification/, path);
  }
});

test('legacyIDs is an include, never a default, wherever a record has it, and its field says so', () => {
  const groups = ['references', 'authorities', 'collections', 'schemas', 'occurrences'].map((group) => `/api/v1/${group}`);
  const paths = [
    ...groups, ...groups.map((path) => `${path}/{permid}`),
    '/api/v1/occurrences/{permid}/identifications',
    '/api/v1/occurrences/{permid}/identifications/{identificationPermid}',
  ];
  for (const path of paths) {
    const include = doc.paths[path].get.parameters.find((p) => p.name === 'include');
    assert.ok(include.schema.items.enum.includes('legacyIDs'), path);
    assert.match(include.description, /`legacyIDs`: .*permid already holds its Classic number/, path);
    assert.doesNotMatch(include.description, /always includes [^.]*legacyIDs/, path);
  }
  for (const name of ['Reference', 'Authority', 'Collection', 'Schema', 'Character', 'State', 'Occurrence', 'Identification']) {
    const component = doc.components.schemas[name];
    assert.match(component.properties.legacyIDs.description, /Present only with `include=legacyIDs`/, name);
    assert.equal((component.required ?? []).includes('legacyIDs'), false, name);
  }
});

test('CollectionLink carries the collection\'s fields; TaxonLink only the chain an include adds', () => {
  const schemas = doc.components.schemas;
  const collection = schemas.CollectionLink;
  for (const field of ['permid', 'name', 'href', 'location', 'primaryReference', 'occurrences']) {
    assert.ok(field in collection.properties, field);
  }
  assert.match(collection.description, /When the read includes the collection, the link also carries/);
  assert.match(collection.description, /\?ids=\{permid\}` returns it/);
  const taxon = schemas.TaxonLink;
  assert.deepEqual(Object.keys(taxon.properties), ['permid', 'name', 'href', 'containingTaxa']);
  assert.match(taxon.description, /followed by `\.containingTaxa` adds that field/);
  for (const link of [collection, taxon]) assert.deepEqual(link.required, ['permid']);
});

const RIS = 'application/x-research-info-systems';
const JSON_CSV = ['application/json', 'text/csv'];

test('the five large lists document a CSV response beside JSON; nothing else does', () => {
  const CSV_LISTS = ['/api/v1/authorities', '/api/v1/collections', '/api/v1/occurrences', '/api/v1/references', '/api/v1/taxa'];
  for (const [path, { get }] of Object.entries(doc.paths)) {
    const content = get.responses['200'].content ?? {};
    if (CSV_LISTS.includes(path)) {
      const expected = path === '/api/v1/references' ? [...JSON_CSV, RIS] : JSON_CSV;
      assert.deepEqual(Object.keys(content), expected, path);
      assert.equal(content['text/csv'].schema.type, 'string', path);
      assert.match(content['text/csv'].schema.description, /Without `limit` the response holds the whole result/, path);
      assert.match(get.responses['200'].description, /whole result unless `limit` is sent/, path);
    } else {
      assert.equal('text/csv' in content, false, path);
    }
  }
});

test('the references list and single read document RIS; nothing else does (ris-output)', () => {
  const list = doc.paths['/api/v1/references'].get.responses['200'];
  assert.deepEqual(Object.keys(list.content), ['application/json', 'text/csv', RIS]);
  assert.equal(list.content[RIS].schema.type, 'string');
  assert.match(list.content[RIS].schema.description, /RIS, for reference managers/);
  assert.match(list.description, /whole result unless `limit` is sent/);

  const single = doc.paths['/api/v1/references/{permid}'].get.responses['200'];
  assert.deepEqual(Object.keys(single.content), ['application/json', RIS]);
  assert.equal(single.content[RIS].schema.type, 'string');
  assert.match(single.content[RIS].schema.description, /RIS, for reference managers/);
  assert.ok(single.content['application/json'].schema, 'the JSON envelope is still documented');

  for (const [path, { get }] of Object.entries(doc.paths)) {
    if (path === '/api/v1/references' || path === '/api/v1/references/{permid}') continue;
    assert.equal(RIS in (get.responses['200'].content ?? {}), false, path);
  }
});

test('each shared-field filter on references documents its match rule', () => {
  const params = Object.fromEntries(doc.paths['/api/v1/references'].get.parameters.map((p) => [p.name, p]));
  assert.equal(params.publicationYear.schema.type, 'string');
  assert.equal(params.publicationYear.schema.pattern, '^\\d{4}(-\\d{4})?$');
  assert.match(params.publicationYear.description, /both years included, the earlier first/);
  assert.match(params.authors.description, /Comma-separated/);
  assert.match(params.authors.description, /every name must be present/);
  assert.match(params.doi.description, /ignoring case and a leading `https:\/\/doi\.org\/` or `doi:`/);
  assert.match(params.title.description, /every word .* in any order, ignoring case and accents/);
  assert.match(params.firstAuthor.description, /first entry in `authors`/);
  assert.match(params.publicationType.description, /equals this value/);
});

test('the four lists document reference, each naming the fields it matches', () => {
  const fields = {
    occurrences: /`reference`.*`identification\.reference`/s,
    collections: /`primaryReference` and every item of `additionalReferences`/,
    schemas: /`primaryReference` and every item of `additionalReferences`/,
    authorities: /It matches `reference`\.$/,
  };
  for (const [list, matches] of Object.entries(fields)) {
    const params = Object.fromEntries(doc.paths[`/api/v1/${list}`].get.parameters.map((p) => [p.name, p]));
    assert.ok(params.reference, list);
    assert.equal(params.reference.in, 'query', list);
    assert.equal(params.reference.schema.pattern, '^REF-\\d+-\\d{2}$', list);
    assert.match(params.reference.description, /^A REF permid\. Only items citing the reference with this permid\./, list);
    assert.match(params.reference.description, matches, list);
  }
  for (const list of ['references', 'taxa']) {
    const names = doc.paths[`/api/v1/${list}`].get.parameters.map((p) => p.name);
    assert.equal(names.includes('reference'), false, list);
  }
});

test('each type-specific filter on references names the types that allow its field', () => {
  const params = Object.fromEntries(doc.paths['/api/v1/references'].get.parameters.map((p) => [p.name, p]));
  assert.match(params.journalTitle.description, /whole `journalTitle` equals this value/);
  assert.match(params.journalTitle.description, /Allowed on journal article and other\.$/);
  assert.match(params.seriesTitle.description, /Allowed on serial monograph and other\.$/);
  assert.match(
    params.publisher.description,
    /Allowed on standalone book, edited collection, article in edited collection, serial monograph and other\./,
  );
  assert.match(params.bookTitle.description, /an edited collection's own title is in `title`/);
  assert.equal('enum' in params.bookType.schema, false);
  for (const shared of ['publicationType', 'doi', 'title', 'authors', 'firstAuthor', 'publicationYear']) {
    assert.doesNotMatch(params[shared].description, /Allowed on/, shared);
  }
});

test('storage does not leak into the document', () => {
  const text = JSON.stringify(doc);
  const keys = new Set();
  JSON.parse(text, (key, value) => { keys.add(key); return value; });
  assert.deepEqual([...keys].filter((k) => k.startsWith('x-')), []);
  assert.equal(keys.has('codec'), false);
  assert.equal(text.includes('dictionaries.'), false);
  for (const table of ['additional_collection_refs', 'additional_schema_refs', 'taxonomy_ranks', 'reference_id']) {
    assert.equal(text.includes(table), false, table);
  }
});

test('links are named components; a dictionary field is named, not enumerated', () => {
  const { schemas } = doc.components;
  const { primaryReference, additionalReferences } = schemas.Collection.properties;
  assert.deepEqual(primaryReference.anyOf, [{ $ref: '#/components/schemas/ReferenceLink' }, { type: 'null' }]);
  assert.deepEqual(additionalReferences.items, { $ref: '#/components/schemas/ReferenceLink' });
  assert.match(schemas.ReferenceLink.description, /\/api\/v1\/references\/\{permid\}/);

  const { lithology } = schemas.Collection.properties.lithofacies.items.properties;
  assert.equal(lithology.type, 'string');
  assert.equal('enum' in lithology, false);
  assert.match(lithology.description, /lithologies vocabulary; curators may add terms/);
});

test('Collection publishes its occurrences: read-only, count and href required, not itself required', () => {
  const { Collection } = doc.components.schemas;
  const { occurrences } = Collection.properties;
  assert.equal(occurrences.readOnly, true);
  assert.equal(occurrences.type, 'object');
  assert.deepEqual(occurrences.required, ['count', 'href']);
  assert.deepEqual(Object.keys(occurrences.properties), ['count', 'href']);
  assert.equal(occurrences.properties.count.type, 'integer');
  assert.equal(occurrences.additionalProperties, false);
  assert.equal(Collection.required?.includes('occurrences') ?? false, false);
});

test('two labels for one link target fail the build of the components', async () => {
  const { authoritySource } = await import('../../payloadSchemas/authority.schema.js');
  const original = authoritySource.properties.reference['x-link'].label;
  authoritySource.properties.reference['x-link'].label = 'doi';
  try {
    assert.throws(() => publishedComponents(), /Links to 'references' are declared with two labels/);
  } finally {
    authoritySource.properties.reference['x-link'].label = original;
  }
});

test('the published schema tree is recursive and closed at every depth', () => {
  const schema = {
    permid: 's', title: 't', year: '2023', primaryReference: null, additionalReferences: [],
    characters: [{ permid: 'c', name: 'n', characters: [], states: [{ permid: 'st', name: 'm', quantitative: false, states: [] }] }],
  };
  assertPublished('Schema', schema);
  schema.characters[0].states[0].states.push({ permid: 'st2', name: 'x', quantitative: false, states: [], stray: 1 });
  assert.throws(() => assertPublished('Schema', schema), /stray/);
});

test('the viewer is HTML, and the description is linked by relation, not listed as a resource', async () => {
  const ui = await app.inject({ method: 'GET', url: '/api/v1/docs' });
  assert.equal(ui.statusCode, 200);
  assert.match(ui.headers['content-type'], /text\/html/);

  const { data, links } = (await app.inject({ method: 'GET', url: '/api/v1' })).json();
  assert.equal('openapi.json' in data.resources || 'docs' in data.resources, false);
  assert.ok(links['service-desc'].endsWith('/api/v1/openapi.json'));
  assert.ok(links['service-doc'].endsWith('/api/v1/docs'));
});

test('the viewer carries PBDB branding, not the framework\'s', async () => {
  const html = (await app.inject({ method: 'GET', url: '/api/v1/docs' })).body;
  assert.match(html, /<title>PBDB2 API<\/title>/);
  assert.doesNotMatch(html, /favicon-(16x16|32x32)\.png/);

  const icon = await app.inject({ method: 'GET', url: html.match(/<link rel="icon"[^>]*href="([^"]+)"/)[1] });
  assert.equal(icon.statusCode, 200);
  assert.equal(icon.headers['content-type'], 'image/x-icon');

  const init = (await app.inject({ method: 'GET', url: '/api/v1/docs/static/swagger-initializer.js' })).body;
  assert.match(init, /data:image\/png;base64,iVBOR/);
});

test('a hidden route still answers as before', async () => {
  assert.equal((await app.inject({ method: 'GET', url: '/api/v1/specimens' })).statusCode, 200);
  assert.equal((await app.inject({ method: 'POST', url: '/api/v1/references' })).statusCode, 201);
  assert.equal((await app.inject({ method: 'DELETE', url: '/api/v1/taxa/x' })).statusCode, 405);
});

test('a field the response schema does not declare reaches the body unchanged', async (t) => {
  // Undeclared by the published Reference, and of the wrong type for a declared
  // one: a serializer built from the schema would drop the first and coerce the
  // second. The body must carry both as the handler built them.
  const payload = { publicationType: 'other', publicationYear: 1998, undeclared: { kept: [1, null, '2'] } };
  // The single read's `citedBy` counts (no row: nothing cites it) are not under test.
  const pg = { query: async (text) => ({ rows: text.includes('count(*)') ? [] : [{ permid: 'ref-1', payload }] }) };
  const withPg = build({ pg });
  t.after(() => withPg.close());

  const { data: { citedBy, ...data } } = (await withPg.inject({ method: 'GET', url: '/api/v1/references/ref-1' })).json();
  assert.deepEqual(data, { permid: 'ref-1', ...payload });
  assert.equal(citedBy.occurrences.count, 0);
});
