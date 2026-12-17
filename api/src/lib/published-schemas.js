/**
 * The response schemas the API publishes: each payload source's `out` variant,
 * transformed for publication, plus the nesting the API itself composes (the
 * schema tree, the taxon containing chain). Fastify registers them as shared
 * schemas (app.js), route response schemas reference them as `'<Name>#'`, and
 * the OpenAPI document lists them under `components.schemas`.
 *
 * The transform:
 * - storage annotations go (`x-storage` with its codec, `x-variant`, `$schema`,
 *   `$id`): the storage layer does not leak into the API;
 * - a dictionary-backed property (`x-enumFrom`) is a string whose description
 *   names its vocabulary in words, since curators may add values (its table is
 *   not named, and its values are not listed: `out` does not enforce them);
 * - each `x-link` becomes a `$ref` to a generated `<Target>Link` component, kept
 *   nullable where `out` allows `null`.
 * No `x-` keyword is left.
 *
 * The occurrence's `Identification` is the identification source's `out`
 * variant plus the `name` the API composes (lib/identified-name.js), after
 * `permid`, as the nested identification reads return it.
 *
 * Responses are tested against these schemas, not raw `out`, so the transform is
 * itself under test. See openspec/changes/add-openapi-for-reads/design.md, D3–D5
 * and D9.
 */

import { deriveVariant } from '../../../payloadSchemas/lib/variants.js';
import { authoritySource } from '../../../payloadSchemas/authority.schema.js';
import { collectionSource } from '../../../payloadSchemas/collection.schema.js';
import { referenceSource } from '../../../payloadSchemas/reference.schema.js';
import { schemaSource } from '../../../payloadSchemas/schema.schema.js';
import { characterSource } from '../../../payloadSchemas/character.schema.js';
import { stateSource } from '../../../payloadSchemas/state.schema.js';
import { taxonSource } from '../../../payloadSchemas/taxon.schema.js';
import { occurrenceSource } from '../../../payloadSchemas/occurrence.schema.js';
import { identificationSource } from '../../../payloadSchemas/identification.schema.js';
import { filledLinkTargets } from './link-includes.js';
import { RESOURCE_DESCRIPTORS } from './resource-tables.js';
import { CITED_BY_RELATIONS } from './reference-citations.js';

/** A link target route group → the singular its component is named for. */
const LINK_TARGET_NAMES = { references: 'Reference', authorities: 'Authority', collections: 'Collection', taxa: 'Taxon' };

/**
 * Each dictionary a published property draws from, in words. A new dictionary
 * needs an entry here, or publishing throws: the table name is not published.
 */
const VOCABULARIES = {
  admin0: 'ISO 3166-1 country codes',
  admin1: 'ISO 3166-2 subdivision codes',
  book_types: 'book types',
  collection_methods: 'collection methods',
  coordinate_bases: 'coordinate bases',
  dating_methods: 'dating methods',
  geographic_scales: 'geographic scales',
  languages: 'languages',
  lithologies: 'lithologies',
  lithology_adjectives: 'lithology adjectives',
  maritime: 'IHO sea area names',
  nomenclatural_statuses: 'nomenclatural statuses',
  notable_features: 'notable features',
  parts_preserved: 'parts preserved',
  preservation_modes: 'preservation modes',
  taxonomy_ranks: 'taxonomic ranks',
};

const STRIPPED = new Set(['$schema', '$id', 'x-storage', 'x-variant', 'x-enumFrom']);

const ref = (name) => ({ $ref: `${name}#` });
const nullable = (schema) => ({ anyOf: [schema, { type: 'null' }] });
const isObject = (v) => v && typeof v === 'object' && !Array.isArray(v);

/** A schema's description with a sentence appended. */
const describe = (node, sentence) => (node.description ? `${node.description}. ${sentence}` : sentence);

/**
 * Publish one schema node and everything under it. Each link met is recorded in
 * `links` (target → its component) and replaced by a reference to it.
 */
