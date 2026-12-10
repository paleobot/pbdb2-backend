import { registerCrudRoutes } from '../../../../lib/crud-routes.js';
import { repositoryForResource } from '../../../../lib/repository.js';
import { descriptorFor } from '../../../../lib/resource-tables.js';
import { withLinkIncludes } from '../../../../lib/link-includes.js';

export default async function collections(fastify) {
  const descriptor = descriptorFor('collections');
  // `include=primaryReference` (the single read's default) and
  // `include=additionalReferences` fill reference stubs from the references
  // route's own repository. With no database both are undefined, and the stubs
  // stay unfilled.
  const repository = withLinkIncludes(repositoryForResource(fastify, 'collections'), {
    source: descriptor.source,
    includes: descriptor.includes,
    targets: { references: repositoryForResource(fastify, 'references') },
  });

  registerCrudRoutes(fastify, {
    type: 'collection',
    repository,
    source: descriptor.source,
    filters: descriptor.filters,
    includes: descriptor.includes,
    component: 'Collection',
    formats: ['text/csv'],
    // A payload in the collection source's shape, as a merged read returns it.
    stub: (permid = 'col-00000000') => ({
      permid,
      name: 'Stub collection',
      location: {
        toponym: { administrativeArea: { admin0: 'US', admin1: 'US-CA' } },
        scale: 'outcrop',
      },
      primaryReference: { permid: 'ref-00000000', title: 'Stub reference' },
      additionalReferences: [],
    }),
  });
}
