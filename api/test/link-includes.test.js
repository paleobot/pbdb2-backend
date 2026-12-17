import { test } from 'node:test';
import assert from 'node:assert/strict';

import { withLinkIncludes, linkExpansions, filledLinkTargets } from '../src/lib/link-includes.js';
import { descriptorFor } from '../src/lib/resource-tables.js';
import { authoritySource } from '../../payloadSchemas/authority.schema.js';
import { referenceSource } from '../../payloadSchemas/reference.schema.js';
import { collectionSource } from '../../payloadSchemas/collection.schema.js';
import { linkIncludes } from '../src/lib/link-includes.js';
import { link } from '../../payloadSchemas/lib/links.js';
import { occurrenceSource } from '../../payloadSchemas/occurrence.schema.js';

/**
 * The link-include wrapper (lib/link-includes.js) with fake repositories: a link
 * include replaces each record's stub with the target's record, reading the
 * page's distinct targets once (reference-enrichment; design D1–D3).
 */

const INCLUDES = descriptorFor('authorities').includes;

const stub = (n) => ({ permid: `REF-${n}`, title: `Ref ${n}` });
const full = (n) => ({ permid: `REF-${n}`, title: `Ref ${n}`, publicationType: 'other', publicationYear: '2000' });

/** A base repository returning `records` (fresh copies) and a target holding `known` reference numbers. */
function fakes(records, known, { source = authoritySource, includes = INCLUDES } = {}) {
  const reads = [];
  const base = {
    readHeads: async () => ({ records: structuredClone(records), hasMore: false }),
    readHead: async (permid) => structuredClone(records.find((r) => r.permid === permid) ?? null),
  };
  const references = {
    readHeads: async (criteria) => {
      reads.push(criteria);
      return { records: criteria.ids.filter((id) => known.has(id)).map((id) => full(id.slice(4))), hasMore: false };
    },
  };
  const repository = withLinkIncludes(base, { source, includes, targets: { references: { repository: references } } });
  return { repository, reads };
}

test('only a requested link is filled, with the target record in place of the stub', async () => {
  const records = [{ permid: 'AUT-1', reference: stub(1) }, { permid: 'AUT-2', reference: stub(2) }];
  const { repository, reads } = fakes(records, new Set(['REF-1', 'REF-2']));

  const without = await repository.readHeads({});
  assert.deepEqual(without.records, records);
  assert.equal(reads.length, 0);

  const page = await repository.readHeads({ includes: new Set(['reference']) });
  assert.deepEqual(page.records.map((r) => r.reference), [full(1), full(2)]);
});

test('a null link stays null and a permid the target does not return keeps its stub', async () => {
  const records = [
    { permid: 'AUT-1', reference: null },
    { permid: 'AUT-2', reference: stub(2) },
    { permid: 'AUT-3', reference: stub(3) },
  ];
  const { repository, reads } = fakes(records, new Set(['REF-2']));

  const { records: got } = await repository.readHeads({ includes: new Set(['reference']) });
  assert.deepEqual(got.map((r) => r.reference), [null, full(2), stub(3)]);
  assert.deepEqual(reads[0].ids, ['REF-2', 'REF-3']);
});

test('the target is read once per page, with a limit equal to the distinct permids', async () => {
  // 300 records citing 150 distinct references: above the target's default page size.
  const records = Array.from({ length: 300 }, (_, i) => ({ permid: `AUT-${i}`, reference: stub(i % 150) }));
  const known = new Set(Array.from({ length: 150 }, (_, i) => `REF-${i}`));
  const { repository, reads } = fakes(records, known);

  const { records: got } = await repository.readHeads({ includes: new Set(['reference']) });
  assert.equal(reads.length, 1);
  assert.equal(reads[0].ids.length, 150);
  assert.deepEqual(reads[0].page, { limit: 150 });
  assert.ok(got.every((r) => r.reference.publicationType === 'other'));
});

test('readHead fills its singleDefault includes without being asked', async () => {
  const records = [{ permid: 'AUT-1', reference: stub(1) }];
  const { repository, reads } = fakes(records, new Set(['REF-1']));

  assert.deepEqual((await repository.readHead('AUT-1')).reference, full(1));
  assert.deepEqual((await repository.readHead('AUT-1', { includes: new Set(['reference']) })).reference, full(1));
  assert.equal(reads.length, 2);
  assert.equal(await repository.readHead('AUT-9'), null);
  assert.equal(reads.length, 2, 'a miss reads no target');
});

