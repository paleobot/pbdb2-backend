## 1. Declaration (design D1, D5)

- [x] 1.1 `lib/resource-tables.js`: the authorities descriptor declares
  `includes: { reference: { description, link: 'reference', singleDefault: true, csv: true } }`.
- [x] 1.2 Extend the `Include` typedef:
  - `link`: the source property a link include fills; its `x-link` names the target;
  - `csv`: whether the include fits the CSV column model;
  - `singleDefault`: say it is applied by the link-include wrapper for a link include, and is
    documentation for an include its repository builds itself (`classification`).

## 2. Filling a link (design D1–D3, D6)

- [x] 2.1 New `lib/link-includes.js`: `withLinkIncludes(repository, { source, includes, targets })`
  returns `{ readHead, readHeads }`:
  - `readHeads(criteria)` fills each link include in `criteria.includes`;
  - `readHead(permid, { includes })` fills each link include in `includes` ∪ the `singleDefault`
    names;
  - with no link includes declared, or no `repository`, it returns `repository` unchanged.
- [x] 2.2 The fill:
  - collect the distinct non-null permids at the link across the records;
  - read them once with `target.readHeads({ ids, page: { limit: ids.length } })`;
  - replace each record's link with the target record for its permid, and leave the stub where none
    was returned.
- [x] 2.3 `routes/api/v1/authorities/index.js`: wrap the authorities repository with
  `targets: { references: repositoryForResource(fastify, 'references') }`, and pass
  `includes: descriptor.includes`. With no database, the repository is undefined and the stub link
  stays as is.
- [x] 2.4 `lib/export.js`: pass `includes: filters.includes` to every `readHeads` call (ids,
  bounded, each unbounded batch, and the HEAD batch).

## 3. CSV (design D5)

- [x] 3.1 `lib/export.js`: reject only includes whose declaration lacks `csv`. Keep the message
  ("`include=<name>` is not available as <type>"). `sendExport` needs the declarations: pass them
  from `listReadHandler`.
- [x] 3.2 `lib/csv.js`: `csvColumns(source, { expand })` and `csvSerializer(source, { expand })`.
  At a link in `expand` (field → target source), emit the target's `out` columns under the field's
  path instead of `permid` and the label. Apply the existing array rules, starting at the outermost
  separator, and skip `href`.
- [x] 3.3 `lib/crud-routes.js` (`buildSerializers` / `listReadHandler`): build the CSV serializer per
  include set, cached by the sorted CSV-capable include names. The expanded sources come from each
  link include's target, via a target → source map shared with `published-schemas.js`.

## 4. Published schema (design D4)

- [x] 4.1 `lib/published-schemas.js`: collect the targets that some descriptor's link include fills.
  For those, the `<Target>Link` component also carries every property of the target's published
  component, optional, with `required` unchanged. Its description adds that the extra fields appear
  only when the link is included.
- [x] 4.2 The authorities list and single read document `include` (it comes from the declaration
  through `listQuerySchema` / `singleQuerySchema`). Confirm the single read's description names
  `reference` as a default.

## 5. Unit tests

- [x] 5.1 `test/link-includes.test.js`, with fake repositories:
  - only the requested link is filled, and the stub is replaced by the target record;
  - a null link stays null;
  - a permid the target doesn't return keeps its stub;
  - the target is read once per call, with `limit` equal to the number of distinct permids (150
    permids → one read, limit 150);
  - `readHead` applies `singleDefault`;
  - no includes → the base repository's records unchanged.
- [x] 5.2 Authorities route (`test/link-enrichment.test.js` or a new authorities test, with a fake
  `pg`):
  - the list carries the stub by default and the full reference with `include=reference`, also with
    `ids`;
  - the single read carries it with and without the include, with the same `data`;
  - `/authorities/X` equals `/authorities?ids=X&include=reference`;
  - an unknown include name is a 400;
  - every response validates against the published `Authority` (`test/published.js`).
- [x] 5.3 No database: `include=reference` is accepted and the stub link is unfilled
  (`reference-enrichment` stub scenario).
- [x] 5.4 `test/csv.test.js` / `test/csv-output.test.js`:
  - `csvColumns(authoritySource, { expand: { reference: referenceSource } })` replaces
    `reference.permid`/`reference.title` with the reference's columns, in its order, starting with
    `reference.permid`, `reference.title`;
  - no `reference.href`;
  - `reference.authors.familyName` joins with `|`;
  - the authorities CSV header differs with and without `include=reference`, and is the same for an
    empty page;
  - `include=classification` on taxa CSV is still a 400.
- [x] 5.5 `test/openapi.test.js`:
  - `ReferenceLink` carries `publicationType`, `authors`, `publicationYear`, `doi` and `legacyIDs`,
    and its `required` is `['permid']`;
  - `AuthorityLink` is still `permid`, `citation`, `href`;
  - the authorities list and single read document `include` with enum `[reference]`, and only the
    single read names it as a default.
- [x] 5.6 Update existing tests that assert the single authority read's `reference` is the
  three-field stub (`link-enrichment.test.js`, `source-reads.test.js`, `public-base-url.test.js`,
  `routing.test.js`) where they no longer hold.
- [x] 5.7 `npm test` passes.

## 6. Integration tests

- [x] 6.1 `test/integration/reads.test.js`:
  - a filled `reference` (without `href`) deep-equals `GET /references/{permid}`'s `data`;
  - the list stub and filled forms, the single read's default, single == `ids` + include;
  - a removed reference stays `null` with the include;
  - responses validate against the published components.
- [x] 6.2 A fixture page citing more than 100 distinct references (mint them with
  `mintPermid(pool, 'REF')`): `GET /authorities?limit=150&include=reference` fills every item.
- [x] 6.3 `test/integration/csv-output.test.js`: an authorities CSV with `include=reference` has the
  reference columns and the expected values for one fixture authority.
- [x] 6.4 `npm run test:integration` passes.

## 7. Verify on localhost and wrap up

- [x] 7.1 Run the server against localhost `pbdb`:
  - `/api/v1/authorities?limit=1000&include=reference` fills all 1,000 (about 300 distinct
    references);
  - a single read equals the `ids` read with the include;
  - a CSV export with `include=reference&limit=5` looks right.
- [x] 7.2 Time, warm, and record in design.md (Open Questions):
  - the single authority read with the default fill, against the list `ids` read without the
    include;
  - a list page of 1,000 with and without `include=reference`.
- [x] 7.3 Docs:
  - `api/docs/csv-output.md`: `include=reference` on authorities, and its columns;
  - `api/CLAUDE.md`: the link-include wrapper, `link`/`csv`/`singleDefault` on `Include`, and the
    extended link components;
  - `docs/api-design-backlog.md` ("Including related resources"): the first forward-link include
    exists; collections/schemas/occurrences and arrays of links remain.
- [x] 7.4 `openspec validate authority-include-reference --strict` passes. Rollback is a revert: no
  data, DDL or deployment changes.
