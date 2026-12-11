import { registerCrudRoutes } from '../../../../lib/crud-routes.js';
import { repositoryForResource } from '../../../../lib/repository.js';
import { descriptorFor } from '../../../../lib/resource-tables.js';
import { withLinkIncludes } from '../../../../lib/link-includes.js';
import { groupBase, hydrateSourceLinks } from '../../../../lib/link-hydration.js';
import { countOccurrencesByCollection } from '../../../../lib/occurrence-repository.js';

/**
 * Every collection carries `occurrences: { count, href }`, its reverse relation
 * to the occurrences that cite it (openspec/changes/collection-occurrences-link/design.md):
 * the count is read here, one query per read (D5), and the `href` is added by
 * `hydrate` (D3). Neither is stored or part of the payload source; the CSV gets
 * the count through `exportSource` (D6).
 */
export default async function collections(fastify) {
  const descriptor = descriptorFor('collections');
  // `include=primaryReference` (the single read's default) and
  // `include=additionalReferences` fill reference stubs from the references
  // route's own repository. With no database both are undefined, and the stubs
  // stay unfilled.
  const repository = withOccurrenceCounts(
    withLinkIncludes(repositoryForResource(fastify, 'collections'), {
      source: descriptor.source,
      includes: descriptor.includes,
      targets: { references: repositoryForResource(fastify, 'references') },
    }),
    fastify.hasDecorator('pg') ? fastify.pg : undefined,
  );

  // The `href` follows the count, so `occurrences` is `{ count, href }`, after
  // every source field (the wrapper set it last).
  const occurrencesUrl = `${fastify.publicBaseUrl}${groupBase(fastify.prefix, 'occurrences')}?collection=`;
  const hydrate = (record) => {
    hydrateSourceLinks(record, descriptor.source, fastify.prefix, fastify.publicBaseUrl);
    if (record?.permid) {
      record.occurrences = { ...record.occurrences, href: occurrencesUrl + encodeURIComponent(record.permid) };
    }
    return record;
  };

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

/**
 * Set `record.occurrences = { count }` on every record a read returns, from one
 * count query per read (a `readHeads` page, `ids` set or CSV batch; a `readHead`).
 * A collection no occurrence cites counts 0. With no database there is no
 * repository to wrap.
 */
function withOccurrenceCounts(repository, pg) {
  if (!repository) return repository;
  async function attach(records) {
    const counts = await countOccurrencesByCollection(pg, records.map((record) => record.permid));
    for (const record of records) record.occurrences = { count: counts.get(record.permid) ?? 0 };
  }
  return {
    async readHeads(criteria) {
      const page = await repository.readHeads(criteria);
      await attach(page.records);
      return page;
    },
    async readHead(permid, opts) {
      const record = await repository.readHead(permid, opts);
      if (record) await attach([record]);
      return record;
    },
  };
}