test('no repository, or no link include declared, returns the repository unchanged', () => {
  assert.equal(withLinkIncludes(undefined, { source: authoritySource, includes: INCLUDES, targets: {} }), undefined);
  const base = { readHead: async () => null, readHeads: async () => ({ records: [], hasMore: false }) };
  assert.equal(withLinkIncludes(base, { source: authoritySource, includes: {}, targets: {} }), base);
  // containingTaxa is built by the taxa repository, not filled from a link.
  const { containingTaxa } = descriptorFor('taxa').includes;
  assert.equal(withLinkIncludes(base, { includes: { containingTaxa }, targets: {} }), base);
});

test('a link include without a target repository, or naming no link, fails at wiring time', () => {
  const base = { readHead: async () => null, readHeads: async () => ({ records: [], hasMore: false }) };
  assert.throws(
    () => withLinkIncludes(base, { source: authoritySource, includes: INCLUDES, targets: {} }),
    /needs a repository for 'references'/,
  );
  assert.throws(
    () => withLinkIncludes(base, { source: authoritySource, includes: { x: { link: 'citation' } }, targets: {} }),
    /not a link/,
  );
});

// A filled record carries no field only an include adds, so neither does its expansion.
const { legacyIDs: _legacyIDs, ...filledReferenceProperties } = referenceSource.properties;
const filledReference = { source: { ...referenceSource, properties: filledReferenceProperties }, expand: {} };

test('CSV expansions and the filled targets come from the declarations', () => {
  assert.deepEqual(linkExpansions(authoritySource, INCLUDES, new Set(['reference'])), {
    names: ['reference'],
    expand: { reference: filledReference },
  });
  assert.deepEqual(linkExpansions(authoritySource, INCLUDES, undefined), { names: [], expand: {} });
  assert.deepEqual(filledLinkTargets(), new Map([
    ['references', {}],
    ['collections', {}],
    ['authorities', { fillWith: 'reference' }],
    ['taxa', { adds: new Set(['containingTaxa']) }],
  ]));
});

// Collections: a single link and an array of links into the same target
// (collection-schema-include-references, design D1–D3).

const COLLECTIONS = { source: collectionSource, includes: descriptorFor('collections').includes };
const collection = (n, primary, additional) => ({
  permid: `COL-${n}`,
  primaryReference: primary,
  additionalReferences: additional,
});

test('linkIncludes says which link includes are arrays of links', () => {
  const found = linkIncludes(collectionSource, COLLECTIONS.includes);
  assert.deepEqual(Object.fromEntries(found), {
    primaryReference: { path: ['primaryReference'], target: 'references', many: false },
    additionalReferences: { path: ['additionalReferences'], target: 'references', many: true },
  });
  assert.equal(linkIncludes(authoritySource, INCLUDES).get('reference').many, false);
});

test('an array link include fills each item in place, keeping order, repeats and length', async () => {
  const records = [
    collection(1, stub(1), [stub(3), stub(1), stub(2), stub(3)]),
    collection(2, null, []),
    collection(3, stub(4), [stub(9)]),
  ];
  const { repository, reads } = fakes(records, new Set(['REF-1', 'REF-2', 'REF-3', 'REF-4']), COLLECTIONS);

  const { records: got } = await repository.readHeads({ includes: new Set(['additionalReferences']) });
  assert.deepEqual(got[0].additionalReferences, [full(3), full(1), full(2), full(3)]);
  assert.notEqual(got[0].additionalReferences[0], got[0].additionalReferences[3], 'repeats are separate copies');
  assert.deepEqual(got[1].additionalReferences, [], 'an empty array stays empty');
  assert.deepEqual(got[2].additionalReferences, [stub(9)], 'a permid not returned keeps its stub');
  assert.deepEqual(got.map((r) => r.primaryReference), [stub(1), null, stub(4)], 'only the requested field is filled');
  assert.deepEqual(reads[0].ids, ['REF-3', 'REF-1', 'REF-2', 'REF-9']);
});

