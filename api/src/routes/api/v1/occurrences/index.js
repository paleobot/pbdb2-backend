/**
 * The `occurrences` resource: read-only, like `taxa`
 * (occurrence-reads; openspec/changes/archive/2026-12-01-add-occurrence-reads/design.md).
 *
 * `occurrences` is a derived cache (rebuild_occurrences()) of the
 * `identifications` ledger: one row per live occurrence, naming the
 * identification that currently wins. It is never written through the API, so
 * its write verbs answer 405. Reads go through `occurrence-repository.js`.
 *
 * Each occurrence's identifications are served under it, read-only (D1):
 *
 *   GET /occurrences/{permid}/identifications                 every current identification, root first
 *   GET /occurrences/{permid}/identifications/{permid}        one identification's full record
 *
 * There is no top-level `/identifications`: a root identification's permid is
 * also its occurrence's, so a top-level route would answer two resources for one
 * permid. The nested routes are not a route group, so they have no write verbs
 * at all (not 405s), and offer no CSV.
 *
 * There is NO STUB: a stub of two million fossils would be a fiction, so with no
 * database every read answers 503.
 *
 * The list and the single read accept five includes, none by default
 * (occurrence-reads, "Occurrence includes"; openspec/changes/occurrence-includes/design.md):
 * `collection`, `reference`, `identification.reference`,
 * `acceptedTaxon.containingTaxa` and `legacyIDs` (lib/legacy-ids.js, which the nested
 * identification reads accept too). The first three fill their link with the
 * target's record as the target's own list serves it; the fourth keeps the
 * `acceptedTaxon` stub and adds the taxon's `containingTaxa` to it. The
 * repository is wrapped by
 * `withLinkIncludes`, whose targets are the collections, references and taxa
 * routes' own reads (lib/target-reads.js). `hydrate` below then adds each filled
 * link's own `href`, as for a stub.
 */

import { registerCrudRoutes, listReadHandler, listRouteSchema, singleRouteSchema } from '../../../../lib/crud-routes.js';
import { occurrenceRepository } from '../../../../lib/occurrence-repository.js';
import { descriptorFor } from '../../../../lib/resource-tables.js';
import { addHref, groupBase, hydrateLinkHrefs, hydrateSourceLinks } from '../../../../lib/link-hydration.js';
import { withLinkIncludes } from '../../../../lib/link-includes.js';
import { targetReads } from '../../../../lib/target-reads.js';
import { collectIncludes } from '../../../../lib/list-filters.js';
import { LEGACY_IDS_INCLUDE } from '../../../../lib/legacy-ids.js';
import { identificationSource } from '../../../../../../payloadSchemas/identification.schema.js';

const TYPE = 'occurrence';
const IDENTIFICATION_TYPE = 'identification';

/** The nested identification reads' one include, in neither default set. */
const IDENTIFICATION_INCLUDES = { legacyIDs: LEGACY_IDS_INCLUDE };

const OCCURRENCE_PARAM = { type: 'string', description: 'The permid of the occurrence' };

const NESTED_LIST_PARAMS = {
  type: 'object',
  properties: { permid: OCCURRENCE_PARAM },
  required: ['permid'],
};

const NESTED_SINGLE_PARAMS = {
  type: 'object',
  properties: {
    permid: OCCURRENCE_PARAM,
    identificationPermid: { type: 'string', description: 'The permid of one of its identifications' },
  },
  required: ['permid', 'identificationPermid'],
};

export default async function occurrences(fastify) {
  const descriptor = descriptorFor('occurrences');
  const occurrences = occurrenceRepository(fastify);
  const repository = withLinkIncludes(occurrences, {
    source: descriptor.source,
    includes: descriptor.includes,
    targets: targetReads(fastify, ['collections', 'references', 'taxa']),
  });
  const { prefix, publicBaseUrl: base } = fastify;

  /** The URL of an identification's full record under its occurrence. */
  const identificationHref = (occurrencePermid, permid) =>
    `${base}${prefix}/${occurrencePermid}/identifications/${permid}`;

  // Links are hydrated at this boundary. The descriptor's links (collection,
  // reference, identification.reference, acceptedTaxon) go through
  // hydrateLinkHrefs, which only adds each link's own `href`, so a filled link,
  // or one given an added field, keeps what its target's read put on it; the identified taxon is not a
  // descriptor link (D4), and the embedded identification's own href points into
  // this group's nested route. Rebuilding `identification` keeps its fields, a
  // filled `reference` included.
  const hydrate = (record) => {
    hydrateLinkHrefs(record, descriptor.links, prefix, base);
    const { permid, ...rest } = record.identification;
    addHref(rest.taxon, base + groupBase(prefix, 'taxa'), 'taxa');
    record.identification = { permid, href: identificationHref(record.permid, permid), ...rest };
    return record;
  };

  const hydrateIdentification = (record) => hydrateSourceLinks(record, identificationSource, prefix, base);

  // Throws synchronously, so the shared handlers' `stub()` call surfaces as a
  // 503 through the normal error path rather than resolving to a stub record.
  const noDatabase = () => {
    throw fastify.httpErrors.serviceUnavailable(
      'The occurrences resource requires a PostgreSQL connection; none is configured',
    );
  };

  registerCrudRoutes(fastify, {
    type: TYPE,
    readOnly: true,
    repository,
    filters: descriptor.filters,
    includes: descriptor.includes,
    component: 'Occurrence',
    hydrate,
    // CSV columns come from the read-only occurrence source, which describes this
    // read (occurrence reads do not go through merge(), so it is passed only as the
    // export source; `hydrate` above replaces the source-driven default).
    formats: ['text/csv'],
    exportSource: descriptor.source,
    stub: noDatabase,
  });

  const unknownOccurrence = (permid) => fastify.httpErrors.notFound(`No ${TYPE} with permid '${permid}'`);

  // The nested list follows list-pagination like every list (D6): the shared
  // handler, driven by the occurrence's own reader. An unknown occurrence is a 404.
  fastify.get(
    '/:permid/identifications',
    { schema: { params: NESTED_LIST_PARAMS, ...listRouteSchema({ component: 'Identification', includes: IDENTIFICATION_INCLUDES }) } },
    async (request, reply) => {
      const { permid } = request.params;
      const nested = occurrences && {
        async readHeads(criteria) {
          const page = await occurrences.readIdentifications(permid, criteria);
          if (!page) throw unknownOccurrence(permid);
          return page;
        },
      };
      const handler = listReadHandler(fastify, {
        type: IDENTIFICATION_TYPE, stub: noDatabase, repository: nested, hydrate: hydrateIdentification,
        includes: IDENTIFICATION_INCLUDES,
      });
      return handler(request, reply);
    },
  );

  fastify.get(
    '/:permid/identifications/:identificationPermid',
    { schema: { ...singleRouteSchema({ component: 'Identification', includes: IDENTIFICATION_INCLUDES }), params: NESTED_SINGLE_PARAMS } },
    async (request, reply) => {
      const { permid, identificationPermid } = request.params;
      if (!occurrences) noDatabase();
      const record = await occurrences.readIdentification(permid, identificationPermid, {
        includes: collectIncludes(request.query),
      });
      if (!record) {
        throw fastify.httpErrors.notFound(
          `No ${IDENTIFICATION_TYPE} with permid '${identificationPermid}' of ${TYPE} '${permid}'`,
        );
      }
      return reply.sendData(hydrateIdentification(record), { type: IDENTIFICATION_TYPE });
    },
  );
}
