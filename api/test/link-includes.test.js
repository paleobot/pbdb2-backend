import { test } from 'node:test';
import assert from 'node:assert/strict';

import { withLinkIncludes, linkExpansions, filledLinkTargets } from '../src/lib/link-includes.js';
import { descriptorFor } from '../src/lib/resource-tables.js';
import { authoritySource } from '../../payloadSchemas/authority.schema.js';
import { referenceSource } from '../../payloadSchemas/reference.schema.js';

/**
 * The link-include wrapper (lib/link-includes.js) with fake repositories: a link
 * include replaces each record's stub with the target's record, reading the
 * page's distinct targets once (reference-enrichment; design D1–D3).
 */

const INCLUDES = descriptorFor('authorities').includes;

const stub = (n) => ({ permid: `REF-${n}`, title: `Ref ${n}` });
const full = (n) => ({ permid: `REF-${n}`, title: `Ref ${n}`, publicationType: 'other', publicationYear: '2000' });

/** A base repository returning `records` (fresh copies) and a target holding `known` reference numbers. */
function fakes(records, known) {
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
  const repository = withLinkIncludes(base, { source: authoritySource, includes: INCLUDES, targets: { references } });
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
  // classification is built by the taxa repository, not filled from a link.
  assert.equal(withLinkIncludes(base, { includes: descriptorFor('taxa').includes, targets: {} }), base);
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

test('CSV expansions and the filled targets come from the declarations', () => {
  assert.deepEqual(linkExpansions(authoritySource, INCLUDES, new Set(['reference'])), {
    names: ['reference'],
    expand: { reference: referenceSource },
  });
  assert.deepEqual(linkExpansions(authoritySource, INCLUDES, undefined), { names: [], expand: {} });
  assert.deepEqual([...filledLinkTargets()], ['references']);
});
