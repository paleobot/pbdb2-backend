/**
 * Per-entity data descriptor: the single source of truth mapping a resource
 * (the route group name) to its backing table and JSONB payload column.
 *
 * Note the deliberate mismatch: the `references` resource is backed by the
 * `refs` table (payload column `reference`). Centralizing it here keeps that
 * quirk in one tested place rather than scattered string literals.
 *
 * `specimens` is intentionally absent — no backing table exists in the backend
 * schema yet, so that route stays on stub data (see the change proposal).
 *
 * Every version-chained resource here names a payload `source`, and its links
 * come from that source's x-link properties and items. The optional `links`
 * field is descriptor-declared enrichment for a resource its own repository reads
 * (`taxa` and `occurrences`, through linkProjections); `occurrences` also names a
 * source, which describes its records but is not read through. A
 * descriptor link is single-valued: a column on the resource's own row, or on a
 * row its repository joins one-to-one with it (`row`). A multi-valued link is
 * declared in a payload source, as an array of links. Other
 * FKs (`early_age_id`, `enterer_person_id`, …) remain unenriched. See design.md
 * for the head-resolution rationale (the backend swing trigger keeps these FKs
 * pointed at the current head, so a plain join resolves the current label +
 * lineage permid).
 *
 * @typedef {object} FieldFilter
 * @property {string} [jsonPath]  JSONB key within the payload to match (e.g. 'publicationType');
 *   a field filter's
 * @property {'eq'|'doi'|'foldedEq'|'allWords'|'familyNames'|'firstFamilyName'|'yearRange'|'linkPermid'|'taxonExact'|'taxonSubtree'|'citesReference'} op
 *   the match kind (field-filter-ops.js): its parameter schema, value parsing and predicate.
 *   The last three are LINK filters: they match a column holding a foreign key rather than a
 *   payload field, take one permid of `prefix`, and are translated to SQL by the resource's
 *   own repository (occurrence-repository.js)
 * @property {string} [prefix]  a link filter's permid prefix (e.g. 'COL')
 * @property {string} [target]  a link filter's target route group, for its description
 * @property {string} [note]    appended to the kind's parameter description
 * @property {string} [via]     a `citesReference` filter's column on the resource's row
 * @property {string[]} [children]  a `citesReference` filter's child tables (from the
 *   descriptor's `children`) whose column of the same name also counts
 *
 * @typedef {object} ResourceDescriptor
 * @property {string} table          backing table name
 * @property {string} [jsonbColumn]  JSONB payload column, for resources that have one.
 *   Absent for a derived table of typed columns (`taxa`), which the generic
 *   repository cannot read.
 * @property {boolean} [readOnly]    the resource has no write path; write verbs answer 405
 * @property {object} [source]       annotated payload source (payloadSchemas/): the source the
 *   resource's records conform to. Its x-link properties and items drive link includes, CSV
 *   columns and the published link components. Reads are built with merge() only for a
 *   descriptor that also has a `jsonbColumn`; such a descriptor declares no `links`.
 *   `taxa` and `occurrences` name one too, but are read by their own repositories and keep
 *   their `links` for SQL projection.
 * @property {object} [exportSource] the source CSV columns come from, when it is not `source`:
 *   collections add the `occurrences.count` their route attaches, references the `citedBy`
 *   counts (columns only with `include=citedBy`)
 * @property {ChildTable[]} [children] child tables merge() reads for a source-backed
 *   resource, each keyed back to the parent row by `fk`. Which column joins a child
 *   table to its parent is a fact about tables, so it lives here, not in the source.
 * @property {Record<string, LinkDeclaration>} [links]      declared link enrichment (output field → link)
 * @property {Record<string, FieldFilter>}     [filters]    declared field and link filters (param → match spec)
 * @property {Record<string, Include>}         [includes]   declared include names (name → spec);
 *   a read accepts them as `include=<name>,…` (resource-routes, "Named includes")
 *
 * @typedef {object} ChildTable
 * @property {string} table  child table name (e.g. 'additional_collection_refs')
 * @property {string} fk     its column holding the parent row's id (e.g. 'collection_id')
 *
 * @typedef {object} Include
 * @property {string} description  what the include adds to each record, for the parameter's description
 * @property {string} [link]  a LINK include: the source property it fills, either one link (an
 *   `x-link` property) or a list of links (an array whose `items` carry `x-link`); the annotation
 *   names the target. A dotted path (`identification.reference`) walks through object properties
 *   of the source to the link; an array is allowed only at its end. The link-include wrapper
 *   (link-includes.js) replaces each stub with the target's record. Absent for an include the
 *   resource's repository builds itself (`containingTaxa`), or a stored field it leaves out unless
 *   asked (`legacyIDs`, legacy-ids.js).
 * @property {string} [targetInclude]  an include OF THE LINK'S TARGET: the link stays a stub, and
 *   the field that include is named for is added to it, from the target read with it
 *   (`acceptedTaxon.containingTaxa` adds the taxon's `containingTaxa` to the `acceptedTaxon` stub).
 *   It must be declared by the target's descriptor, and the include's name must be
 *   `<link>.<targetInclude>` (resource-routes, "Named includes"; checked at startup). Absent, the
 *   link is filled with the target's record and the name is `<link>`.
 * @property {string} [fillWith]  an include of the link's target that the record filling the link is
 *   read with, for a link whose record should never be shown without it (`authority` on taxa is
 *   filled with the authority's `reference` filled too). Not with `targetInclude`.
 * @property {boolean} [csv]  the include fits the CSV column model (csv-output); a CSV request
 *   with an include lacking it is a 400
 * @property {boolean} [singleDefault]  the single read carries it without being asked (its default
 *   include set). For a link include the wrapper applies it; for an include its repository builds
 *   itself it is documentation, and the repository's `readHead` is what attaches it.
 */

