/**
 * Generic read repository for the version-chained resource tables.
 *
 * The backend is append-only: each row carries a `permid` (stable across
 * versions), a JSONB payload, a version chain (`preceded_by_id` /
 * `succeeded_by_id`), and soft deletion (`removed`). A "read" is therefore
 * always "give me the current head of the lineage" — the row with no successor
 * that is not soft-removed. The version/lineage logic itself lives in the
 * database (plpgsql triggers), so the app side stays this thin.
 *
 * One engine serves every version-chained resource, parameterized by the
 * descriptor map — mirroring the route factory in crud-routes.js. A schema's
 * single read adds its character/state tree to the head read here (see
 * schema-tree.js).
 *
 * Every resource it reads names a payload `source`, and is read through the
 * shared payload code: the head query selects `permid`, the payload, `id` when
 * there are child rows to find, and the columns the source's x-storage names
 * (through a codec's select expression where it has one); the descriptor's
 * `children` are read for the page's head ids; and each record is `merge()`d
 * with one codec context per read (see sourceRecords). Links come from the
 * source's x-link properties and items. Descriptor `links` are for `taxa` and
 * `occurrences`, which have their own repositories and use linkProjections
 * from here.
 */

import {
  merge, collectCodecSources, loadCodecContext, codecKeySites, storageSelects,
} from '../../../payloadSchemas/lib/storage.js';
import { descriptorFor, targetFor } from './resource-tables.js';
import { DEFAULT_LIMIT } from './list-filters.js';
import { filterOp } from './field-filter-ops.js';
import { BACKWARD, permidNumber } from './cursor.js';
import { withLegacyIdsIf } from './legacy-ids.js';

const HEAD_FILTER = 'succeeded_by_id IS NULL AND NOT COALESCE(removed, false)';

/**
 * Quote a SQL identifier. Table/column names originate only from the trusted
 * descriptor map (never request input), but quoting keeps them safe and exact.
 *
 * @param {string} name
 */