test('a single and an array include into one target are filled by one read', async () => {
  const records = [collection(1, stub(1), [stub(1), stub(2)]), collection(2, stub(5), [stub(5)])];
  const { repository, reads } = fakes(records, new Set(['REF-1', 'REF-2', 'REF-5']), COLLECTIONS);

  const { records: got } = await repository.readHeads({ includes: new Set(['primaryReference', 'additionalReferences']) });
  assert.equal(reads.length, 1);
  assert.deepEqual(reads[0].ids.toSorted(), ['REF-1', 'REF-2', 'REF-5']);
  assert.deepEqual(reads[0].page, { limit: 3 });
  assert.deepEqual(got[0], collection(1, full(1), [full(1), full(2)]));
  assert.deepEqual(got[1], collection(2, full(5), [full(5)]));
});

test('more distinct permids than the maximum page size are still read once', async () => {
  // 1,000 collections citing 2,000 distinct references through their arrays.
  const records = Array.from({ length: 1000 }, (_, i) => collection(i, null, [stub(2 * i), stub(2 * i + 1)]));
  const known = new Set(Array.from({ length: 2000 }, (_, i) => `REF-${i}`));
  const { repository, reads } = fakes(records, known, COLLECTIONS);

  const { records: got } = await repository.readHeads({ includes: new Set(['additionalReferences']) });
  assert.equal(reads.length, 1);
  assert.deepEqual(reads[0].page, { limit: 2000 });
  assert.ok(got.every((r) => r.additionalReferences.every((ref) => ref.publicationType === 'other')));
});

test('a collection readHead fills only the primary by default', async () => {
  const records = [collection(1, stub(1), [stub(1), stub(2)])];
  const { repository } = fakes(records, new Set(['REF-1', 'REF-2']), COLLECTIONS);

  assert.deepEqual(await repository.readHead('COL-1'), collection(1, full(1), [stub(1), stub(2)]));
  assert.deepEqual(
    await repository.readHead('COL-1', { includes: new Set(['additionalReferences']) }),
    collection(1, full(1), [full(1), full(2)]),
  );
});

test('an absent single link is not added by the fill', async () => {
  const { repository } = fakes([{ permid: 'COL-1', additionalReferences: [] }], new Set(), COLLECTIONS);
  const got = await repository.readHead('COL-1');
  assert.ok(!('primaryReference' in got));
});

test('a collection CSV expands both reference fields', () => {
  assert.deepEqual(
    linkExpansions(collectionSource, COLLECTIONS.includes, new Set(['additionalReferences', 'primaryReference'])),
    {
      names: ['additionalReferences', 'primaryReference'],
      expand: { additionalReferences: filledReference, primaryReference: filledReference },
    },
  );
});

// Dotted paths and target includes (occurrence-includes, design D1, D3, D5).

const OCCURRENCES = descriptorFor('occurrences');

/** A target read that records its criteria and marks each record it hydrates. */
function targetRead(records) {
  const reads = [];
  return {
    reads,
    read: {
      repository: {
        readHeads: async (criteria) => {
          reads.push(criteria);
          return { records: structuredClone(records.filter((r) => criteria.ids.includes(r.permid))), hasMore: false };
        },
      },
      hydrate: (record) => ({ ...record, hydrated: [...(record.hydrated ?? []), 'once'] }),
    },
  };
}

const occurrence = (n, { embedded = true, accepted = { permid: 'TXN-1', name: 'T' } } = {}) => ({
  permid: `OCC-${n}`,
  collection: { permid: 'COL-1', name: 'C' },
  reference: stub(1),
  identification: embedded ? { permid: `OCC-${n}`, name: 'N', taxon: null, reference: stub(2) } : null,
  acceptedTaxon: accepted,
});

