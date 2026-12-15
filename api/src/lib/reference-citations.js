/**
 * A reference's `citedBy` counts (add-reference-reverse-relations, design D2): for a
 * page of reference permids, how many authorities, collections, occurrences and
 * schemas cite each, one query per relation whatever the page size. Each count is
 * exactly how many records `/<group>?reference=<permid>` lists (the `reference`
 * filter, rule A):
 * - the reference is its permid's head row, removed or not, as the filter reads it,
 *   looked up once per read;
 * - an authority, collection or schema counts when its current, non-removed head
 *   cites it (the generic list's head rule);
 * - a collection or schema cites it as its primary or one of its additional
 *   references, never both (additional-refs-integrity), so the two counts add;
 * - an occurrence cites it as its root's reference, or as its current winner's when
 *   that differs (the partial index `occurrences_winning_identification_reference_idx`),
 *   so the two counts add.
 */

/**
 * `(rid, n)` for the page's reference ids (`$1`), over the citing rows `from`, restricted by
 * `where`. Counting by id, after one lookup of the page's ids, keeps each query on the
 * `reference_id` indexes: with permids, every subquery repeated a sequential scan of `refs`,
 * which the planner prefers for a thousand-value `permid = ANY` (111 ms against 55 ms a
 * page of 1,000; design D2).
 */
const perReference = (column, from, where) =>
  `SELECT ${column} AS rid, count(*) AS n FROM ${from} WHERE ${column} = ANY($1::bigint[]) AND ${where} GROUP BY 1`;

/** Two disjoint counts per reference, added. */
const added = (a, b) => `SELECT rid, sum(n)::int AS n FROM (${a} UNION ALL ${b}) counts GROUP BY rid`;

/** A current, non-removed head row of a version-chained table. */
const head = (alias) => `${alias}.succeeded_by_id IS NULL AND NOT COALESCE(${alias}.removed, false)`;

/** A collection or schema, as its primary reference or one of its additional ones. */
const primaryOrAdditional = (table, childTable, fk) =>
  added(
    perReference('t.reference_id', `${table} t`, head('t')),
    perReference('x.reference_id', `${childTable} x JOIN ${table} t ON t.id = x.${fk}`, head('t')),
  );

/** Per relation, in the order `citedBy` holds them: a query of `(rid, n)` rows. */
const COUNT_SQL = {
  authorities: perReference('a.reference_id', 'authorities a', head('a')),
  collections: primaryOrAdditional('collections', 'additional_collection_refs', 'collection_id'),
  occurrences: added(
    perReference('o.reference_id', 'occurrences o', 'true'),
    perReference(
      'o.winning_identification_reference_id',
      'occurrences o',
      'o.reference_id <> o.winning_identification_reference_id',
    ),
  ),
  schemas: primaryOrAdditional('schemas', 'additional_schema_refs', 'schema_id'),
};

/** The page's reference head rows, removed or not, as the `reference` filter reads them. */
const LOOKUP_SQL = 'SELECT id, permid FROM refs WHERE permid = ANY($1) AND succeeded_by_id IS NULL';

/** The relations, in the order `citedBy` holds them. */
export const CITED_BY_RELATIONS = Object.keys(COUNT_SQL);

/**
 * Each permid's four counts, `{ authorities, collections, occurrences, schemas }`,
 * 0 where nothing cites it: one lookup of the page's reference ids, then one count
 * query per relation, one after another. None for an empty set, and no count when
 * no permid names a reference.
 *
 * @param {{ query: Function }} pg
 * @param {string[]} permids  reference permids
 * @returns {Promise<Map<string, Record<string, number>>>}
 */
export async function countCitations(pg, permids) {
  const counts = new Map(permids.map((permid) => [permid, Object.fromEntries(CITED_BY_RELATIONS.map((g) => [g, 0]))]));
  if (permids.length === 0) return counts;
  const { rows: refs } = await pg.query(LOOKUP_SQL, [permids]);
  if (refs.length === 0) return counts;
  const permidOf = new Map(refs.map(({ id, permid }) => [String(id), permid]));
  const ids = [...permidOf.keys()];
  for (const relation of CITED_BY_RELATIONS) {
    const { rows } = await pg.query(COUNT_SQL[relation], [ids]);
    for (const { rid, n } of rows) counts.get(permidOf.get(String(rid)))[relation] = Number(n);
  }
  return counts;
}
