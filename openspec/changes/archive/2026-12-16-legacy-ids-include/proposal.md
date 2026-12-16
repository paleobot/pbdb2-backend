## Why

`legacyIDs` is on every record the API returns that has one, and it is nearly always redundant: a
migrated record's permid already holds its Classic number. On localhost that is true of all 95,878
references, 279,599 collections and 2,010,858 occurrences that carry an `oldpbdbID`.

Where it is not redundant, nothing else in the API has the value:
- PBot IDs: 242 references, 8 schemas, 336 characters, 1,325 states;
- the Classic occurrence and reidentification numbers of 35,477 reidentifications, whose permids
  come from a sequence;
- the Classic numbers merged into an authority, beyond the lowest.

On authorities it is also large. "Linnaeus 1753" lists 6,951 numbers and "authority unknown" 10,944
(an 80 KB record). The next include change fills a taxon's `authority` link, which would repeat that
list on every taxon citing it: 3.41 MB of authority data on an average page of 1,000 taxa and 71.7 MB
on the worst, against about 0.11 MB without it.

So the field should be there for those who ask, and not for everyone else.

## What Changes

- **BREAKING** (the API is unreleased): `legacyIDs` is no longer on a record by default, on any
  resource, list or single read.
- A new include, `include=legacyIDs`, adds it. It is declared on `references`, `authorities`,
  `collections`, `schemas` and `occurrences`, and on an occurrence's nested `identifications` reads.
  It is in no default set, single reads included.
- On a schema single read the one name covers the schema and every character and state in its tree.
- A record filled into another by an include never carries `legacyIDs`, as it never carries
  `citedBy`.
- In CSV the `legacyIDs.…` columns appear only with the include. RIS never exported them and still
  doesn't: a RIS list refuses the include, as it refuses every include.
- `taxa` has no `legacyIDs` and declares no such include: a taxon's permid holds its Classic
  `taxon_no`.

**Data integrity:** nothing stored changes: no DDL, payload schema, migration or rebuild. The
documented PATCH pattern already omits a step, without which an edit would lose the stored
`legacyIDs`; the note is corrected here (design D6). Writes are still stubs, so nothing is affected
today.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `resource-routes`: a new requirement, "The `legacyIDs` include"; "Named includes" and "Schemas
  aggregate read representation" follow.
- `data-access`: the generic head-read repository and the schema tree read return `legacyIDs` only
  when asked.
- `occurrence-reads`: the occurrence representation, the nested identification reads and the
  occurrence includes.
- `reference-enrichment`: a filled record carries none of its target's own includes; authorities,
  collections and schemas declare one more name.
- `csv-output`: `legacyIDs` fits CSV, and an expanded reference has no `legacyIDs` columns.
- `api-description`: the enumerated include names, and `ReferenceLink` without `legacyIDs`.

## Impact

- `api/src/lib/`: `resource-tables.js` (the include on five descriptors), `repository.js`,
  `occurrence-repository.js`, `schema-tree.js`, `published-schemas.js` (descriptions), and a small
  new module shared by them.
- `api/src/routes/api/v1/`: `occurrences/index.js` (the nested reads accept `include`),
  `schemas/index.js`, and the stub in `authorities/index.js`.
- Tests, unit and integration; `api/CLAUDE.md`, `api/docs/csv-output.md`, `api/docs/occurrences.md`,
  `payloadSchemas/DESIGN_NOTES.md`, `docs/api-design-backlog.md`.
- Clients of ddm-dev that read `legacyIDs` must add `include=legacyIDs`.
