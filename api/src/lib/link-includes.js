/**
 * Link includes (reference-enrichment; authority-include-reference design D1–D3).
 *
 * A link include names a single-valued `x-link` property of the resource's payload
 * source (`includes: { reference: { link: 'reference', … } }`). When it is in a read's
 * include set, each record's stub at that property is replaced by the target's own
 * record, as the target's route returns it as `data`. `href` is added afterwards by
 * the usual hydration, since the filled object still has `permid`.
 *
 * The fill wraps the resource's repository, so the list, the single read and the
 * export path all get it through the calls they already make. A page's links are
 * read in ONE target read: the distinct permids it cites, with an explicit limit
 * equal to their number (the target's default page size would silently drop the
 * rest). A page is at most MAX_LIMIT records, so one `= ANY` read always suffices.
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
 * The link includes among `includes`: name → { field, target }.
 *
 * @param {object} source  the resource's annotated payload source
 * @param {Record<string, import('./resource-tables.js').Include>} [includes]
 * @returns {Map<string, { field: string, target: string }>}
 */
export function linkIncludes(source, includes = {}) {
  const found = new Map();
  for (const [name, include] of Object.entries(includes)) {
    if (!include.link) continue;
    const target = source?.properties?.[include.link]?.['x-link']?.target;
    if (!target) throw new Error(`Include '${name}' names '${include.link}', which is not a link of ${source?.title}`);
    found.set(name, { field: include.link, target });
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

  async function fill(records, names) {
    for (const name of names) {
      const spec = declared.get(name);
      if (spec) await fillLink(records, spec.field, targets[spec.target]);
    }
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
 * Replace each record's link at `field` with the target's record for its permid,
 * read once for the distinct permids. A null link stays null; a permid the read
 * does not return (no longer a current head) keeps its stub. Mutates the records.
 */
async function fillLink(records, field, target) {
  const ids = [...new Set(records.map((r) => r[field]?.permid).filter(Boolean))];
  if (ids.length === 0) return;
  const { records: found } = await target.readHeads({ ids, page: { limit: ids.length } });
  const byPermid = new Map(found.map((r) => [r.permid, r]));
  for (const record of records) {
    const full = byPermid.get(record[field]?.permid);
    if (full) record[field] = { ...full };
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
