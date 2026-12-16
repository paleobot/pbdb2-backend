## Context

`legacyIDs` is a stored, read-only property of most payload sources. `merge()` returns it, `out`
describes it as optional, and the CSV and published components derive from `out`.

The include mechanism already has the kind of include this needs: one with no `link`, whose field the
resource's own read supplies. `citedBy` on references is one. For those, today:
- `exportSourceFor()` (`api/src/lib/link-includes.js`) leaves the field's columns out of a CSV unless
  it is asked for, and out of a record expanded into another CSV;
- a fill reads its target with no includes, so a filled record never has the field;
- `published-schemas.js` leaves the field off the target's link component.

`citedBy` is built when asked for. `legacyIDs` is always read, as part of the payload, so here the
read removes it unless asked.

An earlier plan, `drop-legacy-ids-from-authority-reads` (never committed), hid the field on
authorities only, with a new `x-internal` schema annotation. It was replaced by this one on
2026-12-16: the field is redundant on nearly every resource, not just authorities, and where it isn't,
its values are worth serving.

## Goals / Non-Goals

**Goals:**
- One rule for every resource: `legacyIDs` is there when asked for, and not otherwise.
- Nothing stored becomes unreadable.
- Filling an authority into a taxon (the next change) costs little.

**Non-Goals:**
- Finding a record by a legacy ID (a `pbotID=` filter). An include shows an ID; it doesn't look one
  up. Goes to the backlog.
- `legacyIDs` on a filled record (`include=reference.legacyIDs`). The grammar allows it; nobody has
  asked.
- The `authority` include on taxa, which is the next change.
- The write path, beyond its documented pattern (D6).
- `persons` and `specimens`, which have no real read routes. They follow the rule when they get them.

## Decisions

### D1. An include, not a hidden or an always-present field

| | Redundant values | PBot IDs, reid numbers | Authority size |
|---|---|---|---|
| always present (today) | on every record | served | a problem |
| hidden from reads | gone | **lost** | solved |
| **opt-in include** | gone by default | served on request | solved |

The name follows the rule that an include is named after the field it adds. It needs no change to
the payload schemas: `out` already declares `legacyIDs` as optional, so a response is valid with or
without it. The published components' descriptions say when it appears.

*Alternative:* split the object, serving `pbotID` always and the rest on request. That gives one
stored object two rules, and `pbotID` is on 242 of 96,120 references.

### D2. In no default set, single reads included

Other includes are single-read defaults because a record's own page wants them. Few readers of a
record want its legacy IDs, and for an authority the single read is where the list is longest.
Adding a name to a default set later breaks nobody; removing one does. So it starts out.

### D3. The read removes it, in one shared place

A small module, `api/src/lib/legacy-ids.js`, holds:
- the include's definition (`{ description, csv: true }`), used by every descriptor that declares it;
- `withLegacyIdsIf(record, includes)`, which removes the key when the include set lacks the name.

Four reads call it: the generic repository (both reads), the occurrence repository (occurrences, and
identifications), and the schema tree. Each already receives the include set or is called by code
that has it. `merge()` is untouched: the payload audit and the future write path need its full
result.

The payload is still read whole. Removing the key in SQL (`payload - 'legacyIDs'`) would save
transferring an authority's list, but the generic repository would then build SQL from an include
name, to save little: 1,000 authorities read in about 30 ms today with their lists.

*Alternative:* remove it at the route boundary, in `hydrate`. Hydration is not given the include set,
and runs on filled records with the target's `hydrate`, so it would have to be threaded through both.

### D4. One name covers a schema's tree

`GET /schemas/{permid}?include=legacyIDs` adds the field to the schema and to each character and
state. Characters and states have no routes of their own, so this is the only read that can show
their PBot IDs, and 1,661 of the 1,669 PBot IDs involved are on them. The strict reading of the
naming rule would want a path for each level (`characters.legacyIDs`, `characters.states.legacyIDs`),
but the tree is recursive, so no fixed set of paths covers it, and a client wanting one level's IDs
wants them all.

### D5. The nested identification reads accept `include` too

They have taken no `include` so far. 35,477 reidentifications keep their Classic `reid_no` and
`occurrence_no` only in `legacyIDs`, so leaving the field out with no way to ask would lose it, and
keeping it always would make these the one exception. Their routes declare the one include. The
embedded `identification` on an occurrence stays without it, as now.

### D6. The documented edit pattern must carry stored read-only keys

`payloadSchemas/DESIGN_NOTES.md` describes a PATCH as: merge the stored row, apply the patch, remove
`readOnly` properties, validate, split, commit. Followed literally, the new version loses `legacyIDs`
on every resource: it is read-only, stored in the jsonb, and nothing puts it back. The gap predates
this change, but a field that reads don't show is easier to lose unnoticed. The note is corrected:
the new version's jsonb takes its stored `readOnly` keys from the previous version. The backlog's
write-path items say the same.

## Risks / Trade-offs

- [A client doesn't learn that PBot IDs exist] → The include is in the OpenAPI document and in the
  error for an unknown name, and its description says which values the permid doesn't hold.
- [A read that merges a payload and forgets to call the helper serves the field unasked] → A unit test
  reads every declaring route, list and single, with and without the include, and checks both.
- [Someone asks for `legacyIDs` on a record that has none, and reads the missing key as a bug] → The
  key is absent as it is today, and the description says "when the record has any".
- [With the include, "authority unknown" still exceeds a spreadsheet cell in CSV] → Only for those who
  ask. The known limit stays documented, reworded.

## Migration Plan

Code only. No DDL, data change or rebuild on localhost or Aurora. Rollback is reverting the commit.

## Verification (localhost, 2026-12-16)

JSON bytes without and with `include=legacyIDs`. The last column counts the records, or the records
and tree nodes, that carry the field; without the include it is 0 everywhere.

| Read | Without | With | Carrying it |
|---|---|---|---|
| `/authorities/AUT-3-27` ("authority unknown", 10,944 numbers) | 0.6 KB | 84 KB | 1 |
| a PBot reference | 0.9 KB | 1.0 KB | 1 (`pbotID`) |
| a PBot schema with its tree | 67 KB | 93 KB | 423 (every level) |
| an occurrence's identifications, two of them reidentifications | 1.6 KB | 1.7 KB | 3 (`oldpbdbReidID` on 2) |
| `/authorities?limit=1000` | 0.29 MB | 0.45 MB | 1,000 |
| `/references?limit=1000` | 0.43 MB | 0.46 MB | 1,000 |
| `/collections?limit=1000` | 0.94 MB | 0.97 MB | 1,000 |
| `/occurrences?limit=1000` | 1.10 MB | 1.13 MB | 1,000 |

Read times don't measurably change. In CSV the include only adds columns: two on references and
collections, one on authorities and occurrences. No header has a `legacyIDs` column without it.
