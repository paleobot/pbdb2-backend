import { registerCrudRoutes } from '../../../../lib/crud-routes.js';
import { descriptorFor } from '../../../../lib/resource-tables.js';
import { targetRead } from '../../../../lib/target-reads.js';

/**
 * The collections read is the shared target read (lib/target-reads.js), so a
 * collection an occurrence's `include=collection` fills is exactly what this
 * route serves. It fills `include=primaryReference` (the single read's default)
 * and `include=additionalReferences` from the references read, and gives every
 * collection `occurrences: { count, href }`, its reverse relation to the
 * occurrences that cite it (openspec/changes/collection-occurrences-link/design.md).
 * With no database the repository is undefined, and reads are stubs.
 */
export default async function collections(fastify) {
  const descriptor = descriptorFor('collections');
  const { repository, hydrate } = targetRead(fastify, 'collections');

  registerCrudRoutes(fastify, {
    type: 'collection',
    repository,
    source: descriptor.source,
    filters: descriptor.filters,
    includes: descriptor.includes,
    component: 'Collection',
    hydrate,
    formats: ['text/csv'],
    exportSource: descriptor.exportSource,
    // A payload in the collection source's shape, as a merged read returns it,
    // with the count the repository wrapper would add (none: it is a stub).
    stub: (permid = 'col-00000000') => ({
      permid,
      name: 'Stub collection',
      location: {
        toponym: { administrativeArea: { admin0: 'US', admin1: 'US-CA' } },
        scale: 'outcrop',
      },
      primaryReference: { permid: 'ref-00000000', title: 'Stub reference' },
      additionalReferences: [],
      occurrences: { count: 0 },
    }),
  });
}