import { authoritySource } from '../../../payloadSchemas/authority.schema.js';
import { collectionSource } from '../../../payloadSchemas/collection.schema.js';
import { PUBLICATION_TYPES, referenceSource } from '../../../payloadSchemas/reference.schema.js';
import { schemaSource } from '../../../payloadSchemas/schema.schema.js';
import { taxonSource } from '../../../payloadSchemas/taxon.schema.js';
import { occurrenceSource } from '../../../payloadSchemas/occurrence.schema.js';
import { LEGACY_IDS_INCLUDE } from './legacy-ids.js';
import { CITED_BY_RELATIONS } from './reference-citations.js';

/**
 * Link targets: what a link declaration's `target` resolves to.
 *
 * The key is a ROUTE GROUP NAME, and it does double duty — it selects the SQL
 * source (table + label source) *and* it is the href base appended to the
 * citing group's parent prefix (see link-hydration.js). One identifier for both
 * jobs means the queried row and the URL that points at it cannot drift apart,
 * which a separate `hrefBase` field would invite.
 *
 * A target declares its LABEL SOURCE in exactly one of two forms, because not
 * every linkable resource stores its content as JSONB:
 *
 *   payloadColumn + label   the label is a key inside a JSONB payload column
 *                           → `r.<payloadColumn>->>'<label>'`
 *   labelColumn             the label is a plain column on the table, and the
 *                           column name is also the emitted field name
 *                           → `r.<labelColumn>`
 *
 * `taxa` is the plain-column case: it is a derived table of typed columns with
 * no payload column at all. Declaring the form explicitly (rather than
 * inferring "no payloadColumn means a column") is deliberate — a target that
 * declares neither form throws a named error at projection time instead of
 * emitting SQL that fails with a 42703 against a column that does not exist.
 * That failure mode is exactly what shipped unnoticed inside a test fixture
 * before taxa arrived; see the change's design.md.
 *
 * The projection emits no head filter for the target: it relies on the target
 * being either version-chained with FKs swung to head (`refs`, `authorities`)
 * or single-rowed per permid (`taxa`, which declares `UNIQUE (permid)` and is
 * rebuilt in place). A future target for which neither holds would have to
 * declare an explicit head filter, and this registry is where that declaration
 * belongs.
 *
 * `table`, `payloadColumn` and `labelColumn` are interpolated into SQL, so
 * entries must be plain lowercase identifiers (enforced in repository.js).
 *
 * @typedef {object} LinkTarget
 * @property {string} table           backing table of the target route group
 * @property {string} [payloadColumn] JSONB payload column on that table
 * @property {string} [label]         JSONB key in that payload used as the link's label
 * @property {string} [labelColumn]   plain column used as the link's label, when
 *   the target has no JSONB payload; doubles as the emitted field name
 *
 * @type {Record<string, LinkTarget>}
 */
