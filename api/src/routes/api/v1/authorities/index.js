import { registerCrudRoutes } from '../../../../lib/crud-routes.js';
import { repositoryForResource } from '../../../../lib/repository.js';
import { descriptorFor } from '../../../../lib/resource-tables.js';
import { withLinkIncludes } from '../../../../lib/link-includes.js';
import { targetReads } from '../../../../lib/target-reads.js';

export default async function authorities(fastify) {
  const descriptor = descriptorFor('authorities');
  // `include=reference` (the single read's default) fills the reference stub from
  // the references route's own read. With no database both repositories are
  // undefined, and the stub's link stays unfilled.
  const repository = withLinkIncludes(repositoryForResource(fastify, 'authorities'), {
    source: descriptor.source,
    includes: descriptor.includes,
    targets: targetReads(fastify, ['references']),
  });

  registerCrudRoutes(fastify, {
    type: 'authority',
    repository,
    source: descriptor.source,
    filters: descriptor.filters,
    includes: descriptor.includes,
    component: 'Authority',
    formats: ['text/csv'],
    // A payload in the authority source's shape, as a merged read returns it.
    stub: (permid = 'aut-00000000', includes) => ({
      permid,
      citation: 'Stub authority',
      descriptors: [],
      publishedInReference: false,
      reference: { permid: 'ref-00000000', title: 'Stub reference' },
      ...(includes?.has('legacyIDs') ? { legacyIDs: { oldpbdbIDs: [] } } : {}),
    }),
  });
}