function occurrenceFakes(records) {
  const references = targetRead([full(1), full(2)]);
  const taxa = targetRead([
    { permid: 'TXN-1', name: 'T', rank: 'genus', containingTaxa: { permid: 'TXN-0', name: 'R', containingTaxa: null } },
  ]);
  const collections = targetRead([{ permid: 'COL-1', name: 'C', occurrences: { count: 3 } }]);
  const base = {
    readHeads: async () => ({ records: structuredClone(records), hasMore: false }),
    readHead: async (permid) => structuredClone(records.find((r) => r.permid === permid) ?? null),
  };
  const repository = withLinkIncludes(base, {
    source: OCCURRENCES.source,
    includes: OCCURRENCES.includes,
    targets: { references: references.read, taxa: taxa.read, collections: collections.read },
  });
  return { repository, references, taxa, collections };
}

test('a dotted path fills the link inside the embedded object, and skips a null one', async () => {
  const records = [occurrence(1), occurrence(2, { embedded: false })];
  const { repository } = occurrenceFakes(records);

  const { records: got } = await repository.readHeads({ includes: new Set(['identification.reference']) });
  assert.deepEqual(got[0].identification.reference, { ...full(2), hydrated: ['once'] });
  assert.deepEqual(got[0].reference, stub(1), 'the root reference is not filled');
  assert.equal(got[1].identification, null, 'a null embedded object stays null');
});

test('a target include keeps the stub and adds only its field, read with that include and hydrated', async () => {
  const records = [occurrence(1), occurrence(2), occurrence(3, { accepted: null })];
  const { repository, taxa } = occurrenceFakes(records);
  // The hydrate marks the record it is given; the mark must not reach the stub.
  taxa.read.hydrate = (record) => {
    record.rank = 'hydrated';
    record.containingTaxa.href = 'H';
    return record;
  };

  const { records: got } = await repository.readHeads({ includes: new Set(['acceptedTaxon.containingTaxa']) });
  assert.equal(taxa.reads.length, 1);
  assert.deepEqual(taxa.reads[0].ids, ['TXN-1']);
  assert.deepEqual([...taxa.reads[0].includes], ['containingTaxa']);
  assert.deepEqual(got[0].acceptedTaxon, {
    permid: 'TXN-1', name: 'T', containingTaxa: { permid: 'TXN-0', name: 'R', containingTaxa: null, href: 'H' },
  });
  assert.deepEqual(Object.keys(got[0].acceptedTaxon), ['permid', 'name', 'containingTaxa'], 'the stub, then the field');
  assert.notEqual(got[0].acceptedTaxon, got[1].acceptedTaxon, 'each record gets its own stub');
  assert.equal(got[2].acceptedTaxon, null);
});

test('a target include into a permid the target does not return keeps the bare stub', async () => {
  const { repository } = occurrenceFakes([occurrence(1, { accepted: { permid: 'TXN-9', name: 'Gone' } })]);
  const { records: [got] } = await repository.readHeads({ includes: new Set(['acceptedTaxon.containingTaxa']) });
  assert.deepEqual(got.acceptedTaxon, { permid: 'TXN-9', name: 'Gone' });
});

test('two includes into one target with one include set share a read', async () => {
  const { repository, references, collections } = occurrenceFakes([occurrence(1)]);

  const { records: [got] } = await repository.readHeads({ includes: new Set(['reference', 'identification.reference']) });
  assert.equal(references.reads.length, 1);
  assert.deepEqual(references.reads[0].ids.toSorted(), ['REF-1', 'REF-2']);
  assert.deepEqual([...references.reads[0].includes], []);
  assert.equal(got.reference.publicationType, 'other');
  assert.equal(got.identification.reference.publicationType, 'other');
  assert.equal(collections.reads.length, 0, 'an include not asked for reads nothing');
});

test('includes into one target with and without a target include read it once each', async () => {
  const source = {
    title: 'Synthetic',
    properties: { a: link({ target: 'taxa', label: 'name' }), b: link({ target: 'taxa', label: 'name' }) },
  };
  const includes = {
    a: { link: 'a' },
    'b.containingTaxa': { link: 'b', targetInclude: 'containingTaxa' },
  };
  const taxa = targetRead([{ permid: 'TXN-1', name: 'T' }]);
  const base = { readHeads: async () => ({ records: [{ a: { permid: 'TXN-1' }, b: { permid: 'TXN-1' } }], hasMore: false }) };
  const repository = withLinkIncludes(base, { source, includes, targets: { taxa: taxa.read } });

  await repository.readHeads({ includes: new Set(['a', 'b.containingTaxa']) });
  assert.deepEqual(taxa.reads.map((r) => [...r.includes]), [[], ['containingTaxa']]);
});

