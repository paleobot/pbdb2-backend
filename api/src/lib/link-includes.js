/**
 * Link includes (reference-enrichment; authority-include-reference design D1–D3,
 * collection-schema-include-references design D1–D3).
 *
 * A link include names an `x-link` property of the resource's payload source: one
 * link (`includes: { reference: { link: 'reference', … } }`) or an array whose
 * items are links (`additionalReferences`). When it is in a read's include set,
 * each stub at that property, or each item of that array, is replaced by the
 * target's own record, as the target's route returns it as `data`. Array items
 * are replaced in place, so their order and number are unchanged. `href` is added
 * afterwards by the usual hydration, since the filled object still has `permid`.
 *
 * The fill wraps the resource's repository, so the list, the single read and the
 * export path all get it through the calls they already make. A read's links are
 * filled with ONE read per target: the distinct permids that every requested
 * include into that target cites, with an explicit limit equal to their number
 * (the target's default page size would silently drop the rest). A page of
 * collections can cite more than MAX_LIMIT references through its arrays (1,909 on
 * the worst localhost page); the target repository applies the given limit
 * without clamping it, so one `= ANY` read still suffices.
 *
 * A filled link's target is a route group whose descriptor names a payload source:
 * that source gives its CSV columns (linkExpansions) and, through the targets every
 * link include fills (filledLinkTargets), its fields on the published link component.
 */

import { RESOURCE_DESCRIPTORS, descriptorFor } from './resource-tables.js';

/**
 * @typedef {{ readHead: (permid: string, opts?: { includes?: Set<string> }) => Promise<object|null>,
 *   readHeads: (criteria?: object) => Promise<{ records: object[], hasMore: boolean }> }} Repository
 */

/**
 * The link includes among `includes`: name → { field, target, many }, where `many`
 * says the field is an array of links.
 *
 * @param {object} source  the resource's annotated payload source
 * @param {Record<string, import('./resource-tables.js').Include>} [includes]
 * @returns {Map<string, { field: string, target: string, many: boolean }>}
 */
export function linkIncludes(source, includes = {}) {
  const found = new Map();
  for (const [name, include] of Object.entries(includes)) {
    if (!include.link) continue;
    const prop = source?.properties?.[include.link];
    const target = prop?.['x-link']?.target ?? prop?.items?.['x-link']?.target;
    if (!target) throw new Error(`Include '${name}' names '${include.link}', which is not a link of ${source?.title}`);
    found.set(name, { field: include.link, target, many: !prop['x-link'] });
  }
  return found;
}

/**
 * Wrap `repository` so its reads fill the link includes they are asked for.
 *
 * - `readHeads(criteria)` fills each link include in `criteria.includes`;
 * - `readHead(permid, { includes })` fills each link include in `includes` and
 *   each one declared `singleDefault`.
 *
 * With no link includes declared, or no repository (no database: stub reads), the
 * repository is returned unchanged.
 *
 * @param {Repository | undefined} repository
 * @param {object} opts
 * @param {object} opts.source  the resource's annotated payload source
 * @param {Record<string, import('./resource-tables.js').Include>} [opts.includes]
 * @param {Record<string, Repository | undefined>} opts.targets  target route group → its repository
 * @returns {Repository | undefined}
 */
export function withLinkIncludes(repository, { source, includes, targets }) {
  const declared = linkIncludes(source, includes);
  if (!repository || declared.size === 0) return repository;
  for (const [name, { target }] of declared) {
    if (!targets[target]) throw new Error(`Include '${name}' needs a repository for '${target}'`);
  }
  const singleDefaults = [...declared.keys()].filter((name) => includes[name].singleDefault);

  /** Fill the named link includes, one target read for all the fields that share a target. */
  async function fill(records, names) {
    const byTarget = new Map();
    for (const name of names) {
      const spec = declared.get(name);
      if (spec) byTarget.set(spec.target, [...(byTarget.get(spec.target) ?? []), spec]);
    }
    for (const [target, specs] of byTarget) await fillLinks(records, specs, targets[target]);
  }

  return {
    async readHeads(criteria = {}) {
      const page = await repository.readHeads(criteria);
      await fill(page.records, criteria.includes ?? []);
      return page;
    },

    async readHead(permid, opts = {}) {
      const record = await repository.readHead(permid, opts);
      if (record) await fill([record], new Set([...singleDefaults, ...(opts.includes ?? [])]));
      return record;
    },
  };
}

/**
 * Replace the stubs at each spec's field (each item, for an array of links) with
 * the target's record for its permid, read once for the distinct permids of every
 * field. A null link stays null and an empty array stays empty; a permid the read
 * does not return (no longer a current head) keeps its stub. Mutates the records.
 */
async function fillLinks(records, specs, target) {
  const stubsOf = (record, { field, many }) =>
    many ? (Array.isArray(record[field]) ? record[field] : []) : [record[field]];

  const ids = new Set();
  for (const record of records) {
    for (const spec of specs) {
      for (const stub of stubsOf(record, spec)) if (stub?.permid) ids.add(stub.permid);
    }
  }
  if (ids.size === 0) return;

  const { records: found } = await target.readHeads({ ids: [...ids], page: { limit: ids.size } });
  const byPermid = new Map(found.map((r) => [r.permid, r]));
  const filled = (stub) => {
    const full = byPermid.get(stub?.permid);
    return full ? { ...full } : stub;
  };

  for (const record of records) {
    for (const { field, many } of specs) {
      if (many) {
        if (Array.isArray(record[field])) record[field] = record[field].map(filled);
      } else if (byPermid.has(record[field]?.permid)) {
        record[field] = filled(record[field]);
      }
    }
  }
}

/**
 * The links a CSV of `source` expands for an include set: the sorted names of its
 * CSV-capable link includes, and `expand` (the link's field → its target's source)
 * for csv.js.
 *
 * @param {object} [source]  the exported payload source
 * @param {Record<string, import('./resource-tables.js').Include>} [includeDefs]
 * @param {Iterable<string>} [includes]  the request's include set
 * @returns {{ names: string[], expand: Record<string, object> }}
 */
export function linkExpansions(source, includeDefs = {}, includes = []) {
  const declared = linkIncludes(source, includeDefs);
  const names = [...includes].filter((name) => declared.has(name) && includeDefs[name].csv).sort();
  const expand = Object.fromEntries(
    names.map((name) => [declared.get(name).field, descriptorFor(declared.get(name).target).source]),
  );
  return { names, expand };
}

/**
 * The target route groups some descriptor's link include fills (`references`).
 *
 * @returns {Set<string>}
 */
export function filledLinkTargets() {
  const targets = new Set();
  for (const { source, includes } of Object.values(RESOURCE_DESCRIPTORS)) {
    for (const { target } of linkIncludes(source, includes).values()) targets.add(target);
  }
  return targets;
}