function publishNode(node, links) {
  if (Array.isArray(node)) return node.map((n) => publishNode(n, links));
  if (!isObject(node)) return node;
  if (node['x-link']) return linkReference(node, links);

  const out = {};
  for (const [key, value] of Object.entries(node)) {
    if (!STRIPPED.has(key)) out[key] = publishNode(value, links);
  }
  if (node['x-enumFrom']) {
    const vocabulary = VOCABULARIES[node['x-enumFrom'].table];
    if (!vocabulary) throw new Error(`No published name for the dictionary '${node['x-enumFrom'].table}'`);
    out.description = describe(node, `A term from the ${vocabulary} vocabulary; curators may add terms, so the values are not listed`);
  }
  return out;
}

/** Replace a link node with a reference to its target's component, recording the component. */
function linkReference(node, links) {
  const { target, label } = node['x-link'];
  const name = LINK_TARGET_NAMES[target];
  if (!name) throw new Error(`No published name for the link target '${target}'`);

  const known = links.get(target);
  if (known && known.label !== label) {
    throw new Error(`Links to '${target}' are declared with two labels: '${known.label}' and '${label}'`);
  }
  if (!known) {
    const { properties, required, additionalProperties } = node;
    links.set(target, {
      label,
      schema: {
        $id: `${name}Link`,
        type: 'object',
        description:
          `A link to a ${name.toLowerCase()}: its \`permid\`, its \`${label}\`, and \`href\`, ` +
          `its read URL (\`…/api/v1/${target}/{permid}\`).`,
        properties: publishNode(properties, links),
        required,
        additionalProperties,
      },
    });
  }

  const link = Array.isArray(node.type) && node.type.includes('null') ? nullable(ref(`${name}Link`)) : ref(`${name}Link`);
  return node.description ? { description: node.description, ...link } : link;
}

/** A source's `out` variant, published, under the component name `$id`. */
function publishSource(source, links) {
  return { $id: source.title, ...publishNode(deriveVariant(source, 'out'), links) };
}

const arrayOf = (name, description) => ({ type: 'array', items: ref(name), description });

/**
 * Every published component, links first. Built fresh on each call, so callers
 * may not share mutations.
 *
 * @returns {object[]} schemas, each with its component name as `$id`
 */
