## 1. The include

- [x] 1.1 Add `api/src/lib/legacy-ids.js` (D3): the shared include definition, `{ description,
      csv: true }`, with no `singleDefault`, and `withLegacyIdsIf(record, includes)`. The description
      says a migrated record's permid holds its Classic number, and what it doesn't hold (PBot IDs, a
      reidentification's numbers, the numbers merged into an authority).
- [x] 1.2 `api/src/lib/resource-tables.js`: declare `legacyIDs` last in the includes of `references`,
      `authorities`, `collections`, `schemas` and `occurrences`. Update the `Include` typedef: an
      include with no `link` may also be a stored field the read leaves out unless asked.
- [x] 1.3 `api/src/lib/repository.js`: `readHead(permid, { includes })` and
      `readHeads({ …, includes })` pass their records through the helper. Check that every wrapper
      (`withLinkIncludes`, `withOccurrenceCounts`, `withCitedBy`) passes the include set on.
- [x] 1.4 `api/src/lib/occurrence-repository.js`: the same for `readHead`, `readHeads`,
      `readIdentifications` and `readIdentification`.
- [x] 1.5 `api/src/routes/api/v1/occurrences/index.js`: both nested identification routes declare the
      include and hand it to the repository (D5).
- [x] 1.6 `api/src/lib/schema-tree.js` and `api/src/routes/api/v1/schemas/index.js`:
      `readSchemaCharacters` takes the include set, and each node goes through the helper (D4).
- [x] 1.7 `api/src/routes/api/v1/authorities/index.js`: the stub carries `legacyIDs` only when its
      include set has it.
- [x] 1.8 `api/src/lib/published-schemas.js`: each component's `legacyIDs` description says it is
      present only with `include=legacyIDs` (on `Character` and `State`, on the schema read). Confirm
      that `ReferenceLink` and `CollectionLink` lose it through the existing rule for a target's own
      includes.

## 2. Tests

- [x] 2.1 New `api/test/legacy-ids.test.js`: every declaring route, list, `ids` and single read, with
      and without the include, over rows that have legacy IDs and rows that have none; the schema tree
      at every level; the nested identifications; a filled reference and collection without it;
      `taxa` answers 400.
- [x] 2.2 `source-reads.test.js`, `occurrences.test.js`: existing deep-equal expectations lose
      `legacyIDs`. The schema-order test reads with the include, so it still checks that the field
      comes last.
- [x] 2.3 `authority-includes.test.js`, `reference-includes.test.js`: filled references have no
      `legacyIDs`, in JSON or CSV.
- [x] 2.4 `openapi.test.js`: the include enums, the descriptions, and the link components without
      `legacyIDs`. `query-validation.test.js` and others: any error message that lists include names.
- [x] 2.5 CSV through the routes: no `legacyIDs.…` column by default; with the include, in schema
      order, on references, authorities, collections and occurrences; combined with a link include.
- [x] 2.6 `legacy-ids.test.js`: a RIS list refuses the include (400, like any include in RIS), and a RIS
      single read is unchanged by it.
- [x] 2.7 Integration (`reads.test.js`, `csv-output.test.js`, `occurrences.test.js`): update the
      expectations, and read a reference with a `pbotID` and a reidentification with `oldpbdbReidID`
      through the include.

## 3. Docs

- [x] 3.1 `api/CLAUDE.md`: `legacyIDs` under "Named includes", as a stored field the read removes
      unless asked; the field-order note.
- [x] 3.2 `api/docs/csv-output.md`: the columns appear only with the include; the
      `reference.legacyIDs.…` example goes; the "Known limits" bullet applies only with the include.
- [x] 3.3 `api/docs/occurrences.md`: the include, on occurrences and identifications.
- [x] 3.4 `payloadSchemas/DESIGN_NOTES.md`: correct the edit route pattern (D6): the new version's
      jsonb takes its stored `readOnly` keys from the previous version.
- [x] 3.5 `docs/api-design-backlog.md`:
      - "Including related resources": a dated update with D1, D2 and D4;
      - a new item, finding a record by a legacy ID (`pbotID=`, a Classic number merged into an
        authority): who would use it, and which columns would need an index;
      - an authority's taxa, if wanted, as `taxa: { count, href }` with an `authority=` filter on taxa;
      - "Fields the server supplies": the write-path rule of 3.4.

## 4. Verification

- [x] 4.1 `npm test` and `npm run test:integration` pass.
- [x] 4.2 On localhost, read real records with and without the include: `AUT-3-27` ("authority
      unknown"), a PBot reference, a PBot schema with its tree, a reidentification, and a page of
      1,000 authorities. Record the sizes; today they are 80 KB for `AUT-3-27` and 0.45 MB for the
      page.
- [x] 4.3 On localhost, export one page each of references, authorities, collections and occurrences as
      CSV, with and without the include, and compare the headers.
- [x] 4.4 `grep` `api/` for `legacyIDs`: nothing still describes it as always present.
- [x] 4.5 `openspec validate legacy-ids-include --strict` passes.
- [x] 4.6 Rollback check: the diff touches nothing under `db/` or `migrations/`, and only
      `DESIGN_NOTES.md` under `payloadSchemas/`, so reverting the commit restores the old reads.