function ident(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

/**
 * Quote a SQL string literal. Used for a JSONB key in a `->>'key'` path, where
 * the key is a string literal (not an identifier). The key originates only from
 * the trusted descriptor's filter config (never request input); escaping keeps
 * it exact and injection-proof regardless. Filter *values* are request input and
 * are always bound as parameters, never passed here.
 *
 * @param {string} value
 */
function literal(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

/**
 * A name that was a SQL literal before link targets became data: the target's
 * table, payload column and label column. They are interpolated unquoted so the
 * generated SQL is unchanged from the hand-written form they replace; since they
 * now come from the descriptor/registry rather than the template, the shape
 * check is what keeps that safe. Names that were already interpolated (`via` on
 * the citing table, the output field) keep their {@link ident} quoting.
 *
 * @param {string} name
 */
function bareIdent(name) {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) {
    throw new Error(`Unsafe SQL identifier in link config: ${name}`);
  }
  return name;
}

/**
 * Build the embedded `{ permid, <label> }` object for one link target, reading
 * the label from whichever source the target declares: a key inside a JSONB
 * payload column, or a plain column on the table. The emitted shape is
 * identical either way, so a citing resource cannot tell which kind of target
 * it linked to.
 *
 * A target declaring neither form throws here — a named error at projection
 * time, rather than SQL that fails against a column that does not exist.
 *
 * @param {import('./resource-tables.js').LinkTarget} target
 * @param {string} group  the target's route group name, for the error message
 */
function labelObject(target, group) {
  if (target.labelColumn) {
    // Plain-column label (a derived table with no payload): the column name is
    // also the emitted field name, mirroring how `label` doubles up below.
    const name = literal(target.labelColumn);
    return `json_build_object('permid', r.permid, ${name}, r.${bareIdent(target.labelColumn)})`;
  }

  if (target.payloadColumn && target.label) {
    const label = literal(target.label);
    return `json_build_object('permid', r.permid, ${label}, r.${bareIdent(target.payloadColumn)}->>${label})`;
  }

  throw new Error(
    `Link target '${group}' declares no label source: expected either ` +
      `\`payloadColumn\` + \`label\` (a JSONB key) or \`labelColumn\` (a plain column)`,
  );
}

/**
 * Build the SELECT-list expressions that resolve a resource's declared links
 * into embedded `{ <label>, permid }` objects, from the descriptor's `links`
 * config (`taxa`'s and `occurrences`'; see taxa-repository.js and
 * occurrence-repository.js). Each link is
 * single-valued: a multi-valued link belongs in a payload source. The target route group supplies the table and the label source (see
 * LINK_TARGETS); the declaration supplies the FK column and whether it holds
 * the target's serial id or its `permid`. The persistence layer stays
 * HTTP-agnostic: `href` is NOT built here — it is hydrated at the route
 * boundary (see link-hydration.js).
 *
 * Soft-removed targets are suppressed in SQL (`NOT COALESCE(r.removed, false)`):
 * a removed target yields `NULL`, so no dangling link can form. The label is read from the target's declared source (JSONB key or
 * plain column); `permid` is the lineage id. Because the backend swing trigger
 * keeps id-keyed FKs pointed at the current head, reading straight off the
 * target row yields the current label + stable permid.
 *
 * The suppression predicate is applied uniformly, including to targets whose
 * `removed` column is never written (`taxa`). There it is a harmless no-op —
 * the column exists, so no 42703, and it is always NULL — and keeping it
 * uniform means the shared machinery has one rule rather than a per-target
 * exemption. Taxa's OWN read applies no such predicate; see taxa-repository.js.
 *
 * @param {Record<string, import('./resource-tables.js').LinkDeclaration>} [links]
 * @param {string} qualifier  SQL qualifier for the citing row (e.g. the `t`
 *   alias in taxa-repository.js)
 * @returns {string[]} aliased SELECT-list expressions (empty when no links)
 */
export function linkProjections(links, qualifier) {
  if (!links) return [];
  const exprs = [];

  for (const [as, link] of Object.entries(links)) {
    const target = targetFor(link.target);
    if (!target) throw new Error(`Unknown link target: ${link.target}`);

    const from = bareIdent(target.table);
    const object = labelObject(target, link.target);
    // An id-keyed link matches the target's internal id; a permid-keyed one
    // matches its permid directly, needing no id→permid translation.
    const matchOn = link.on === 'permid' ? 'permid' : 'id';

    exprs.push(
      `(SELECT ${object} ` +
        `FROM ${from} r WHERE r.${matchOn} = ${qualifier}.${ident(link.via)} ` +
        `AND NOT COALESCE(r.removed, false)) AS ${ident(as)}`,
    );
  }

  return exprs;
}

/**
 * Turn head rows into merged payloads for a resource with a payload source.
 *
 * Child rows (the descriptor's `children`, e.g. `additional_collection_refs`)
 * are read in one query per child table for all the rows' ids, selecting `id`
 * (the codec's order) and the key columns codecKeySites lists for that table.
 * A child table's FK is a swing FK, so head ids are enough to find a head's rows.
 *
 * One codec context then serves the whole read: each codec source is restricted
 * to the keys held at its sites, in the rows' columns and in the child rows, so
 * a single read and a page of a list each cost one lookup query per source. A
 * source with no key sites is read in full.
 *
 * @param {object} pg
 * @param {object} source  annotated payload source
 * @param {{ table: string, fk: string }[]} children
 * @returns {(rows: object[], includes?: Set<string>) => Promise<object[]>}  the records, with
 *   `legacyIDs` only when the include set names it (legacy-ids.js)
 */
function sourceRecords(pg, source, children) {
  const codecSources = collectCodecSources(source);
  const keySites = codecKeySites(source);
  const childQueries = children.map(({ table, fk }) => {
    const keyColumns = new Set();
    for (const sites of keySites.values()) for (const c of sites.children[table] ?? []) keyColumns.add(c);
    const cols = ['id', ...keyColumns].map((c) => `, ${ident(c)}`).join('');
    return {
      table,
      sql: `SELECT ${ident(fk)} AS parent${cols} FROM ${ident(table)} WHERE ${ident(fk)} = ANY($1) ORDER BY id`,
    };
  });

  return async (rows, includes) => {
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);
    const childRows = {};
    for (const { table, sql } of childQueries) {
      const byParent = new Map();
      for (const r of (await pg.query(sql, [ids])).rows) {
        const parent = String(r.parent);
        if (!byParent.has(parent)) byParent.set(parent, []);
        byParent.get(parent).push(r);
      }
      childRows[table] = byParent;
    }

    const selection = {};
    for (const codecSource of codecSources) {
      const sites = keySites.get(codecSource.table);
      if (!sites) continue;
      const values = new Set();
      const add = (v) => { if (v != null) values.add(String(v)); };
      for (const row of rows) for (const column of sites.columns) add(row[column]);
      for (const [table, columns] of Object.entries(sites.children)) {
        for (const list of childRows[table]?.values() ?? []) {
          for (const r of list) for (const column of columns) add(r[column]);
        }
      }
      selection[codecSource.table] = { column: codecSource.key, values: [...values] };
    }
    const ctx = await loadCodecContext(pg, codecSources, selection);

    return rows.map((row) => {
      const own = Object.fromEntries(
        Object.entries(childRows).map(([table, byParent]) => [table, byParent.get(String(row.id)) ?? []]),
      );
      return withLegacyIdsIf(merge(source, { jsonb: row.payload, columns: row, children: own }, ctx), includes);
    });
  };
}