export const LINK_TARGETS = {
  references: { table: 'refs', payloadColumn: 'reference', label: 'title' },
  authorities: { table: 'authorities', payloadColumn: 'authority', label: 'citation' },
  collections: { table: 'collections', payloadColumn: 'collection', label: 'name' },
  taxa: { table: 'taxa', labelColumn: 'name' },
};

/**
 * A declared link from a resource to a target route group, keyed in `links` by
 * the output field name it produces. `via` names the column carrying the
 * foreign key; a descriptor link is single-valued. `on` states what that column
 * holds — the target's internal serial id, or the target lineage's `permid`
 * (which needs no id→permid translation). `row` names a row the resource's
 * repository joins one-to-one with its own, when `via` is on that row rather
 * than the resource's own: the repository maps the name to its alias.
 *
 * @typedef {object} LinkDeclaration
 * @property {string} target        target route group name (a {@link LINK_TARGETS} key)
 * @property {'id'|'permid'} on     what the `via` column holds
 * @property {string} via           FK column (e.g. 'authority_id')
 * @property {string} [row]         the joined row `via` is on (occurrences: 'winner',
 *   'identifiedTaxon'); absent for the resource's own row
 */

/**
 * The note naming the publication types that allow a reference field: those whose
 * `fields` list it, and `other`, which allows every field. Stored legacy refs can
 * carry the field on other types too, and the filter matches them.
 *
 * @param {string} field
 */
export function allowedOn(field) {
  const types = Object.entries(PUBLICATION_TYPES)
    .filter(([, { fields, unrestricted }]) => unrestricted || fields.includes(field))
    .map(([type]) => type);
  const list = types.length > 1 ? `${types.slice(0, -1).join(', ')} and ${types.at(-1)}` : types[0];
  return `Allowed on ${list}.`;
}

/**
 * The reference includes of collections and schemas: one per field. The single
 * read fills the primary by default; the additional references are opt-in, since
 * one collection has 466 of them.
 *
 * @type {Record<string, Include>}
 */
const REFERENCE_INCLUDES = {
  primaryReference: {
    description: "the primary reference's full record, as `GET /references/{permid}` returns it",
    link: 'primaryReference',
    singleDefault: true,
    csv: true,
  },
  additionalReferences: {
    description: "each additional reference's full record, as `GET /references/{permid}` returns it",
    link: 'additionalReferences',
    csv: true,
  },
};

/**
 * The `reference` filter of a resource with a primary reference and a child table of
 * additional references (collections, schemas): rule A, either field matches
 * (openspec/changes/add-reference-filters/design.md, D1–D3).
 *
 * @param {string} childTable
 */
const citesPrimaryOrAdditional = (childTable) => ({
  op: 'citesReference',
  prefix: 'REF',
  target: 'references',
  via: 'reference_id',
  children: [childTable],
  note: 'It matches `primaryReference` and every item of `additionalReferences`.',
});

