/**
 * Link includes (reference-enrichment; authority-include-reference design D1–D3,
 * collection-schema-include-references design D1–D3, occurrence-includes design D1–D5,
 * taxa-include-authority design D1–D4).
 *
 * A link include names an `x-link` property of the resource's payload source by
 * its path: one link (`includes: { reference: { link: 'reference', … } }`), an
 * array whose items are links (`additionalReferences`), or a link inside an
 * object the record embeds (`identification.reference`; arrays only at the end of
 * the path). An include's name is its path, and the name says exactly what it
 * adds:
 *
 * - a name ENDING at the link (`collection`, `identification.reference`) FILLS it:
 *   each stub, or each item of the array, is replaced by the target's record
 *   exactly as the target's list returns it;
 * - a name CONTINUING past the link names one include OF ITS TARGET
 *   (`targetInclude`): `acceptedTaxon.containingTaxa` leaves `acceptedTaxon` a
 *   stub and ADDS to it the one field that include is named for, `containingTaxa`,
 *   from the taxon read with `include=containingTaxa`. The link is not filled:
 *   `rank`, `authority` and the rest come only with an include of the link itself.
 *
 * Either way the target is read by the target route's own read
 * (target-reads.js), its records passed through the target route's own
 * `hydrate`. So a filled collection carries its reverse relation
 * (`occurrences: { count, href }`) and the `href`s of its own links, and an added
 * chain its entries' `href`s. The target's single-read defaults are not applied:
 * filling is one level deep, and a filled collection's `primaryReference` stays a
 * stub. One include is declared otherwise (`fillWith`): `authority` on taxa reads the
 * authority with its own `reference` include, so its reference is filled too and never
 * appears without the `publishedInReference` beside it. Array items are replaced in place, so their order and number are
 * unchanged. The link's own `href` is added afterwards by the citing route's
 * hydration, since it still has `permid`. Both are checked when the includes are
 * declared: the name must be `link` or `link.targetInclude`.
 *
 * The fill wraps the resource's repository, so the list, the single read and the
 * export path all get it through the calls they already make. A read's links are
 * filled with ONE read per target and target include: the distinct permids
 * that every requested include into it cites (`reference` and
 * `identification.reference` share one), with an explicit limit equal to their
 * number (the target's default page size would silently drop the rest). A page of
 * collections can cite more than MAX_LIMIT references through its arrays (1,909 on
 * the worst localhost page); the target repository applies the given limit
 * without clamping it, so one `= ANY` read still suffices.
 *
 * A filled link's target is a route group whose descriptor names a payload source:
 * its CSV columns (`exportSource ?? source`) give the expanded columns
 * (linkExpansions) and, through the targets every link include fills
 * (filledLinkTargets), its published component gives the fields of its link
 * component.
 */

import { RESOURCE_DESCRIPTORS, descriptorFor } from './resource-tables.js';

/**
 * @typedef {{ readHead: (permid: string, opts?: { includes?: Set<string> }) => Promise<object|null>,
 *   readHeads: (criteria?: object) => Promise<{ records: object[], hasMore: boolean }> }} Repository
 *
 * @typedef {object} TargetRead  a target route group's own read (target-reads.js)
 * @property {Repository | undefined} repository
 * @property {(record: object) => object} [hydrate]  the target route's hydration of one record
 *
 * @typedef {object} LinkInclude
 * @property {string[]} path            the link's path: object steps, then the link's property
 * @property {string} target            the target route group
 * @property {boolean} many             the property is an array of links
 * @property {string} [targetInclude]   the target's include whose field is added to the stub;
 *   absent when the link is filled with the target's record
 * @property {string} [fillWith]        the target's include the filling record is read with
 */

/**
 * The link includes among `includes`, each checked: its path resolves through
 * object properties of `source` to an `x-link` property or an array of them, its
 * target include (if any) is declared by the target, and its name is its path.
 * Each failure throws, naming the include.
 *
 * @param {object} source  the resource's annotated payload source
 * @param {Record<string, import('./resource-tables.js').Include>} [includes]
 * @returns {Map<string, LinkInclude>}
 */