// A fill that reads its target with one of the target's own includes (taxa-include-authority).

const TAXA = descriptorFor('taxa');

test('a taxon\'s authority is filled with its reference filled, from one read of the authorities', async () => {
  const stubOf = (n) => ({ permid: `AUT-${n}`, citation: `C ${n}` });
  const records = [
    { permid: 'TXN-1', authority: stubOf(1) },
    { permid: 'TXN-2', authority: stubOf(1) },
    { permid: 'TXN-3', authority: null },
    { permid: 'TXN-4', authority: stubOf(9) },
  ];
  const record = { permid: 'AUT-1', citation: 'C 1', reference: full(1), publishedInReference: false };
  const authorities = targetRead([record]);
  const base = {
    readHeads: async () => ({ records: structuredClone(records), hasMore: false }),
    readHead: async (permid) => structuredClone(records.find((r) => r.permid === permid) ?? null),
  };
  const repository = withLinkIncludes(base, {
    source: TAXA.source, includes: TAXA.includes, targets: { authorities: authorities.read },
  });

  const { records: got } = await repository.readHeads({ includes: new Set(['authority']) });
  const filled = { ...record, hydrated: ['once'] };
  assert.deepEqual(got.map((r) => r.authority), [filled, filled, null, stubOf(9)]);
  assert.notEqual(got[0].authority, got[1].authority, 'each record gets its own copy');
  assert.deepEqual(authorities.reads, [{ ids: ['AUT-1', 'AUT-9'], page: { limit: 2 }, includes: new Set(['reference']) }]);

  assert.deepEqual((await repository.readHead('TXN-1')).authority, filled, "the single read's default");
});

test('a taxa CSV expands the authority, and its reference inside it', () => {
  const { legacyIDs: _ids, ...properties } = authoritySource.properties;
  assert.deepEqual(linkExpansions(TAXA.source, TAXA.includes, ['authority']), {
    names: ['authority'],
    expand: { authority: { source: { ...authoritySource, properties }, expand: { reference: filledReference } } },
  });
});

test('declaration checks: an unknown target include, a name that is not the path, a path through a non-object', () => {
  const declare = (includes) => linkIncludes(occurrenceSource, includes);
  assert.throws(
    () => declare({ 'acceptedTaxon.synonyms': { link: 'acceptedTaxon', targetInclude: 'synonyms' } }),
    /'synonyms', which 'taxa' does not declare/,
  );
  assert.throws(
    () => declare({ collection: { link: 'collection', fillWith: 'synonyms' } }),
    /'synonyms', which 'collections' does not declare/,
  );
  assert.throws(() => declare({ taxon: { link: 'acceptedTaxon', targetInclude: 'containingTaxa' } }), /must be named so/);
  assert.throws(() => declare({ winner: { link: 'identification.reference' } }), /must be named so/);
  assert.throws(() => declare({ 'collection.name': { link: 'collection.name' } }), /walks through 'collection'/);
  assert.throws(() => declare({ 'abundance.value': { link: 'abundance.value' } }), /not a link/);
  assert.deepEqual(declare(OCCURRENCES.includes).get('identification.reference'), {
    path: ['identification', 'reference'], target: 'references', many: false,
  });
  assert.deepEqual(declare(OCCURRENCES.includes).get('acceptedTaxon.containingTaxa'), {
    path: ['acceptedTaxon'], target: 'taxa', many: false, targetInclude: 'containingTaxa',
  });
});

test('an occurrence CSV expands into each target\'s CSV source, keyed by the link\'s path', () => {
  const { names, expand } = linkExpansions(
    occurrenceSource, OCCURRENCES.includes, new Set(['identification.reference', 'collection', 'acceptedTaxon.containingTaxa']),
  );
  assert.deepEqual(names, ['collection', 'identification.reference']);
  const collections = descriptorFor('collections').exportSource;
  const { legacyIDs: _ids, ...filledCollectionProperties } = collections.properties;
  assert.deepEqual(expand, {
    collection: { source: { ...collections, properties: filledCollectionProperties }, expand: {} },
    'identification.reference': filledReference,
  });
});