/** @type {Record<string, ResourceDescriptor>} */
export const RESOURCE_DESCRIPTORS = {
  references: {
    table: 'refs',
    jsonbColumn: 'reference',
    source: referenceSource,
    // The first six are on fields every publication type carries (see
    // openspec/changes/add-reference-shared-filters/design.md); the rest are on
    // fields only some types allow, and match them on any type
    // (openspec/changes/add-reference-type-filters/design.md).
    filters: {
      publicationType: { jsonPath: 'publicationType', op: 'eq' },
      doi: { jsonPath: 'doi', op: 'doi' },
      title: { jsonPath: 'title', op: 'allWords' },
      authors: { jsonPath: 'authors', op: 'familyNames' },
      firstAuthor: { jsonPath: 'authors', op: 'firstFamilyName' },
      publicationYear: { jsonPath: 'publicationYear', op: 'yearRange' },
      journalTitle: { jsonPath: 'journalTitle', op: 'foldedEq', note: allowedOn('journalTitle') },
      seriesTitle: { jsonPath: 'seriesTitle', op: 'foldedEq', note: allowedOn('seriesTitle') },
      bookTitle: {
        jsonPath: 'bookTitle',
        op: 'allWords',
        note:
          `${allowedOn('bookTitle')} It is the book an article in an edited collection appears in; ` +
          "an edited collection's own title is in `title`.",
      },
      publisher: { jsonPath: 'publisher', op: 'allWords', note: allowedOn('publisher') },
      publicationCity: { jsonPath: 'publicationCity', op: 'allWords', note: allowedOn('publicationCity') },
      bookType: { jsonPath: 'bookType', op: 'eq', note: allowedOn('bookType') },
    },
    // What cites the reference (add-reference-reverse-relations): built by the
    // references read (lib/target-reads.js), so it has no `link`. On a single read by
    // default; never on a reference another resource's include fills.
    includes: {
      citedBy: {
        description:
          'Adds `citedBy`: the authorities, collections, occurrences and schemas citing the reference, ' +
          'each `{ count, href }`. `href` lists them (`…/api/v1/<group>?reference={permid}`, which ' +
          "matches any reference field a record shows: an occurrence's own or its current " +
          "identification's, a collection's or schema's primary or additional ones, an authority's), " +
          'and `count` is how many it lists. On the single read by default',
        csv: true,
        singleDefault: true,
      },
      legacyIDs: LEGACY_IDS_INCLUDE,
    },
    // CSV columns: the source's, then the four counts `include=citedBy` adds
    // (`citedBy.<group>.count`; the `href`s have no column). A CSV without the
    // include, or a reference filled into another CSV, has none of them
    // (link-includes.js, exportSourceFor).
    exportSource: {
      ...referenceSource,
      properties: {
        ...referenceSource.properties,
        citedBy: {
          type: 'object',
          readOnly: true,
          properties: Object.fromEntries(
            CITED_BY_RELATIONS.map((group) => [
              group,
              { type: 'object', properties: { count: { type: 'integer', minimum: 0 } } },
            ]),
          ),
        },
      },
    },
  },
  authorities: {
    table: 'authorities',
    jsonbColumn: 'authority',
    source: authoritySource,
    // A list page cites ~300 references, so only the single read fills it by default.
    includes: {
      reference: {
        description: "the reference's full record, as `GET /references/{permid}` returns it",
        link: 'reference',
        singleDefault: true,
        csv: true,
      },
      legacyIDs: LEGACY_IDS_INCLUDE,
    },
    filters: {
      reference: {
        op: 'citesReference',
        prefix: 'REF',
        target: 'references',
        via: 'reference_id',
        note: 'It matches `reference`.',
      },
    },
  },
  collections: {
    table: 'collections',
    jsonbColumn: 'collection',
    source: collectionSource,
    // CSV columns: the source's, then the occurrence count the collections
    // route attaches (`occurrences.count`; its `href` has no column).
    exportSource: {
      ...collectionSource,
      properties: {
        ...collectionSource.properties,
        occurrences: { type: 'object', readOnly: true, properties: { count: { type: 'integer', minimum: 0 } } },
      },
    },
    children: [{ table: 'additional_collection_refs', fk: 'collection_id' }],
    includes: { ...REFERENCE_INCLUDES, legacyIDs: LEGACY_IDS_INCLUDE },
    filters: { reference: citesPrimaryOrAdditional('additional_collection_refs') },
  },
  schemas: {
    table: 'schemas',
    jsonbColumn: 'schema',
    source: schemaSource,
    children: [{ table: 'additional_schema_refs', fk: 'schema_id' }],
    // The same includes as collections, so the two stay alike. Schemas offer no
    // CSV, so `csv` has no effect here.
    includes: { ...REFERENCE_INCLUDES, legacyIDs: LEGACY_IDS_INCLUDE },
    filters: { reference: citesPrimaryOrAdditional('additional_schema_refs') },
  },
  // `taxa` carries NO `jsonbColumn`: it is a derived table of typed columns. It
  // is therefore unreadable by the generic repository, which selects a payload
  // column and filters a version chain that `taxa` does not have — see
  // taxa-repository.js, and the guard in repositoryForResource(). Its `source`
  // describes the read, and drives its link includes, CSV columns and published
  // component; the descriptor `links` drive SQL projection and `href`s.
  taxa: {
    table: 'taxa',
    readOnly: true,
    source: taxonSource,
    // The chain is costly on a list (~457 kB of mostly-duplicate text per page of
    // 100) and cheap on a single read, so only the single read carries it by default.
    includes: {
      containingTaxa: {
        description: "the taxon's classification: the taxa containing it, immediate container first",
        singleDefault: true,
      },
      // The one fill that fills a link of the filled record too, so the reference
      // never appears without the `publishedInReference` that qualifies it (design D1).
      authority: {
        description:
          "the authority's record with its reference's full record, as `GET /authorities/{permid}` returns " +
          "it. The reference is where the name was published only when the authority's " +
          '`publishedInReference` is true',
        link: 'authority',
        fillWith: 'reference',
        singleDefault: true,
        csv: true,
      },
    },
    links: {
      authority: { target: 'authorities', on: 'id', via: 'authority_id' },
      // Self-referential: a taxon's accepted name is the row for its concept.
      accepted: { target: 'taxa', on: 'permid', via: 'concept_permid' },
    },
  },
  // `occurrences` is, like `taxa`, a derived table of typed columns with no
  // version chain, read by its own repository (occurrence-repository.js). Its
  // links are on the occurrence row (the root's collection and reference), on the
  // winning identification (its own reference) and on the identified taxon's row
  // (its accepted concept). The identified taxon itself is not a descriptor link:
  // its permid is a column, and it must survive having no `taxa` row (D4).
  // Its filters are link filters (a column, not a payload field).
  //
  // It names its `source` (the read it serves, never merge()d: there is no
  // `jsonbColumn`), whose x-links drive its includes, CSV columns and published
  // component, while the descriptor `links` drive SQL projection and `href`s
  // (occurrence-includes design D6). Each include is named for the path it adds
  // to: three fill a link, `acceptedTaxon.containingTaxa` adds only the chain to
  // its stub (D3a), and `legacyIDs` is a column. None is in a default set (a page can cite 650 collections
  // and 829 taxa).
  occurrences: {
    table: 'occurrences',
    readOnly: true,
    source: occurrenceSource,
    includes: {
      collection: {
        description: "the collection's record, as `GET /collections?ids={permid}` returns it",
        link: 'collection',
        csv: true,
      },
      reference: {
        description:
          "the root identification's reference's full record, as `GET /references/{permid}` returns it",
        link: 'reference',
        csv: true,
      },
      'identification.reference': {
        description:
          "the winning identification's reference's full record, as `GET /references/{permid}` returns it",
        link: 'identification.reference',
        csv: true,
      },
      'acceptedTaxon.containingTaxa': {
        description:
          "the accepted taxon's classification, added to the `acceptedTaxon` link as its " +
          '`containingTaxa`, as `GET /taxa/{permid}` returns it; the link is otherwise unchanged. ' +
          "The identified taxon (`identification.taxon`) always has the same classification: every " +
          "name of a taxon concept carries its concept's. Not available as CSV",
        link: 'acceptedTaxon',
        targetInclude: 'containingTaxa',
      },
      legacyIDs: LEGACY_IDS_INCLUDE,
    },
    links: {
      collection: { target: 'collections', on: 'id', via: 'collection_id' },
      reference: { target: 'references', on: 'id', via: 'reference_id' },
      'identification.reference': { target: 'references', on: 'id', via: 'reference_id', row: 'winner' },
      acceptedTaxon: { target: 'taxa', on: 'permid', via: 'concept_permid', row: 'identifiedTaxon' },
    },
    filters: {
      collection: { op: 'linkPermid', prefix: 'COL', target: 'collections' },
      taxon: { op: 'taxonExact', prefix: 'TXN', target: 'taxa' },
      withinTaxon: { op: 'taxonSubtree', prefix: 'TXN', target: 'taxa' },
      // Translated by occurrence-repository.js: the root's or the winner's reference.
      reference: {
        op: 'citesReference',
        prefix: 'REF',
        target: 'references',
        note:
          'It matches the reference the occurrence was recorded in (`reference`) and the one ' +
          "its current identification cites (`identification.reference`), not a superseded " +
          "identification's.",
      },
    },
  },
};

/**
 * Look up a resource's descriptor, or undefined if it has no backing table
 * (e.g. `specimens`).
 *
 * @param {string} resource
 * @returns {ResourceDescriptor | undefined}
 */
export function descriptorFor(resource) {
  return RESOURCE_DESCRIPTORS[resource];
}

/**
 * Look up a link target by route group name, or undefined if that group is not
 * a declared link target.
 *
 * @param {string} group
 * @returns {LinkTarget | undefined}
 */
export function targetFor(group) {
  return LINK_TARGETS[group];
}