export function linkIncludes(source, includes = {}) {
  const found = new Map();
  for (const [name, include] of Object.entries(includes)) {
    if (!include.link) continue;
    const path = include.link.split('.');
    let node = source;
    for (const step of path.slice(0, -1)) {
      node = node?.properties?.[step];
      if (!node?.properties || node['x-link']) {
        throw new Error(`Include '${name}' walks through '${step}', which is not an object of ${source?.title}`);
      }
    }
    const prop = node?.properties?.[path.at(-1)];
    const target = prop?.['x-link']?.target ?? prop?.items?.['x-link']?.target;
    if (!target) throw new Error(`Include '${name}' names '${include.link}', which is not a link of ${source?.title}`);

    const { targetInclude, fillWith } = include;
    const ofTarget = targetInclude ?? fillWith;
    if (ofTarget !== undefined && !(ofTarget in (descriptorFor(target)?.includes ?? {}))) {
      throw new Error(`Include '${name}' names '${ofTarget}', which '${target}' does not declare`);
    }
    const expected = targetInclude === undefined ? include.link : `${include.link}.${targetInclude}`;
    if (name !== expected) throw new Error(`Include '${name}' adds '${expected}', so it must be named so`);

    found.set(name, {
      path, target, many: !prop['x-link'],
      ...(targetInclude !== undefined ? { targetInclude } : {}),
      ...(fillWith !== undefined ? { fillWith } : {}),
    });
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
 * @param {Record<string, TargetRead>} opts.targets  target route group → its read
 * @returns {Repository | undefined}
 */
export function withLinkIncludes(repository, { source, includes, targets }) {
  const declared = linkIncludes(source, includes);
  if (!repository || declared.size === 0) return repository;
  for (const [name, { target }] of declared) {
    if (!targets[target]?.repository) throw new Error(`Include '${name}' needs a repository for '${target}'`);
  }
  const singleDefaults = [...declared.keys()].filter((name) => includes[name].singleDefault);

  /** Fill the named link includes, one read per target and target include. */
  async function fill(records, names) {
    const groups = new Map();
    for (const name of names) {
      const spec = declared.get(name);
      if (!spec) continue;
      const key = `${spec.target} ${spec.targetInclude ?? ''} ${spec.fillWith ?? ''}`;
      groups.set(key, [...(groups.get(key) ?? []), spec]);
    }
    for (const specs of groups.values()) await fillLinks(records, specs, targets[specs[0].target]);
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

/** The object holding a link at `path` (the record itself for a root link), or undefined. */
function parentOf(record, path) {
  let node = record;
  for (const step of path.slice(0, -1)) {
    node = node?.[step];
    if (node == null || typeof node !== 'object') return undefined;
  }
  return node;
}

/**
 * Fill the stubs at each spec's path (each item, for an array of links) from the
 * target's hydrated record for its permid, read once for the distinct permids of
 * every spec, with the specs' shared target include or `fillWith`. With no target
 * include the stub is replaced by a copy of the record; with one, the stub is kept and the
 * field the target include is named for is added to it. A null link, or a null or
 * absent embedded object on the way to it, is left alone, and an empty array
 * stays empty; a permid the read does not return (no longer a current head) keeps
 * its stub. Mutates the records.
 *
 * @param {object[]} records
 * @param {LinkInclude[]} specs  all into one target, with one target include or `fillWith` (or neither)
 * @param {TargetRead} target
 */
async function fillLinks(records, specs, { repository, hydrate = (record) => record }) {
  const at = (record, { path, many }) => {
    const parent = parentOf(record, path);
    const field = path.at(-1);
    if (!parent) return { parent, field, stubs: [] };
    const value = parent[field];
    return { parent, field, stubs: many ? (Array.isArray(value) ? value : []) : [value] };
  };

  const ids = new Set();
  for (const record of records) {
    for (const spec of specs) {
      for (const stub of at(record, spec).stubs) if (stub?.permid) ids.add(stub.permid);
    }
  }
  if (ids.size === 0) return;

  const { targetInclude, fillWith } = specs[0];
  const include = targetInclude ?? fillWith;
  const { records: found } = await repository.readHeads({
    ids: [...ids],
    page: { limit: ids.size },
    includes: new Set(include === undefined ? [] : [include]),
  });
  const byPermid = new Map(found.map((r) => [r.permid, hydrate(r)]));
  // The field an include adds is the one it is named for (resource-routes, "Named includes").
  const added = targetInclude?.split('.')[0];
  const filled = (stub) => {
    const full = byPermid.get(stub?.permid);
    if (!full) return stub;
    return added === undefined ? { ...full } : { ...stub, [added]: full[added] };
  };

  for (const record of records) {
    for (const spec of specs) {
      const { parent, field } = at(record, spec);
      if (!parent) continue;
      if (spec.many) {
        if (Array.isArray(parent[field])) parent[field] = parent[field].map(filled);
      } else if (byPermid.has(parent[field]?.permid)) {
        parent[field] = filled(parent[field]);
      }
    }
  }
}

/**
 * The links a CSV of `source` expands for an include set: the sorted names of its
 * CSV-capable link includes, and `expand` for csv.js, the link's dotted path → the
 * source its target's CSV columns come from (`exportSource ?? source`) and the
 * expansions inside that one (the `reference` of a taxon's filled `authority`).
 *
 * @typedef {{ source: object, expand: Record<string, Expansion> }} Expansion
 *
 * @param {object} [source]  the exported payload source
 * @param {Record<string, import('./resource-tables.js').Include>} [includeDefs]
 * @param {Iterable<string>} [includes]  the request's include set
 * @returns {{ names: string[], expand: Record<string, Expansion> }}
 */
export function linkExpansions(source, includeDefs = {}, includes = []) {
  const declared = linkIncludes(source, includeDefs);
  const names = [...includes].filter((name) => declared.has(name) && includeDefs[name].csv).sort();
  const expand = Object.fromEntries(
    names.map((name) => {
      const { path, target, fillWith } = declared.get(name);
      const { source: own, exportSource = own, includes: ownIncludes } = descriptorFor(target);
      // A filled record is the target's list record with no includes of its own but `fillWith`.
      const read = fillWith === undefined ? [] : [fillWith];
      return [path.join('.'), {
        source: exportSourceFor(exportSource, ownIncludes, read),
        expand: linkExpansions(exportSource, ownIncludes, read).expand,
      }];
    }),
  );
  return { names, expand };
}

/**
 * The export source for an include set: `exportSource` without the field of each
 * include the resource builds itself (no `link`) that the set lacks, so its columns
 * appear only with the include (`citedBy` on references). The same object when
 * nothing is left out, so serializers stay cached by include set.
 *
 * @param {object} exportSource
 * @param {Record<string, import('./resource-tables.js').Include>} [includeDefs]
 * @param {Iterable<string>} [includes]
 * @returns {object}
 */
export function exportSourceFor(exportSource, includeDefs = {}, includes = []) {
  const asked = new Set(includes);
  const absent = Object.entries(includeDefs)
    .filter(([name, def]) => !def.link && !asked.has(name) && name in (exportSource.properties ?? {}))
    .map(([name]) => name);
  if (absent.length === 0) return exportSource;
  const properties = { ...exportSource.properties };
  for (const name of absent) delete properties[name];
  return { ...exportSource, properties };
}

/**
 * What some descriptor's link includes can put on a link into each target route
 * group: the target's record, when an include fills the link (`references`,
 * `collections`, and `authorities` read with its `reference`), otherwise `adds`, the
 * set of fields target includes add to the stub (`taxa`: `containingTaxa`).
 *
 * @returns {Map<string, { adds?: Set<string>, fillWith?: string }>}
 */
export function filledLinkTargets() {
  const targets = new Map();
  for (const { source, includes } of Object.values(RESOURCE_DESCRIPTORS)) {
    for (const { target, targetInclude, fillWith } of linkIncludes(source, includes).values()) {
      const known = targets.get(target);
      if (targetInclude === undefined) targets.set(target, fillWith === undefined ? {} : { fillWith });
      else if (!known || known.adds) targets.set(target, { adds: new Set([...(known?.adds ?? []), targetInclude.split('.')[0]]) });
    }
  }
  return targets;
}
