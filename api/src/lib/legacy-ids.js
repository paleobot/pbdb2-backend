/**
 * The `legacyIDs` include (resource-routes, "The `legacyIDs` include";
 * openspec/changes/archive/2026-12-16-legacy-ids-include/design.md, D1–D5).
 *
 * `legacyIDs` is a stored, read-only property of most payload sources: the
 * record's identifiers in the systems it was migrated from. It is nearly always
 * redundant, since a migrated record's permid holds its Classic number, and on an
 * authority it can list thousands of numbers. So no read carries it unless the
 * request names it, single reads included.
 *
 * Unlike the other includes, its content is already in hand: `merge()` returns the
 * whole payload. The read therefore REMOVES it when it was not asked for. `merge()`
 * itself must keep returning it, for the payload audit's round trip and for a
 * write, which starts from the merged record.
 */

/**
 * The include, as every descriptor that has the field declares it.
 *
 * @type {import('./resource-tables.js').Include}
 */
export const LEGACY_IDS_INCLUDE = {
  description:
    "the record's identifiers in the systems it was migrated from, when it has any. A migrated " +
    "record's permid already holds its Classic number; this adds what the permid does not hold: a PBot ID, " +
    'the Classic numbers of a reidentification, and every Classic number merged into an authority',
  csv: true,
};

/**
 * `record` as a read with this include set serves it: without `legacyIDs` unless
 * the set names it. Mutates and returns the record, which the read has just built.
 *
 * @template {object} T
 * @param {T} record
 * @param {Set<string>} [includes]  the read's include set
 * @returns {T}
 */
export function withLegacyIdsIf(record, includes) {
  if (!includes?.has('legacyIDs')) delete record.legacyIDs;
  return record;
}
