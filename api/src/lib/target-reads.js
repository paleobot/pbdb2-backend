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
import { CITED_BY_RELATIONS, countCitations } from './reference-citations.js';

/**
 * @typedef {import('./link-includes.js').TargetRead} TargetRead
 */

/** Each group's read, given the Fastify instance and the group's own prefix. */
const BUILDERS = {
  /**
   * A reference carries `citedBy` when its read's include set has it: by default on
   * the single read, never when another resource's include fills it (their reads
   * ask for no target include). The counts are read by the repository wrapper, four
   * queries per read (add-reference-reverse-relations, D2), and each `href` is added
   * by `hydrate`, so each relation is `{ count, href }`.
   */
  references(fastify, prefix) {
    const { source } = descriptorFor('references');
    const repository = withCitedBy(
      repositoryForResource(fastify, 'references'),
      fastify.hasDecorator('pg') ? fastify.pg : undefined,
    );
    const hydrate = (record) => {
      hydrateSourceLinks(record, source, prefix, fastify.publicBaseUrl);
      if (record?.citedBy) {
        const reference = encodeURIComponent(record.permid);
        record.citedBy = Object.fromEntries(
          CITED_BY_RELATIONS.map((group) => [
            group,
            {
              count: record.citedBy[group]?.count ?? 0,
              href: `${fastify.publicBaseUrl}${groupBase(prefix, group)}?reference=${reference}`,
            },
          ]),
        );
      }
      return record;
    };
    return { repository, hydrate };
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

  /** An authority, its reference include filled from the references read. */
  authorities(fastify, prefix) {
    const { source, includes } = descriptorFor('authorities');
    return {
      repository: withLinkIncludes(repositoryForResource(fastify, 'authorities'), {
        source,
        includes,
        targets: targetReads(fastify, ['references'], prefix),
      }),
      hydrate: (record) => hydrateSourceLinks(record, source, prefix, fastify.publicBaseUrl),
    };
  },

  /**
   * Links and the containing chain are hydrated here; the taxa repository emits
   * pure `{ label, permid }` objects with no HTTP knowledge. The chain points into
   * `taxa` itself. `include=authority` is filled from the authorities read; an
   * occurrence's `acceptedTaxon.containingTaxa` doesn't ask for it.
   */
  taxa(fastify, prefix) {
    const { links, source, includes } = descriptorFor('taxa');
    return {
      repository: withLinkIncludes(taxaRepository(fastify), {
        source,
        includes,
        targets: targetReads(fastify, ['authorities'], prefix),
      }),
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

/**
 * Set `record.citedBy = { <group>: { count } }` on every record a read returns
 * whose include set has `citedBy` (a `readHead` always: it is its default), from
 * four count queries per read. Without it no count query runs.
 */
function withCitedBy(repository, pg) {
  if (!repository) return repository;
  async function attach(records) {
    const counts = await countCitations(pg, records.map((record) => record.permid));
    for (const record of records) {
      const of = counts.get(record.permid);
      record.citedBy = Object.fromEntries(CITED_BY_RELATIONS.map((group) => [group, { count: of[group] }]));
    }
  }
  return {
    async readHeads(criteria) {
      const page = await repository.readHeads(criteria);
      if (criteria?.includes?.has('citedBy')) await attach(page.records);
      return page;
    },
    async readHead(permid, opts) {
      const record = await repository.readHead(permid, opts);
      if (record) await attach([record]);
      return record;
    },
  };
}
