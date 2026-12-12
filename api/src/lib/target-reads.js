/**
 * The reads of the route groups a link include can fill (occurrence-includes
 * design D4): per group, its repository and the hydration its route applies to
 * each record. The target routes build themselves from these, and every route
 * whose includes fill a group passes that group's read to `withLinkIncludes` as a
 * target. A filled record is therefore what the target's own list returns for it,
 * by construction, rather than by a parallel code path that could drift (D3).
 *
 * Each read is built for the group's OWN mounted prefix, derived from the calling
 * group's with `groupBase()`: the `href`s on a filled taxon's chain point into
 * `taxa` whichever group filled it.
 *
 * With no database, `repository` is undefined (the routes fall back to stubs, or
 * answer 503).
 */

import { repositoryForResource } from './repository.js';
import { taxaRepository } from './taxa-repository.js';
import { descriptorFor } from './resource-tables.js';
import { withLinkIncludes } from './link-includes.js';
import { groupBase, hydrateChainHrefs, hydrateLinkHrefs, hydrateSourceLinks } from './link-hydration.js';
import { countOccurrencesByCollection } from './occurrence-repository.js';

/**
 * @typedef {import('./link-includes.js').TargetRead} TargetRead
 */

/** Each group's read, given the Fastify instance and the group's own prefix. */
const BUILDERS = {
  references(fastify, prefix) {
    const { source } = descriptorFor('references');
    return {
      repository: repositoryForResource(fastify, 'references'),
      hydrate: (record) => hydrateSourceLinks(record, source, prefix, fastify.publicBaseUrl),
    };
  },

  /**
   * Every collection carries `occurrences: { count, href }`, its reverse relation
   * to the occurrences that cite it (collection-occurrences-link design): the count
   * is read by the repository wrapper, one query per read (D5), and the `href` is
   * added by `hydrate` after it (D3), so `occurrences` is `{ count, href }`, after
   * every source field. Neither is stored or part of the payload source; the CSV
   * gets the count through the descriptor's `exportSource` (D6). The collection's
   * own reference includes are filled from the references read.
   */
  collections(fastify, prefix) {
    const { source, includes } = descriptorFor('collections');
    const repository = withOccurrenceCounts(
      withLinkIncludes(repositoryForResource(fastify, 'collections'), {
        source,
        includes,
        targets: targetReads(fastify, ['references'], prefix),
      }),
      fastify.hasDecorator('pg') ? fastify.pg : undefined,
    );
    const occurrencesUrl = `${fastify.publicBaseUrl}${groupBase(prefix, 'occurrences')}?collection=`;
    const hydrate = (record) => {
      hydrateSourceLinks(record, source, prefix, fastify.publicBaseUrl);
      if (record?.permid) {
        record.occurrences = { ...record.occurrences, href: occurrencesUrl + encodeURIComponent(record.permid) };
      }
      return record;
    };
    return { repository, hydrate };
  },

  /**
   * Links and the containing chain are hydrated here; the taxa repository emits
   * pure `{ label, permid }` objects with no HTTP knowledge. The chain points into
   * `taxa` itself.
   */
  taxa(fastify, prefix) {
    const { links } = descriptorFor('taxa');
    return {
      repository: taxaRepository(fastify),
      hydrate: (record) =>
        hydrateChainHrefs(
          hydrateLinkHrefs(record, links, prefix, fastify.publicBaseUrl),
          prefix,
          fastify.publicBaseUrl,
        ),
    };
  },
};

/**
 * One group's read.
 *
 * @param {import('fastify').FastifyInstance} fastify
 * @param {string} group   a route group a link include can fill
 * @param {string} [from]  the calling group's mounted prefix (default `fastify.prefix`)
 * @returns {TargetRead}
 */
export function targetRead(fastify, group, from = fastify.prefix) {
  const build = BUILDERS[group];
  if (!build) throw new Error(`No target read for '${group}'`);
  return build(fastify, groupBase(from, group));
}

/**
 * The reads of several groups, keyed by group, for `withLinkIncludes`'s `targets`.
 *
 * @param {import('fastify').FastifyInstance} fastify
 * @param {string[]} groups
 * @param {string} [from]  the calling group's mounted prefix (default `fastify.prefix`)
 * @returns {Record<string, TargetRead>}
 */
export function targetReads(fastify, groups, from = fastify.prefix) {
  return Object.fromEntries(groups.map((group) => [group, targetRead(fastify, group, from)]));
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
