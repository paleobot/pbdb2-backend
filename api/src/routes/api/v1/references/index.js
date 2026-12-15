import { registerCrudRoutes } from '../../../../lib/crud-routes.js';
import { descriptorFor } from '../../../../lib/resource-tables.js';
import { targetRead } from '../../../../lib/target-reads.js';
import { CITED_BY_RELATIONS } from '../../../../lib/reference-citations.js';

/**
 * The references read is the shared target read (lib/target-reads.js), so a
 * reference another resource's include fills is exactly what this route lists. It
 * adds `citedBy` when the read's include set has it: by default on the single read
 * (openspec/changes/add-reference-reverse-relations/design.md). With no database
 * the repository is undefined, and reads are stubs.
 */
export default async function references(fastify) {
  const descriptor = descriptorFor('references');
  const { repository, hydrate } = targetRead(fastify, 'references');

  registerCrudRoutes(fastify, {
    type: 'reference',
    repository,
    source: descriptor.source,
    filters: descriptor.filters,
    includes: descriptor.includes,
    component: 'Reference',
    hydrate,
    formats: ['text/csv', 'application/x-research-info-systems'],
    singleFormats: ['application/x-research-info-systems'],
    exportSource: descriptor.exportSource,
    // A payload in the reference source's shape, as a merged read returns it, with
    // the counts the repository wrapper would add when the include set has
    // `citedBy` (none: it is a stub).
    stub: (permid = 'ref-00000000', includes) => ({
      permid,
      publicationType: 'journal article',
      title: 'Stub reference',
      publicationYear: '2026',
      ...(includes?.has('citedBy')
        ? { citedBy: Object.fromEntries(CITED_BY_RELATIONS.map((group) => [group, { count: 0 }])) }
        : {}),
    }),
  });
}
