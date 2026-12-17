import { registerCrudRoutes } from '../../../../lib/crud-routes.js';
import { descriptorFor } from '../../../../lib/resource-tables.js';
import { targetRead } from '../../../../lib/target-reads.js';

export default async function authorities(fastify) {
  const descriptor = descriptorFor('authorities');
  // The shared target read (lib/target-reads.js), so the authority a taxon's
  // `include=authority` fills is exactly what this route serves. `include=reference`
  // (the single read's default) fills the reference stub from the references route's
  // own read; with no database there is no repository, and the stub's link stays
  // unfilled.
  const { repository, hydrate } = targetRead(fastify, 'authorities');

  registerCrudRoutes(fastify, {
    type: 'authority',
    repository,
    source: descriptor.source,
    filters: descriptor.filters,
    includes: descriptor.includes,
    component: 'Authority',
    hydrate,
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