/**
 * @param {object} args
 * @param {{ query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> }} args.pg
 *   a @fastify/postgres client (or a compatible fake in tests)
 * @param {string} args.table        backing table name (from the descriptor)
 * @param {string} args.jsonbColumn  JSONB payload column (from the descriptor)
 * @param {object} args.source      annotated payload source; reads go through merge()
 * @param {{ table: string, fk: string }[]} [args.children]  child tables merge reads
 */
export function makeReadRepository({ pg, table, jsonbColumn, filters = {}, source, children = [] }) {
  if (!source) {
    throw new Error(`Resource table '${table}' has no payload source; the generic repository reads only through one`);
  }
  // An unknown match kind, or a filter naming a child table the descriptor does not
  // list, is a descriptor mistake: fail here, not on a request.
  const childFk = Object.fromEntries(children.map(({ table: child, fk }) => [child, fk]));
  for (const [param, def] of Object.entries(filters)) {
    filterOp(def.op);
    for (const child of def.children ?? []) {
      if (!(child in childFk)) {
        throw new Error(
          `Filter '${param}' on '${table}' names child table '${child}', which the descriptor does not list`,
        );
      }
    }
  }
  const from = ident(table);
  const payload = ident(jsonbColumn);
  // Each storage column is selected in the form its codec's merge expects
  // (aliased when that is an expression), and `id` when there are child rows
  // to find; merge never emits either.
  const extraCols = [
    ...(children.length ? ['id'] : []),
    ...storageSelects(source).filter(({ column }) => column !== 'permid')
      .map(({ column, expression }) => (expression === ident(column) ? expression : `${expression} AS ${ident(column)}`)),
  ];
  const select = `SELECT permid, ${payload} AS payload${extraCols.map((c) => `, ${c}`).join('')} FROM ${from}`;
  const toRecords = sourceRecords(pg, source, children);

  return {
    /**
     * Current head for a `permid`, or null if there is no current, non-removed
     * version (missing lineage, superseded head, or soft-removed head).
     *
     * @param {string} permid
     * @param {{ includes?: Set<string> }} [opts]  the read's include set; only `legacyIDs` is this
     *   repository's own, and the rest are its wrappers'
     */
    async readHead(permid, { includes } = {}) {
      const { rows } = await pg.query(
        `${select} WHERE permid = $1 AND ${HEAD_FILTER} LIMIT 1`,
        [permid],
      );
      if (!rows.length) return null;
      const [record] = await toRecords(rows, includes);
      return record;
    },

    /**
     * One page of current heads, narrowed by optional criteria that compose
     * into a single `WHERE` (the `translate` stage). Contributors:
     *   - `HEAD_FILTER` — always
     *   - `ids`    → `permid = ANY($n)`               (the multi-entity read)
     *   - `fields` → one predicate per sent filter, from its match kind
     *                (field-filter-ops.js), e.g. `payload->>'<jsonPath>' = $n`;
     *                a link filter (`citesReference`) matches columns instead
     *   - `page`   → `permid_no > $n` / `permid_no < $n` (the keyset cursor)
     * Filter *values* are bound as parameters; only declared filters translate
     * (others are ignored). A bare call is the first page of every head.
     *
     * `ORDER BY permid_no` is the contract, not an incidental detail: the keyset
     * names a position in that total order, so it is what keeps pages from
     * skipping or repeating records when rows are inserted between requests.
     * `permid_no` is the number inside the permid (prefixed-permids), one per
     * head, so the order is numeric (`REF-99-…` before `REF-100-…`): Classic
     * number order for migrated rows, then creation order. The cursor carries
     * the permid text; its number is what is bound. A backward page walks DESC
     * and is reversed before returning, so `records` ascends whichever way the
     * client travelled.
     *
     * The query asks for `limit + 1` rows: the extra row is never returned as
     * data, it only answers "is there a further page?" without a second query.
     *
     * @param {{ ids?: string[], fields?: Record<string, unknown>,
     *   page?: { limit?: number, cursor?: { permid: string, direction: 'next'|'prev' } },
     *   includes?: Set<string> }} [criteria]
     * @returns {Promise<{ records: object[], hasMore: boolean }>}
     */
    async readHeads({ ids, fields, page, includes } = {}) {
      const predicates = [HEAD_FILTER];
      const values = [];

      if (ids) {
        values.push(ids);
        predicates.push(`permid = ANY($${values.length})`);
      }

      if (fields) {
        const bind = (value) => {
          values.push(value);
          return `$${values.length}`;
        };
        for (const [param, value] of Object.entries(fields)) {
          const def = filters[param];
          if (!def) continue; // defensive: only declared filters reach SQL
          predicates.push(filterOp(def.op).predicate(
            {
              payload,
              key: def.jsonPath === undefined ? undefined : literal(def.jsonPath),
              bind,
              table: from,
              ident,
              def,
              childFk,
            },
            value,
          ));
        }
      }

      const { limit = DEFAULT_LIMIT, cursor } = page ?? {};
      const backward = cursor?.direction === BACKWARD;

      if (cursor) {
        values.push(permidNumber(cursor.permid));
        predicates.push(`permid_no ${backward ? '<' : '>'} $${values.length}`);
      }

      values.push(limit + 1);
      const { rows } = await pg.query(
        `${select} WHERE ${predicates.join(' AND ')} ` +
          `ORDER BY permid_no ${backward ? 'DESC' : 'ASC'} LIMIT $${values.length}`,
        values,
      );

      const hasMore = rows.length > limit;
      const pageRows = hasMore ? rows.slice(0, limit) : rows;
      if (backward) pageRows.reverse();

      return { records: await toRecords(pageRows, includes), hasMore };
    },

    /**
     * The first page of current heads, as a plain array — a named convenience
     * for callers that want heads without paging (it is still bounded by
     * `DEFAULT_LIMIT`; no read is unbounded).
     */
    async list() {
      const { records } = await this.readHeads();
      return records;
    },
  };
}

/**
 * Build a read repository for a named resource from a Fastify instance, or
 * return undefined when reads should fall back to stubs — i.e. the resource has
 * no backing table (`specimens`) or no PostgreSQL connection is present (no
 * `PG_*` configured; no fake injected in tests).
 *
 * @param {import('fastify').FastifyInstance} fastify
 * @param {string} resource  route group name (e.g. 'references')
 */
export function repositoryForResource(fastify, resource) {
  const descriptor = descriptorFor(resource);
  if (!descriptor || !fastify.hasDecorator('pg')) return undefined;

  // A descriptor with no payload column describes a table this engine cannot
  // read — no JSONB to select, and no version chain for HEAD_FILTER to filter.
  // Fail by name here rather than emitting SQL that dies with a 42703.
  if (!descriptor.jsonbColumn) {
    throw new Error(
      `Resource '${resource}' has no JSONB payload column and cannot use the generic ` +
        `repository; it needs a dedicated read module (see taxa-repository.js)`,
    );
  }

  return makeReadRepository({ pg: fastify.pg, ...descriptor });
}