export function publishedComponents() {
  const links = new Map();
  const [collection, reference, authority, schema, character, state, taxon, occurrence, identification] = [
    collectionSource, referenceSource, authoritySource, schemaSource, characterSource, stateSource, taxonSource,
    occurrenceSource, identificationSource,
  ].map((source) => publishSource(source, links));

  // An identification's full record (lib/occurrence-repository.js): `name` after
  // `permid`, and `taxon` null rather than absent when the name did not resolve.
  const { permid: identificationPermid, ...identificationRest } = identification.properties;
  identification.properties = {
    permid: identificationPermid,
    name: {
      type: ['string', 'null'],
      description:
        'the name formatted for display from the ranks in `identification`; null when no rank has a name. ' +
        'The ranks are the authoritative form',
    },
    ...identificationRest,
  };
  identification.required = ['permid', 'name', 'taxon', 'reference'];

  // The schema tree (lib/schema-tree.js): a single read adds `characters`, each
  // character nests characters and states, each state nests states.
  schema.properties.characters = arrayOf('Character', "The schema's characters, nested. Present on a single read only");
  character.properties.characters = arrayOf('Character', 'Child characters, in order');
  character.properties.states = arrayOf('State', "The character's states, in order");
  character.required = [...(character.required ?? []), 'characters', 'states'];
  state.properties.states = arrayOf('State', 'Child states, in order');
  state.required = [...(state.required ?? []), 'states'];

  // A collection's reverse relation to its occurrences, added by the collections
  // route (not stored, so not in the source). Not required: the repository's
  // records, validated against this same component, lack it.
  collection.properties.occurrences = {
    type: 'object',
    readOnly: true,
    description:
      "The collection's occurrences. Always present: a collection no occurrence cites has count 0, " +
      'and its link lists an empty page',
    properties: {
      count: { type: 'integer', minimum: 0, description: 'how many occurrences `href` lists' },
      href: { type: 'string', description: 'lists the occurrences: `…/api/v1/occurrences?collection={permid}`' },
    },
    required: ['count', 'href'],
    additionalProperties: false,
  };

  // What cites a reference, added by the references read when its include set has
  // `citedBy` (add-reference-reverse-relations): not stored, so not in the source,
  // and not required.
  reference.properties.citedBy = {
    type: 'object',
    readOnly: true,
    description:
      'What in the database cites the reference. Present when the read\'s include set has `citedBy`: by ' +
      'default on a single read, with `include=citedBy` on a list; never on a reference filled into ' +
      'another record',
    properties: Object.fromEntries(
      CITED_BY_RELATIONS.map((group) => [
        group,
        {
          type: 'object',
          description: `The ${group} citing the reference`,
          properties: {
            count: { type: 'integer', minimum: 0, description: `how many ${group} \`href\` lists` },
            href: {
              type: 'string',
              description: `lists the ${group}: \`…/api/v1/${group}?reference={permid}\``,
            },
          },
          required: ['count', 'href'],
          additionalProperties: false,
        },
      ]),
    ),
    required: CITED_BY_RELATIONS,
    additionalProperties: false,
  };

  // The taxon containing chain (lib/taxa-repository.js): the immediate
  // container first, each nesting the next one root-ward, the root's chain null.
  const chain = {
    description: 'The containing taxa, immediate container first; null at the root',
    ...nullable(ref('ContainingTaxon')),
  };
  taxon.properties.containingTaxa = {
    ...chain,
    description:
      `${chain.description}. Present when the read's include set has \`containingTaxa\`: ` +
      'by default on a single read, with `include=containingTaxa` on a list',
  };
  const { permid, name, rank } = taxon.properties;
  const containingTaxon = {
    $id: 'ContainingTaxon',
    type: 'object',
    description: 'A taxon in a classification chain',
    properties: {
      permid,
      name,
      rank,
      href: { type: 'string', description: 'read URL of this taxon' },
      containingTaxa: chain,
    },
    required: ['permid', 'name', 'rank', 'href', 'containingTaxa'],
    additionalProperties: false,
  };

  // A stored field no read carries unless asked (lib/legacy-ids.js). It is already
  // optional in every source, so only its description changes.
  const withTree = [character, state];
  for (const component of [collection, reference, authority, schema, character, state, occurrence, identification]) {
    const legacyIDs = component.properties.legacyIDs;
    legacyIDs.description = describe(
      legacyIDs,
      'Identifiers in the systems the record was migrated from. Present only with `include=legacyIDs`' +
        `${withTree.includes(component) ? " on the schema's single read" : ''}, when the record has any`,
    );
  }

  // A link an include fills (`reference` on authorities, `collection` on
  // occurrences) carries its target's list record, so its component also
  // describes every field of the target's, optional: one component for the link
  // with and without the include. A link a target include adds to
  // (`acceptedTaxon.containingTaxa`) gains only that field: `TaxonLink` gets
  // `containingTaxa`, the taxon component's own.
  const published = [collection, reference, authority, schema, character, state, taxon, occurrence, identification];
  for (const [target, { adds, fillWith }] of filledLinkTargets()) {
    const link = links.get(target)?.schema;
    const full = published.find((component) => component.$id === LINK_TARGET_NAMES[target]);
    if (!link || !full) throw new Error(`No published link or component for the filled link target '${target}'`);
    // A filled record has no includes of its own (one level deep), so the fields
    // the target's own includes add (`citedBy` on references) are not on the link.
    const own = Object.keys(RESOURCE_DESCRIPTORS[target]?.includes ?? {}).filter(
      (name) => !RESOURCE_DESCRIPTORS[target].includes[name].link,
    );
    const fields = adds ? [...adds] : Object.keys(full.properties).filter((key) => !own.includes(key));
    const extra = fields.filter((key) => !(key in link.properties)).map((key) => [key, full.properties[key]]);
    link.properties = { ...link.properties, ...structuredClone(Object.fromEntries(extra)) };
    const name = LINK_TARGET_NAMES[target].toLowerCase();
    const query = `ids={permid}${fillWith ? `&include=${fillWith}` : ''}`;
    link.description += adds
      ? ` An include naming the link followed by ${fields.map((f) => `\`.${f}\``).join(' or ')} adds that ` +
        'field to it, as the target\'s own read returns it; otherwise it has only these three.'
      : ` When the read includes the ${name}, the link also carries every field of its record, as ` +
        `\`…/api/v1/${target}?${query}\` returns it; otherwise only these three.`;
  }

  return [
    ...[...links.values()].map((link) => link.schema),
    collection, reference, authority, schema, character, state, taxon, containingTaxon, occurrence, identification,
  ];
}
