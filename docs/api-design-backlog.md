# API design backlog

Decisions the payload-schema conversions deliberately left for the API design, collected in one
place. Each was deferred because the answer depends on how the API behaves, not on the stored
data. Every entry records what is decided, what is open, and where the reasoning lives.

*Started 2026-09-24, after all eight entity payload schemas were converted.*

---

## What already exists

Eight entities have an annotated source in `payloadSchemas/`: person, reference, authority,
collection, specimen, schema, character and state. For each, `deriveVariant` already yields every
schema a route needs:

| Variant | Route use |
|---|---|
| `out` | GET response, built from storage by `merge()` |
| `in-create` | POST body, split into storage by `split()` |
| `patch-guard` | first check on a PATCH body; the stored row is merged with the patch and the whole result validated (see `payloadSchemas/DESIGN_NOTES.md`, "Edit route pattern") |
| `db` | the jsonb at rest; migrations and `src/audit-payloads.js` validate against it |

So create and edit for these eight need route work and the decisions below, not new schemas.
Everything else the API exposes has no source yet (see [Opinions](#opinions) and
[Derived and reference tables](#derived-and-reference-tables)).

---

## Schema, character and state: separate routes or one-call tree

**Reads decided; writes open.** `pbdb2-api` already returns a schema as an aggregate tree: its
`schema-tree.js` read nests the characters and states, keyed by permid. For writes, two shapes
remain:

```
separate routes                         one-call tree
POST /schemas    { title, … }           POST /schemas { title, …, characters: [
POST /characters { parent…, order, … }      { name, …, states: [ … ] } ] }
POST /states     { parent…, order, … }
```

- Separate routes need parent and order in each body, and no `$defs`.
- A one-call tree implies parent and order by nesting and array position. It needs `$defs`/`$ref`
  support in `deriveVariant`, which does not exist, and a `split()` that writes a tree across three
  tables.

PBot's client entered one character or state at a time.

The sketch for the one-call option is kept as a comment at the end of `schema.schema.js`.

*Reasoning:* `openspec/changes/archive/2026-09-23-convert-schema-payload-schema/design.md` (Non-Goals,
D7).

## Parents and sibling order as payload fields

**Deferred; follows from the question above.** `characters.parent_schema_id` /
`parent_character_id`, `states.parent_character_id` / `parent_state_id` and `sort_order` are
columns only. No payload field maps to them.

- With separate routes they become fields: two either/or parent fields per entity, each a permid
  over a versioned table (`schemas`, `characters`, `states`), plus `order`.
- With a one-call tree they may never be fields.

Adding fields later is compatible; removing them would break clients. That asymmetry is why they
were left out.

Also note: 4 character sibling groups share a `sort_order`. The DDL comment points at a database
constraint as the place to enforce sibling order.

*Reasoning:*
`openspec/changes/archive/2026-09-24-convert-character-state-payload-schemas/design.md` (Non-Goals).

## Descriptions and quantitative values

**Open; a new entity.** In PBot, a Description has CharacterInstances, each pointing to a State in a
Schema. A quantitative state's measured value is a property of that link (`value` on the
`characterInstances` relationship), not of the state. `states.quantitative` is exposed and writable
so that such an observation knows it needs a value. The observation entity itself is not modelled.

The `if name = "quantity" then value` rule in the `schema.schema.js` sketch predates the flag and
should not be revived as a state rule.

*Reasoning:* the character/state design (Context, D5).

## A schema as a form: domain tree or JSON Schema

**Open.** A client building a description form from a schema could get the domain tree that
`schema-tree.js` returns today, or a JSON Schema generated from it: characters as `properties`,
states as `enum` values, quantitative states as `type: "number"`.

- For JSON Schema: form libraries render it directly, the same document validates the submitted
  description, and any client can read it without knowing the domain model.
- Against: it loses what JSON Schema has no word for (order, legacy IDs, `definition` as distinct
  from `description`) unless carried in `x-` fields. Nested sub-states don't map cleanly onto
  `enum`. Other consumers (export, diffing versions) still want the tree. It ties the API to one
  JSON Schema version and to form-library assumptions.
- Middle path: serve the tree, and generate JSON Schema in the client, or offer both through content
  negotiation (`Accept: application/schema+json`).

This is not [Serving the schemas to clients](#serving-the-schemas-to-clients), which is about each
entity's payload schema. It depends on the description payload (see the entry above) and on
[Schema constraints](#schema-constraints-issue-21).

*Reasoning:* `schema-query-json-object-vs-json-schema.md` (e51b649, 2026-04-01), folded in here and
removed 2026-09-30. It predates the payload conversions and still describes `pbotID` and `order`.

## Schema constraints (issue #21)

**Explored, not decided.** [paleobot/pbdb2-dev#21](https://github.com/paleobot/pbdb2-dev/issues/21)
asks for constraints on which states a description may assign. Exploration in April 2026 found three
independent kinds:
- Cross-character rules ("if height is short, size is not big"), belonging to the schema. Leaning:
  rules in their own tables (`schema_rules`, `schema_rule_refs`) with real FKs to characters and
  states, so the version triggers keep them current; rule logic as JSON Logic in an envelope (id,
  message, severity `error` or `warn`); a rule whose condition is unknown stays dormant.
- Typed values on a state (number, range, unit), as a `valueSpec` in the state's jsonb.
- A third, ambiguous scenario, set aside.

Open: the rule language (JSON Logic or AJV `if`/`then`), the description payload (shared with
[Descriptions and quantitative values](#descriptions-and-quantitative-values)), what deleting a
character that a rule uses does, and numeric comparisons in rules.

Since then, `states.quantitative` covers "this state needs a value", but not its type, range or unit.
The notes' line references are to `create_new.sql`, now split into `postgresql/01`–`03`.

*Reasoning:* `docs/schema-constraints-exploration.md`.

## Which variant validates a merged PATCH document

**Open.** The edit pattern is settled: guard the body with `patch-guard`, merge the stored row with
the patch, remove read-only fields, validate the whole result, then split and commit. *Which* variant
validates that merged result is left to the API; the `payload-schema-variants` spec says so
explicitly. `in-create` is the obvious candidate. It would also apply create-only rules, such as the
four-digit `year` and the non-empty `name`, to edits of migrated rows that predate those rules. For
example, editing only the `citation` of an authority whose stored year is the sentinel `"0"` would
be rejected.

The options, including a ratchet (always validate against `db`, and against `in-create` only if the
stored row already passed it), are compared in `payloadSchemas/DESIGN_NOTES.md`, "Edit route
pattern".

**Nested read-only fields (2026-10-06):** a link's `title` and `href` are read-only fields inside a
writable link object. `patch-guard` checks root keys only. The merged-document check can't catch a
patch to one either, because read-only fields are removed before it runs. So the write path needs
its own screen, for example a guard that walks nested `readOnly` paths. See
`authority-reads-from-payload-schemas` design D2.

*Reasoning:* `openspec/specs/payload-schema-variants/spec.md` (`patch-guard` requirement).

## Fields the server supplies

**Decided in principle; the route rules are open.** `readOnly` marks only server-*assigned* values
(`permid`, `legacyIDs`, person `totalHours`). Fields that only a privileged caller may set are
writable in the schema, and privilege is left to the route:

- person `role`, `authorizer` and `active` are writable. `role_id` and `authorizer_person_id` are
  NOT NULL but not required on create, so the route must supply them (the caller's authorizer, the
  default role `Person`).
- `authorizer_person_id` and `enterer_person_id` on every other entity are not exposed at all. They
  are provenance, and the route sets them from the authenticated caller.

Open: which roles may set which fields, and whether provenance is ever shown in a response.

**An edit must carry `legacyIDs` forward (2026-12-16).** The edit pattern removes `readOnly`
properties before it validates and commits, and an edit inserts a whole new version. So the new
version's jsonb must take its stored `readOnly` keys from the previous version, or the record loses
its Classic number and PBot ID. Reads leave `legacyIDs` out unless asked, so the loss would be easy
to miss. The write path needs a test for it. See `payloadSchemas/DESIGN_NOTES.md`, "Edit route
pattern".

*Reasoning:* `openspec/changes/archive/2026-09-22-convert-person-payload-schema/design.md`.

**`enteredBy` filter: parked** (`add-reference-shared-filters`, design.md D8). A references filter
on the enterer was asked for and deferred. It has four obstacles:
1. A filter on the enterer exposes provenance, because it lists every reference a person
   entered, so the open question above has to be decided first.
2. There is no `/persons` read, so a client cannot learn a person's permid.
3. Names are ambiguous: 14 persons are named Smith, and Nathan Jud has two records on purpose.
4. On a head row, `enterer_person_id` is whoever made the latest edit, not the original enterer.
   "Entered by" means the first row of the lineage.

If one parameter takes either a permid or a name, telling them apart by the value's shape depends
on the permid format. Two parameters avoid that.

*Trigger:* the provenance decision, plus a `/persons` read.

## The authority's copy of its reference's data

**Open; a modelling question.** On 43,351 authorities `publishedInReference` is true. For those,
`citation`, `descriptors` and `year` were copied from the reference at migration time, and they go
stale if the reference's authors or year are edited. Options include deriving them when read, or
checking that they agree with the reference.

*Reasoning:* `openspec/changes/archive/2026-09-23-convert-authority-payload-schema/design.md`
(Non-Goals).

## Specimen links

**Open.** `specimens.reference_id`, `collection_id` and `name_opinions_permid` have no payload
fields yet. The `referencePermid` codec was written so that specimen can reuse it for its reference.
`name_opinions_permid` is NULL on 144,690 rows by design.

*Reasoning:* `payloadSchemas/specimen.schema.js` header; the specimens migration.

## Collection placeholders

**Open; waits on a combined pass.** `ages.intervals`, `environment` and `paleontology` in
`collection.schema.js` are placeholders awaiting the intervals/environment redesign. The age foreign
keys to `intervals` are also deferred.

Collection requires `references` only on create, while schema and authority require their
reference(s) in the base. That difference was noted and not revisited.

*Reasoning:* `collection.schema.js` header.

## Opinions

**Open; no source yet.** The three opinion tables (`name_opinions`, `assignment_opinions`,
`validity_opinions`) are the reverse of the converted entities: mostly columns, with a single jsonb
fragment (`attribution`, validated by `opinionAttribution.schema.js`). For example, `name_opinions`
has 22 columns.

- **Shape.** The annotated-source framework may already fit: every property an `x-storage` column,
  and `attribution` as `{ column: "attribution" }`, mapped one-to-one. That leaves an empty jsonb
  part. The audit registry would have to allow an entity with no payload column. Unverified.
- **Codecs.** Most columns are foreign keys: `authority_id`, `reference_id` and the persons need
  id→permid codecs, and `rank_id` and `reason_id` need dictionary-name codecs like `roleName`. With
  `referencePermid` and the tree parents, this is where a generic "permid over a table" codec would
  earn its keep (the second-caller rule).
- **Create.** Which columns a client supplies and which are derived depends on the taxa/opinions
  redesign: append-only ledgers, with derivation at the taxa build. Settle that first.

*Reasoning:* `docs/classic-taxa-opinions.md` §9; the taxa/opinions changes.

## Derived and reference tables

**Open; small once needed.** `taxa`, `taxa_linnaean`, `taxa_clades`, `taxon_annotations`,
`homonyms` and the like are built from opinions and are read-only. They need only an `out` shape
for GET. `intervals` and `timescales` are reference data whose editability is undecided. None has
a jsonb payload.

### The winner's name block in the `occurrences` cache

**Open; for Andrew (raised 2026-11-25).** `occurrences.identification` is a verbatim copy of the
winning identification's name block, reachable through `winning_identification_id`. Projecting it
through that join costs one primary-key lookup per row, the same as the winner's reference, which
the cache does not copy. Measured on localhost (warm): a page of 100 and the largest collection
(1,227 occurrences) read in the same time with or without the join, and a whole-table read of
2,010,858 rows goes from 1.0 s to 1.6 s. The copy is 176 MB of the cache's 801 MB, and the upsert
has to keep it in step.

- **For keeping it:** a future name filter (`?genus=…`, name search) could index the cache
  directly. That matters most for the 51,317 occurrences with no `taxon_permid`, where the name is
  the only handle. An index on the identification heads could serve the same filter.
- **Not the same case as `taxon_permid`:** that column is the key for "occurrences of taxon X", the
  main query, and needs an index on the occurrence row, so it stays.

The API's occurrence response is the same either way; dropping the column changes one projection
in the repository. The winner's reference is not cached either (decided 2026-11-25): it is shown
in the response, read through `winning_identification_id`.

### Occurrence reads: open follow-ups

**Open (raised by `add-occurrence-reads`, 2026-11-25).**

- **`name` formatting vs. Classic.** An identification's `name` is composed by
  `api/src/lib/identified-name.js`: `?`, `cf.`, `aff.`, `ex gr.` before a rank's name; `n. gen.`,
  `n. sp.`, `sensu lato` and the like after it; `informal` and the ditto mark `"` dropped. It has
  not been compared with Classic's display. In particular, does Classic mark informal names (with
  angle brackets, say)? Changing that is one rule. The structured ranks carry the full information
  either way.
- **`withinTaxon` strategy.** The subtree is found by walking `containing_concept_permid` down from
  the accepted concept (0.2 s for a 30,000-name subtree, a few ms for a genus), once per request.
  For large subtrees a scan of `classification_path` would be faster (Brachiopoda: 1–4 ms vs.
  0.3 s); for small ones it is much slower (0.8–2 s). Choosing per query by subtree size is
  deferred until someone needs it. Measurements: the change's design.md, D8 and "Verification".
- **A name filter** (`?genus=…` or name search) is what would reach the 51,317 occurrences with no
  `taxon_permid`. See the name-block question above.
- **Linking an occurrence to its identifications (parked 2026-12-11).** An occurrence doesn't link to
  its own `/occurrences/{permid}/identifications` list; only the winner's `identification.href`
  points into it. The reverse-relation pattern ("Including related resources") would add
  `identifications: { count, href }`, always present, with an `include=identifications` later to
  fill it. The count costs one indexed query per page. The include would never need paging: on
  localhost 98.34% of occurrences have one current identification, 1.57% have two, and the most is
  7. The subpath stays either way: it gives each identification a URL, pages the list, and is where
  a reidentification would be written.
  The snag is the name: `identification` (the embedded winner) beside `identifications` (the
  relation) reads like a typo. Options considered:
  - **A.** Rename the winner (`currentIdentification`, or `latestIdentification` /
    `acceptedIdentification`) and keep `identifications` for the relation, matching its URL segment
    as `occurrences` does on collections. Breaking, no alias; CSV columns and the
    `identification.reference` include are renamed with it. Leaning A.
  - **B.** Keep `identification` and name the relation `identificationHistory`. No rename, but the
    field no longer matches the URL, and "history" collides with `/versions`.
  - **C.** Fold the winner in (`identifications: { count, href, current }`). Rejected: it buries the
    occurrence's name a level down.
  Open questions, if an include comes: the embedded winner lifts its ranks while the full record
  nests them, so the winner would appear in two shapes in one response; and whether the winner
  should repeat in the list (probably yes: the list is the whole set and the winner a pointer into
  it, unlike the primary reference in `additionalReferences`).

## Database-level validation

**Deferred.** Payloads are validated in the application (migrations, and later routes) and after the
fact by `src/audit-payloads.js`. A database `CHECK` that runs JSON Schema was deferred:

- Aurora supports `plv8`, not `pg_jsonschema`.
- The audit stands in for it meanwhile.

Revisit if writes will come from anywhere other than the API.

*Reasoning:* the `payload-schema-variants` change (archived 2026-09-18).

## Editable dictionaries and the seed-fidelity test

**Open; decide before dictionaries become editable.** `payload-schema-enums` requires each snapshotted
dictionary table to equal `payloadSchemas/tests/fixtures/legacy-enums.json` exactly, in order, and
`payloadSchemas/tests/dictionary-seeds.test.js` asserts it. That freezes the seeds at their
conversion-time values. Once the API lets curators add, rename or retire dictionary values, the
requirement must loosen, for example to "the seeds include every value present in migrated data".
Open: the new wording, whether the test checks `01-dictionaries.sql` or the live table, and whether
retired values stay in the table for old rows.

*Reasoning:* the `split-payload-schemas` change, which kept the test in `payloadSchemas/` because it
guards the DDL, not migration code.

---

## API responses vs. the `out` variants

**Open; decide before API writes.** The API was built before the payload conversions, and its GET
responses have diverged from the `out` variants. It reads the jsonb directly
(`{ permid, ...row.payload }`) and adds relationships through its own link enrichment
(`pbdb2-api/src/lib/resource-tables.js`):

```
our `out` (referenceList codec)            pbdb2-api GET today
references: [                              primaryReference: { title, permid, href }
  { referenceID: <permid>, order: "1" },   additionalReferences: [ { title, permid, href }, … ]
  { referenceID: <permid>, order: "2" } ]
```

The intent is to move the API to the variant approach: build responses with `merge()`, describe them
with `out`, and validate writes with `in-create` / `patch-guard`. What remains open is how the API's
enrichment relates to `out`:
- adopt the API's shape in the sources, which changes `referenceList`;
- adopt `references[]` in the API;
- keep both, with enrichment as a presentation layer over `out`. That is plausible, since `title`
  and `href` are conveniences that `out` deliberately leaves out.

Whichever is chosen, a create body has to be consistent with what GET returns.

The 2026-10-01 discussion narrowed this to two designs (links declared in the source, or a related
block in the envelope) and found that GET currently drops column-stored fields; see
`api/docs/response-contracts.md`.

**Update 2026-10-06:** design A (links inside the payload) was chosen; see
`api/docs/response-contracts.md` §6. `authority-reads-from-payload-schemas` builds it for authorities:
GET is `merge()` output, described by `out`, with `reference` as `{ permid, title, href }`. The
other resources still read as described above.

**Update 2026-10-08:** `collection-reads-from-payload-schemas` does the same for collections. Their
source adopted the API's shape: `primaryReference` and an unordered `additionalReferences` replace
`references[]`, pending "Collection reference model" below. GET also returns coordinates now.

**Update 2026-10-16:** `schema-reads-from-payload-schemas` does the same for schemas: the schema
source takes the collection's `primaryReference` and `additionalReferences` (`referenceList` is
deleted), every schema GET is `merge()` output, and each character and state in the tree is merged
through its own source, so states now carry `quantitative`. Every version-chained resource now reads
this way; only `taxa` keeps descriptor links. Whether `out` describes the schema's characters tree is
still open (the single read is contract-tested in parts).

**Update 2026-10-21:** `add-openapi-for-reads` publishes the schema single read as one `Schema`
component that nests the recursive `Character` and `State` components, and the tree is validated
against it in one pass. `taxa` has a read-only source (`payloadSchemas/taxon.schema.js`) that
describes its response; its reads still use their own repository.

The API is about 2,000 lines. Its transport layer (envelope, pagination, discovery, filters,
405 handling; about 950 lines, specified and tested) doesn't depend on payload shape. About
580 lines of data layer (`repository.js`, `resource-tables.js` links, `link-hydration.js`, parts of
`schema-tree.js`) would change. That argues for refactoring the API rather than rewriting it. The
`taxa` reads have no payload and are unaffected.

## Including related resources

**Deferred; one naming rule decided.** Classic's `show` and JSON:API's `include` let a client ask
for more in one call. Three different things go by that name:

| Kind | Example | In the payload today |
|---|---|---|
| Forward link, filled in | an authority's whole `reference` | a stub, `{ permid, title, href }` (design A) |
| Reverse relation | a collection's specimens | nothing |
| Optional blocks of the record's own fields | Classic `show=coords`; JSON:API `fields[]` | everything, always |

- Forward links: the stub rules in `api/docs/response-contracts.md` §4 ("Keeping a later include
  additive") keep a later include additive. Nothing else needs deciding now.
- Reverse relations: open. A collection can have thousands of specimens, so pagination, a count, and
  whether an `href` such as `/specimens?collection=…` is enough are questions for the first caller.
  A cheap first step is the `href` alone, which also helps discoverability.
- Field blocks: open, and a separate axis from includes.
- Occurrences now exist (`add-occurrence-reads`, 2026-11-25), so a collection's occurrences are
  readable as `/occurrences?collection=<permid>`. A collection links to them and counts them as
  `occurrences: { count, href }` (update of 2026-12-10 below).

Decided: no general mechanism until there is a second caller. When the first real need arrives,
add it as `?include=<name>` on that one route, not a per-route boolean such as
`includeSpecimens=true`, and reject unknown values with a 400. A later general mechanism then takes
over the name instead of keeping a compatibility alias. Per-route booleans don't combine, are hard
to retire, and each gives the response schema a shape that exists only when it is set.

Also decided: an include's names are domain nouns, not cost tiers such as `short`/`long` or `full`.
Each resource's default representation is chosen for what most callers need, joins or not; cost
decides only whether something becomes an include. (Tightened on 2026-12-11: an include's name is
the name of the field it adds or fills. See the update of that date below.)

**Update 2026-12-09: named includes adopted.** The general mechanism is `?include=<name>[,<name>…]`,
and its first change is `taxa-include-classification`, which replaces the taxa list's
`includeContainingTaxa=true` with `include=classification` (no alias, per the rule above). That
include is now `containingTaxa` (update of 2026-12-11 below), and the bullets use the current name.
Decided:

- **Syntax:** one comma-separated `include` parameter. A repeated `include` is a 400, as is an
  unknown name.
- **Default include sets:** each read has a default include set, and `include` adds to it. Lists
  default to none; a single read's default may name some (`/taxa/{permid}` has `containingTaxa`,
  `/schemas/{permid}` has `characters`). Asking for an include already in the default is satisfied,
  not ignored, so a response's shape depends only on the resource and its final include set:
  `/taxa?ids=X&include=containingTaxa` and `/taxa/X` return the same shape.
- **No preset for everything** (`include=all`) for now.
- **No removing fields** for now; includes only add.
- **CSV wherever it fits the existing column model** (paths through the `out` schema, arrays joined
  with `|` and `;`). An include that doesn't fit is a 400 in CSV. `containingTaxa` is one for now:
  the chain is a recursive object, not an array. If it is ever added, the consistent form is
  the chain as an array of root-ward permids; fixed rank columns would depart from the model.
- **Reverse relations:** collection → occurrences is done as `{ count, href }` (below), and a
  reference's citing records as the `citedBy` include (update of 2026-12-14, the second one,
  below); includes of the related records are still open.

*Reasoning:* discussion of 2026-10-06, recorded in `api/docs/response-contracts.md` §4; discussion
of 2026-12-09.

**Update 2026-12-10: the first forward-link include exists** (`authority-include-reference`).
`include=reference` on authorities fills the stub with the reference's full record (exactly the
`data` of `GET /references/{permid}`, plus `href`); it is the single read's default and opt-in on
the list. It works in CSV, as the reference's columns under `reference.`. `ReferenceLink` now
describes every `Reference` field as optional. The mechanism (`api/src/lib/link-includes.js`)
covers any single-valued link on a source-backed resource. Still open: `primaryReference` on
collections and schemas, references on occurrences, arrays of links (`additionalReferences`), and
nested includes.

**Update 2026-12-10: collections and schemas** (`collection-schema-include-references`). Both
declare `include=primaryReference` (the single read's default) and `include=additionalReferences`
(opt-in everywhere: one collection has 466). That is one include per field, not a combined
`references`. The mechanism now fills arrays of links in place. It reads each target once per page,
for every include into it, with no cap (the worst localhost page of 1,000 collections cites 1,909
references, about 83 ms against 47 ms). Both work in CSV: an included list of links flattens as a
list of objects (`additionalReferences.authors.familyName` = `Smith;Jones|Lee`). Still open:
references on occurrences, nested includes, and reverse relations. The collection → occurrences
`href` is next.

**Update 2026-12-10: the first reverse relation** (`collection-occurrences-link`). Every collection
carries `occurrences: { count, href }`:
- `href` is `…/api/v1/occurrences?collection=<permid>`;
- `count` is how many occurrences that lists. It is read in one index-only query per page, matching
  the filter's head-row rule: 2.5 ms for a typical 1,000-collection page, under 30 ms for the
  worst.

The field is present on all collections, including the 2,893 on localhost with `count: 0`. It is
published read-only on `Collection` and stored nowhere. The collections CSV gains
`occurrences.count`, but no column for the `href`.

The first plan was the `href` alone. Seeing it in operation, the count was judged necessary: a link
that doesn't say whether it leads to 0 or 1,227 items tells a reader too little.

The pattern for later reverse relations:
- **Always an object, always present, with an `href`.**
- **A default `count` only when it is cheap:** about one indexed query per page, as here. Otherwise
  the count comes behind an include, or only on single reads.
- **An include of the related records fills the same object.** It keeps `count` and `href`, so the
  default shape stays valid.

Kept as a default after discussion (2026-12-10): it is the reverse-relation counterpart of a
forward link's always-present stub, it costs a fixed small amount, and it makes the relation
visible.

Still open:
- `include=occurrences`: it needs a cap or paging (one collection has 1,227), probably single reads
  only, and a 400 in CSV.
- Taxon → occurrences (`withinTaxon=`) is the next candidate. Its count is not cheap: it walks a
  subtree for every taxon on a page (Mammalia alone is about 94,000 occurrences). It probably gets
  `{ href }` by default.
- ~~References → occurrences, collections and authorities.~~ Done as the `citedBy` include (the
  second update of 2026-12-14 below), not as always-present stubs.
- ~~A collection filled by a later `include=collection` on occurrences carries no `occurrences`.~~
  Settled by `occurrence-includes` (update of 2026-12-11 below): a filled record is the target's
  list record, reverse relations included.

**Update 2026-12-11: an include is named after its field** (`rename-classification-include`). An
include's name is the name of the field it adds or fills: `reference`, `primaryReference`,
`additionalReferences`, `characters`, and the reverse relation `occurrences`. The one exception,
taxa's `classification` (which added `containingTaxa`), was renamed `containingTaxa`. There is no
alias: `include=classification` is an unknown name. The include's description still calls the chain
the taxon's classification, so the word stays searchable. The field was not renamed instead,
because the chain is recursive and would read `classification.classification…`.

The rule lets a dotted include name be a path of fields, which the occurrences includes will use:
- `identification.reference` walks the embedded `identification` and fills its `reference`;
- a step through a stub link fills that link, so a later `collection.primaryReference` would imply
  `collection`;
- a taxon's chain from an occurrence would be `acceptedTaxon.containingTaxa`.

*Reasoning:* discussion of 2026-12-11;
`openspec/changes/rename-classification-include/design.md`.

**Update 2026-12-11: occurrence includes** (`occurrence-includes`). Occurrences declare four
includes, none in a default set: `collection`, `reference`, `identification.reference` and
`acceptedTaxon.containingTaxa`. Decided:
- **The path rule is enforced, and a name adds exactly the field its last step names.** An object
  step walks into the embedded object. A name ending at a link fills the link. A name continuing
  past a link names one include of the link's target, and only that include's field is added to
  the stub: `acceptedTaxon.containingTaxa` gives `{ permid, name, containingTaxa, href }`, not the
  whole taxon. An include's name must be `link` or `link.targetInclude`, checked at startup.
  (Revised the same day: the first implementation filled the whole taxon as well, and the name
  read as the chain alone. Under the revision names compose: the whole taxon with its chain would
  be `acceptedTaxon,acceptedTaxon.containingTaxa`. Design D3a.)
- **A filled record is the target's list record**, exactly what `GET /<target>?ids=<permid>`
  returns, through the target route's own read and hydration (`api/src/lib/target-reads.js`). So a
  filled collection carries `occurrences: { count, href }` and the `href`s on its own links, and an
  added chain its entries' `href`s. The target's single-read defaults do not apply: filling is one
  level deep, so a filled collection's `primaryReference` stays a stub.
- **One read per target and target include**, so `reference` and `identification.reference` share a
  references read.
- **Only the accepted taxon's chain.** The identified taxon's chain is always the accepted one's:
  the classification is built per concept (0 differences in 425,229 occurrences identified under a
  non-accepted name), so `identification.taxon.containingTaxa` would repeat it. `acceptedTaxon`
  alone (the taxon without its chain) is left out: no caller wants it yet.
- **CSV:** `collection` expands into the collections CSV's columns (with
  `collection.occurrences.count`), the references into the reference's. Chain includes on
  occurrences are a 400 in CSV for now. They may get a CSV form later, as a permid-chain column
  (the root-ward permids, as proposed for `containingTaxa` above) or as rank columns, decided with
  the taxa one.

Worst localhost page of 1,000 with all four: about 120 ms and 7.3 MB, against 27 ms and 1.1 MB without
(measurements in the change's design.md).

**Declared, not derived (discussed 2026-12-11).** A derived include vocabulary, every `x-link` path
up to a depth limit, is feasible: the grammar is already recursive (`collection.primaryReference`
would be one declaration today), and the vocabulary stays small, about 13 occurrence paths at depth
2. It stays declared for now, because derivation would:
- bring back paths left out on purpose (`acceptedTaxon` alone,
  `identification.taxon.containingTaxa`);
- compound fan-out at each level;
- make CSV fit structural rather than decided per include.

Revisit when declared paths pile up. Moving to derivation later is additive: every declared name is
also a derived one.

**Update 2026-12-14: the `reference` filter** (`add-reference-filters`). The occurrences,
collections, authorities and schemas lists accept `reference=<REF permid>`. It matches a record when
the reference appears in **any** reference field the record shows (rule A):
- occurrences: `reference` (where it was recorded) or `identification.reference` (the current
  winner's). A superseded identification's reference does not count: the record does not show it;
- collections and schemas: the primary or any additional reference (Classic's `any_ref_id`);
- authorities: their reference.

Rule F, one filter per field (`primaryReference=`, `identificationReference=`), was rejected for
now. Such narrower filters can still be added without changing what `reference` means. Taxa (through
the authority) and specimens have no `reference` filter.

One reference is cited by 31,701 collections, and its pages take 115–137 ms on localhost (the
change's design.md, "Verification").

**Update 2026-12-14: what cites a reference** (`add-reference-reverse-relations`).
`include=citedBy` adds one field to a reference, `citedBy`, holding `authorities`, `collections`,
`occurrences` and `schemas`, each `{ count, href }`. Each `href` is the `reference` filter's list
and each `count` that list's length. It is a single-read default and opt-in on lists and `ids`
reads. A reference filled into another record never carries it. The CSV gains
`citedBy.<group>.count` columns only with the include. The occurrences cache gained
`winning_identification_reference_id`, so the occurrence count and filter need no join through
`identifications`.

Decided with the user, in this order:
- **Opt-in, unlike a collection's `occurrences`.** A collection's occurrences are its contents. A
  reference is complete without its citers: what cites it is a reverse index over the rest of the
  database, which most callers reading a reference do not want (Classic: `colls n_occs` is basic,
  `refs show=counts` opt-in). Always-present stubs would also have cost four queries and four CSV
  columns on every filled reference (about 300 per authorities page, up to 1,909 per collections
  page).
- **Grouped under one field, so the include follows the naming rule.** `include=counts` names no
  field. `include=<relation>.count` follows the rule but makes a third kind of include, one that
  adds part of a stub. `include=<relation>` adding the stub would collide with its reserved meaning,
  filling the relation with its records, as `include=<link>` fills a forward link. Under the
  grouped field that meaning stays available: `include=citedBy.occurrences`.
- **`citedBy`, not `citations`:** a reference's citations are usually the works citing it.
- **On the single read by default:** a reference's own page is where the counts are wanted.

Still open:
- Filling a relation with its records (`include=citedBy.occurrences`), and `include=reference.citedBy`
  on other resources. Both fit the grammar; neither has a caller.
- Specimens join `citedBy` when their route is real.
- Removing `citedBy` from the single read's defaults after the API is released would remove a field
  from responses, which breaks clients; adding it to a list default would not.
- The pattern above says a relation whose count is not cheap gets `{ href }` alone. Under the
  grouped, opt-in form, an expensive count is better made cheap (precomputed, as the occurrence
  winner's reference now is) than given a different stub shape. Revisit with taxon → occurrences.

**Update 2026-12-16: legacy IDs are an include** (`legacy-ids-include`). No read serves `legacyIDs`
unless asked with `include=legacyIDs`. References, authorities, collections, schemas and occurrences
declare it, and so do the nested identification reads. Decided:
- **Opt-in, not removed.** A migrated record's permid already holds its Classic number, so for most
  records the field repeats it. What the permid doesn't hold is served on request: PBot IDs (242
  references, 8 schemas and their characters and states), a reidentification's Classic numbers
  (35,477), and the numbers merged into an authority ("authority unknown" lists 10,944).
- **In no default set, single reads included.** Few readers of a record want it, and adding it to a
  default later breaks nobody.
- **One name covers a schema's whole character and state tree.** The tree is recursive, so no fixed
  set of paths would cover it.
- It is the first include that reveals a field stored in the record. "No removing fields" above
  still holds: this changes a default, and is not a general field filter.

Still open: an authority's taxa. If wanted, the pattern above gives `taxa: { count, href }`, with a
new `authority=` filter on taxa for the `href` to use.

**Update 2026-12-16: a taxon's authority** (`taxa-include-authority`). Taxa declare `authority`, which
fills the link with the authority's record and its full reference, the same record
`GET /authorities/{permid}` returns. Decided by the user:
- **The reference always comes with the authority**, the one exception to filling one level deep. For
  half of the taxa it is not where the name was published, and only the authority's
  `publishedInReference` says so. A first version had a second name, `authority.reference`, which
  could show the reference without the flag; two names were also harder to understand.
- **It is a single-read default.** A taxon's own page is where a reader wants who named it and where.
  Lists carry the stub unless asked.

The worst localhost page of 1,000 is 0.88 MB with it, against 0.34 MB. Still open: an authority
include on occurrences (no caller; it should fill the reference too), and filters on taxa, which have
none (a name filter is the likeliest first).

If a later pair of includes lets one link be both filled and added to (`acceptedTaxon` and
`acceptedTaxon.containingTaxa`), two parts of `link-includes.js` need work first. The fill applies
names in the order sent, so filling last would drop the added field. And in CSV, an include that only
adds a field would expand into the whole target's columns. No declared include reaches either today.

## Full URLs in links

**Done (`absolute-link-urls`, 2026-10-20).** Every link the API emits is an absolute URL: the
configured `PUBLIC_BASE_URL` followed by the path. That covers each hydrated `href`, the envelope's
`links.self`, `next` and `prev`, and the discovery links. The base is configured, never derived
from `Host` or `X-Forwarded-*`, and the server refuses to start outside development without it.
`groupBase()` (`api/src/lib/link-hydration.js`) still builds paths; the base is prefixed where each
link is written.

*Reasoning:* discussion of 2026-10-06, during `authority-reads-from-payload-schemas` (design D6);
`openspec/changes/absolute-link-urls/design.md`.

## Output formats beyond CSV

**Deferred** (`add-csv-list-output`, 2026-11-09). The lists and `ids` reads of references,
authorities, collections and taxa return CSV when `Accept` asks for `text/csv`
(`api/docs/csv-output.md`). References also return RIS, list and single read, when `Accept` asks
for `application/x-research-info-systems` (`add-ris-reference-output`, 2026-11-19;
`api/docs/ris-output.md`). Left out on purpose:

- **A format selector in the URL.** Formats are chosen by `Accept` only. If one is asked for (for a
  plain `<a href>` download, or `read.csv(url)` with no headers), use `?format=csv`: unknown
  parameters are a 400 today, so the name is free and adding it breaks nothing. A `.csv` suffix
  would need an extra route per list.
- **TSV** (`text/tab-separated-values`). Nearly free, since only the separator and quoting differ.
  Waits for someone to ask.
- **Classification columns** (`phylum`, `class`, `order`, `family`) on taxa, as Classic's
  `show=class` gives. A new feature built from the containing chain, not a flattening rule.
- **CSV for single reads.** `?ids=<permid>` already gives one row.

## Version history (`/versions`)

**Open; needs a public version identifier first.** Reads serve only a lineage's current,
non-removed head, so `tidy-response-shape` (2026-10-21) removed `meta.removed` and
`meta.version` from single reads: neither could hold anything but a constant. They return, with
real values, alongside a `/versions` sub-resource listing a lineage's versions. That cannot be
designed until a version has a public identifier: every version of a lineage shares its `permid`
(`db/02-core.sql`), and the only thing that tells versions apart is `preceded_by_id`, an internal
id the API never exposes. Candidates: a version number counted along the chain, a server-minted
version permid, or the row's creation timestamp. Not applicable to `taxa`, which has no version
chain.

*Reasoning:* `openspec/changes/tidy-response-shape/design.md` D3.

## Serving the schemas to clients

**Proposed.** The API could serve the derived variants as JSON Schema documents, for example
`GET /api/v1/schemas/{entity}/{in-create|out|patch-guard}`, beside its existing discovery routes.
Clients would get the API contract over HTTP instead of depending on backend code:
- The frontend validates forms against exactly what the *deployed* API enforces, not against a
  pinned package version.
- Served schemas can have dictionary enums already resolved (`x-enumFrom` filled in), so dropdowns
  carry the current vocabulary from the database. A compiled-in package cannot do that.
- Clients need no backend access, not even read access (see the next entry).

Open: whether to serve `db` (probably not: it describes storage, not the contract), and caching,
since resolved enums change only when a dictionary does.

**Update 2026-10-21:** `add-openapi-for-reads` partly serves this. `/api/v1/openapi.json` publishes
each resource's `out` variant (storage annotations stripped, links as named `<Target>Link`
components) under `components.schemas`, so a client can read the response contract over HTTP.
Write variants (`in-create`, `patch-guard`) and resolved dictionary enums are not served; the
latter wait on [A dictionaries read resource](#a-dictionaries-read-resource).

## A dictionaries read resource

**Deferred** (`add-openapi-for-reads`, design.md D5). The API description documents a
dictionary-backed field (`x-enumFrom`) as a string whose description names its vocabulary, not as an
`enum`: `out` does not enforce dictionary values (a stored value may have left its dictionary), the
document must not depend on the database (`npm test` builds it without one), and some vocabularies
are large (`admin1`: 3,865 values on localhost). A read resource such as
`/api/v1/dictionaries/{name}`, linked from each such field, would let a client fetch current values.

*Trigger:* the first dictionary-backed GET filter (likely `?rank=` on taxa, whose 400 must then list
live values), or the frontend's first dropdown. Runtime enum resolution for validation lands with it.

## Property descriptions

**Follow-up** (`add-openapi-for-reads`, design.md D9). The description publishes each source's
`description`s as written, and coverage is thin: 62 descriptions across six sources for a few hundred
properties. Writing them is content work in `payloadSchemas/`, not mechanism. A description must not
name a table or column: the description is a contract, not storage.

## Docs page branding

**Placeholder in place** (`pbdb-branding-on-docs-page`, 2026-10-22). `/api/v1/docs` carries PBDB
Classic's branding as a stopgap: the white emblem (at 80px) and favicon copied from paleobiodb.org
into `api/assets/`, data1.2's teal (`#00A0A0`) for the top bar in light and dark mode and in place of
Swagger UI's green, the tab title `PBDB2 API`, and the explore bar hidden. All of it is
`@fastify/swagger-ui` options in `api/src/plugins/openapi.js`.

*Still open:* PBDB2's own visual identity, which replaces these assets and the colour. The logo is
swapped in by a selector on Swagger UI's top-bar markup, so check the page by eye after a Swagger UI
upgrade.

## Repository boundary: backend monorepo vs. frontend

**Decided 2026-09-25: grow `pbdb2-migrations` into `pbdb2-backend` (option B), with migrations as a
leaf.** The DDL, payload sources, migrations and API change together in one repo. For example, the
character/state conversion silently changed a GET response in the separate API repo. Today the API
imports nothing from migrations. Its only hard link is the integration harness loading
`create_new.sql` from a sibling checkout. Everything else is code that was copied and "mirrors" the
original, and copies like that drift.

**How the repo is formed.** Rename `pbdb2-migrations` to `pbdb2-backend` on GitHub and graft the API
in. A new repo with both histories rewritten by `git filter-repo` (option A) was rejected:

| | A. New repo, rewrite both | **B. Rename migrations, graft the API (chosen)** |
|---|---|---|
| Migrations history (234 commits) | every SHA rewritten | SHAs kept; one "move into `migrations/`" commit |
| API history (15 commits, one author) | rewritten into `api/` | rewritten into `api/`, merged with `--allow-unrelated-histories` |
| Issues/PRs (e.g. #16, #30) | left in the old repo | stay; GitHub redirects the old name |
| Collaborators' clones | re-clone | `git pull` still works |
| Commit hashes cited in docs and memory | all dangle | all stay valid |
| Log/blame across the move | seamless | per file with `--follow` |

`pbdb2-api` is then archived on GitHub, read-only, with a README pointing to the new home.

**The leaf rule.** Migrations will fade once PBDB Classic and PBot are shut down (perhaps a couple of
years out). Migrations may depend on everything, and nothing may depend on migrations:

```
pbdb2-backend/
├── package.json        npm workspaces
├── openspec/           one root (see below)
├── db/*.sql                   ◀──────┐
├── payloadSchemas/            ◀──┐   │    durable
├── api/  ───────────────────────┼───┤
└── migrations/  ────────────────┴───┘    leaf: src/, mariadb/, migration_exploration/,
                                          mapping docs (in each migration's `docs/`)
```

When migrations retires, a `retire-migrations` change removes `migrations/`, its workspace entry and
its specs in one commit. What remains is the API with the DDL and payload schemas. The migration code
stays in history for provenance. The `apps/` + `packages/` layout from the earlier proposal was
dropped as structure built ahead of need.

*Rejected alternative:* moving the DDL and the payloadSchemas lib into `pbdb2-api` and having
migrations depend on it through a GitHub URL in `package.json`. That targets the end state, but for
the next two years most DDL and schema changes start in migrations. Every such change would span two
repos and require `npm update` (the lockfile pins a SHA), or `npm link`, which leaves the lockfile
out of step with what was tested. Separate repos would win only if the API might go public while
migrations stays private, or if write access differs. Neither applies.

**One OpenSpec root, not one per app.** 7 of the 24 migrations specs describe durable parts
(`entity-versioning-triggers`, `payload-schema-variants`, `payload-schema-enums`, `taxa-unified`,
`taxa-clades`, `taxa-opinions`, `clade-attachments`). 2 more are mixed (`permid-uuidv7`: the API will
mint permids too; `payload-audit`). The other 15 are migration-only. With two roots, the durable specs
would either go when migrations goes, or live under `api/` where migrations changes can't touch them.
Delta specs apply only within their own root, so a change spanning DDL, schemas, a migration and the
API would have to be split into two coordinated changes. No spec names collide between the repos.

The cost is one shared `config.yaml` context. Rules are keyed by artifact type, not by area, so the
MariaDB-specific rules must be made conditional ("for changes that read legacy data: …"). A rule
also enforces the leaf rule on every proposal ("nothing outside `migrations/` may import from or
spec against it"). Run `openspec init` once at the root with the expanded workflow profile
(`new`/`ff`/`continue`/`verify`), not the API's core profile.

**Order of work:**
1. *Prerequisite change: `split-payload-schemas`.* Small, because `payloadSchemas/lib/` and the
   sources already import nothing from migration code. The work: the mapping docs move from
   `payloadSchemas/` to each migration's `docs/`; the two DB tests stop importing
   `src/lib/pg-pool.js` and use a tests-local pg helper that fails per test without exiting; and a
   guard test in `npm test` enforces that nothing under `payloadSchemas/` imports outside it. The
   seed-fidelity test (`tests/dictionary-seeds.test.js`) stays: it checks the DDL's seeds, not
   migration code. `legacyIDs` stays durable, since it is persisted data.
2. Housekeeping: decide `graph-visuals`; delete merged/stale branches (`patch-derive-taxa`,
   `backup/ddm-dev-pre-merge`, …); finish or park `clade-hierarchy-user-guide`; clear the untracked
   root files.
3. Tell collaborators; confirm no unpushed work on the old paths.
4. *Monorepo change:* one `git mv` commit into `migrations/`, the DDL files → `db/`, then fix
   relative imports. `npm test` and a full `run-migrations` must reproduce the totals.
5. Graft the API (`filter-repo --to-subdirectory-filter api` on a fresh clone, merge unrelated
   histories). Move its specs and archive into the root `openspec/`. Point the integration harness
   at the DDL files in `db/`.
6. Root `package.json` with workspaces and one lockfile; root `npm test` runs both.
7. Tooling: merge the `CLAUDE.md` files and `config.yaml` contexts (the API's `CLAUDE.md` says
   "separate repos"). Fix the Purposes of `opinions-migration` and `taxa-opinions` (still "TBD").
   Generalize `permid-uuidv7` to the backend. Copy the Claude Code memory directory to the new path.
8. Rename on GitHub; archive `pbdb2-api`. Run `gitleaks` over the history.

**Frontend.** Including the client (`pbdb_frontend`) depends on what a colleague's concern means. The
concern is that third-party contributors might be invited to work on the frontend code but explicitly
not the backend:
- **If it means they may not *change* backend code:** a monorepo with `CODEOWNERS` and branch
  protection would work.
- **If it means they may not *see* backend code:** the frontend must stay in its own repo. Git hosts
  grant access per repository, never per directory.

The name `pbdb2-backend` assumes a separate frontend repo that consumes the served schemas (previous
entry). That is the leaning, not yet confirmed. Before any code becomes public, scan the *history*
for credentials, for example with `gitleaks`.

Nothing deploys from these repos yet, so nothing needs re-pointing.

## Human-facing identifiers

**Decided 2026-10-27: B with sequences, carried out by the OpenSpec change `adopt-prefixed-sequence-permids` (spec `prefixed-permids`); see "Decided (2026-10-27)" below.** Some advisory committee members have proposed
replacing UUID permids with integers. The underlying need is probably an identifier people can cite,
say and type ("PBDB col. 12345"). Two ways to meet it are on the table: a short *handle* beside the
UUID permid (A), or a prefixed short code that replaces the UUID as the permid (B). The case
against *integer* permids is written up separately for the committee (claude.ai doc "Why pbdb2
permids are UUIDs"). In short: integers would collide with 25 years of cited Classic integer IDs;
an integer permid could be confused with the integer version `id` with no type error; and integers
need a central sequence to mint. A prefixed random code (`COLL-8K3F2QXA`) answers all three: the
prefix can't be read as a Classic number, it names the entity type, and random codes need no
sequence. So B is not ruled out by that doc.

### A. A handle beside the permid

**Where to store it: a registry table.** It shouldn't go in the payload, because a handle is
system-minted and immutable like the permid, not user-editable data. A column on each versioned
table would repeat on every version row, so a plain `UNIQUE(handle)` fails. It would need a partial
index on heads or a trigger per table. A registry table avoids both:

```
handles
 handle (PK) │ entity_type │ permid UNIQUE
─────────────┼─────────────┼──────────────
 COL-300417  │ collection  │ 0192…a7f3
```

- The primary key makes handles globally unique, across entity types too.
- `UNIQUE(permid)` gives each entity at most one handle.
- It's one row per entity, so it has nothing to do with versioning: written once at creation, never
  updated.
- Lookup is handle → permid → head version.
- Limitation: `handles.permid` can't be a foreign key to a versioned table, where permid isn't unique.
  The audit could check for orphans.

**Format: open.** Options:
1. *Prefixed per-type sequence* (`COL-300417`). Uniqueness comes from the sequence. The prefix, plus
   starting above the legacy maximum, rules out confusion with Classic numbers. Needs the database to
   mint, and reveals creation order.
2. *Option 1 plus a check digit* (`COL-300417-6`, e.g. ORCID's ISO 7064 mod 11-2). Catches mistyped
   citations. The leaning for A.
3. *Random short code* (`COL-8K3F-2QXA`, Crockford base32, 40 bits). Insert, and retry on a key
   collision. Can be minted anywhere and reveals nothing, but is harder to read aloud.
4. *Legacy continuity*: migrated records keep their Classic number, and new ones are numbered above
   the legacy maximum. Old citations keep working. PBot records, merges and splits need policy.

Truncating the UUID is not an option. It's not guaranteed unique, so it would still need the
constraint and retry: option 3, only uglier.

**Minting.** The handle is minted where the permid is, when an entity's first version is inserted:
in each migration script, and on live writes in the API create path or a version trigger
(`preceded_by_id IS NULL`). It's purely additive, so it can be backfilled for every existing entity
in one pass whenever an API or UI needs it.

### B. A prefixed code as the permid

The permid itself becomes `<PREFIX>-<code>`: one prefix per permid space (references, collections,
authorities, schemas, characters, states, specimens, persons, each opinion table, names), and a
Crockford base32 code (no I, L, O or U; case-insensitive, stored uppercase).

**The blocker: nothing enforces a unique permid on a versioned table.** `place_in_lineage()`
(`db/02-core.sql`) makes a new row the successor of the existing head with the same permid. A
freshly minted code that collides with an existing one would silently become a new version of an
unrelated entity, FKs swung and all, with no error. A unique index on lineage roots doesn't catch it,
because the trigger has already set `preceded_by_id`. UUIDv7 makes this practically impossible, so
no guard was ever written; a short code makes it a matter of time.

**The fix: a permid registry,** where permids are minted, not a mapping layer:

```
permids
 permid (PK, text) │ entity_type │ created_at
───────────────────┼─────────────┼───────────
 COLL-8K3F2QXA     │ collection  │ …
```

- Creating an entity inserts here first and retries on a key conflict; one database function
  (`mint_permid(prefix)`) could do it for the migrations and the API alike.
- Every permid column can be a foreign key to it, including `subject_permid`, `concept_permid` and
  `specimens.name_opinions_permid`, which have no integrity check today. (Many version rows referring
  to one registry row is an ordinary FK; it is A's `handles.permid` → versioned table that can't be.)

**Length.** Collisions need the retry whatever the length:

| Length | Bits | Expected collisions minting 517k (name opinions) | Chance per insert at 5M rows |
|---|---|---|---|
| 8 | 40 | ~0.12 | ~5×10⁻⁶ |
| 10 | 50 | ~10⁻⁴ | ~4×10⁻⁹ |

Crockford base32 defines an optional check symbol, which gives B the mistyped-citation check that A
leaned toward.

**Consequences.**
- `ORDER BY permid` becomes arbitrary instead of creation order. Keyset pagination still works (any
  total order does). Store as `text COLLATE "C"`. The API fixtures' strictly increasing `newPermid()`
  and any assertion that relies on it change. If creation order matters to clients, it becomes an
  explicit `created_at` sort, not a property of the ID.
- Minting anywhere without coordination is lost. That matters only if something outside this
  database mints permids (PBot, offline clients, bulk importers). Unanswered.
- Scope: permid columns and CHECKs in `db/` (including the uuid temporaries, `uuid[]` parameters and
  `::uuid` casts in `derive_taxa`), the single swap point `migrations/src/lib/uuidv7.js` plus
  in-run collision handling in the bulk inserts, a `pattern` on each source's `permid`, the API
  fixtures, and 17 specs that mention UUIDs (`permid-uuidv7` replaced). `homonym_group_id` is never
  exposed and could stay a UUID.
- No data conversion: everything rebuilds from MariaDB through the runner. This is cheap only until
  permids are published or cited.

**A variant: Classic numbers as the code for migrated records.** A collection migrated from
Classic `collection_no` 12345 would be `COLL-12345`; records created through the API get random
codes. Not obviously worth it, but worth considering:
- Old citations ("PBDB collection 12345") map straight onto the permid, which is A's option 4 without
  a second identifier.
- Provenance shows in the ID's shape, though `legacyIDs.oldpbdbID` already records it.
- The two spaces can't collide if their shapes differ. Classic maxima in `pbdb_2026_10_18` are all
  under 8 digits (collections 281,030; refs 96,229; taxa 526,272; opinions 1,029,177; specimens
  168,287; persons 1,332), so a fixed 8-character random code is disjoint by length. That rules out
  zero-padding the legacy numbers to 8 or more.
- Migration permids become deterministic: a rebuild reproduces them, where today every rebuild mints
  new UUIDs.
- Each entity needs a mapping policy. Classic opinions are split across three pbdb2 opinion tables
  (separate prefixes keep that apart, unless one Classic opinion yields two rows in one table);
  authorities were restructured; PBot records, sentinel rows and anything the migration creates
  without a Classic row get random codes; merged records need a rule for whose number wins.
- Counter-argument: a permid with meaning in it. Sequential numbers are also enumerable, though the
  data is public anyway.

### Leaning (2026-10-22): B, with sequences, Classic numbers and a check digit

The committee is likely to require prefixed sequence values for each entity type, with migrated
records keeping their Classic number. If it does, the plan is **B**, the prefixed code as the
permid, with sequences instead of random codes.

**Why B and not A.** Under these rules the handle would be unique, immutable, system-minted, one
per entity, and the thing everyone cites. In other words, it would be a permid. Keeping the UUID
beside it means two identifiers of equal standing on every resource, and the API would have to
resolve and return both. A's two remaining advantages, an ID with no meaning and minting without
coordination, don't apply to the identifier people cite. Sequences also remove B's blocker, since a
sequence that starts above the legacy maximum cannot collide. They also bring back creation order.

**Condition: who mints?** If anything outside this database creates entities (a PBot that keeps
writing on its own, offline clients, bulk importers), choose A instead. Those systems can mint a
UUID and get a handle when the record arrives. Under B they would have to call `mint_permid()`.

**Format: `<PREFIX>-<number>-<CC>`**, for example `COL-12345-70`.
- `<number>` is decimal with no padding.
- `<CC>` is two check digits, ISO 7064 MOD 97-10 (as in IBAN), computed over the whole
  uppercased ID with the hyphens removed. Letters become digits as A=10 … Z=35. Including the prefix
  catches a mistyped prefix, which would otherwise be a valid ID for another entity, since `REF-12345`
  and `COL-12345` usually both exist.
- Prefixes are still to be chosen, one per permid space (see B).
- A resolver can also accept the bare Classic number on an entity's endpoint, because the prefix
  is known there and the check digits can be computed.

**Storage and ordering (leaning 2026-10-26).** Store the permid as plain `text` (the cited form
and the FK target). Each table also gets a generated `permid_no` column holding its number, and
lists order by that column:

```sql
permid    text NOT NULL,
permid_no bigint GENERATED ALWAYS AS (split_part(permid, '-', 2)::bigint) STORED
-- versioned tables: one head per permid_no (built as a deferred EXCLUDE; see Decided)
```

Within one table every permid has the same prefix, and the check digits depend only on the
number. So the number alone is a total order. `ORDER BY permid_no` and keyset pagination follow
numeric order: Classic order first, then creation order. The cursor still carries the permid, and
the API decodes it to its number. A client can reproduce the order by sorting on the number in the
ID. The `permids` registry never needs a meaningful order, so plain `C` collation is fine there.
The permid text stays the source of truth, and the number is derived from it. Doing it the other way
round (store the number, generate the text) was rejected because the text is what gets cited and
what the registry's FKs point at.

Rejected for ordering:
- **ICU numeric collation** (`CREATE COLLATION permid_num (provider = icu, locale = 'und-u-kn')`
  on the permid). It gives the same order, but the indexes depend on the ICU version. After an
  Aurora or OS upgrade they need `REINDEX` plus `ALTER COLLATION … REFRESH VERSION`. Every permid
  column (`subject_permid`, `concept_permid`, the registry, …) would also have to carry the same
  collation, or comparisons fail with "could not determine which collation". Only the database
  could sort correctly.
- **Plain `C` collation on the text.** Pagination is stable, but `COL-100` sorts before `COL-99`.
- **Zero-padding** (`COL-00012345-47`). It moves the ID away from the cited Classic number.
- **`created_at`.** On versioned tables it is per version row, so ordering heads by it means
  ordering by last-modified time. An edit moves a row while someone is paginating, so they see it
  twice or skip a row. Bulk migration inserts share one `NOW()` per transaction, so there are huge
  numbers of ties and the tiebreak falls back on the permid anyway. It also loses Classic order and
  is nullable in several tables.

**Registry.** The `permids` table from B stays as the place permids are minted and as the FK target
for every permid column, including `subject_permid`, `concept_permid` and
`specimens.name_opinions_permid`. It is no longer needed to guard against collisions.

The registry drops B's `entity_type` column (leaning 2026-10-26) and keeps only
`permid (PK, text COLLATE "C") │ created_at`. The prefix already says which entity a permid belongs
to, and a second copy of that could disagree with it. What `entity_type` would have done goes
elsewhere:
- **Type-checking references.** Each permid column gets a CHECK on its own prefix, next to the
  format and check-digit check: for example `CHECK (permid_is_valid(subject_permid, 'NOP'))`. An FK to
  `permids(permid)` only proves the permid exists. Proving its type through the registry would take
  a composite FK `(permid, entity_type)` plus a constant column on every referencing table.
- **Known prefixes only.** `mint_permid(prefix)` refuses a prefix it doesn't know. If something
  later needs the prefix-to-entity mapping as data (a resolver endpoint, for example), add a
  `dictionaries.permid_prefixes(prefix PK, entity_type, …)` table. The registry would then get a
  generated `split_part(permid, '-', 1)` column with an FK to it.
- **Reporting by type.** `GROUP BY split_part(permid, '-', 1)`.

The registry's `created_at` is when the **entity** was created, not its latest version. That is the
place to answer "when was this record created" without walking the version chain. It is not used
for ordering (see Storage and ordering).

**Numbering for each table:**

| Table | Number taken from |
|---|---|
| refs, persons, collections, specimens | the Classic number (`reference_no`, `person_no`, `collection_no`, `specimen_no`). PBot rows and others with no Classic row get a sequence number. |
| authorities | Classic `taxon_no`. A merged authority takes the **lowest** absorbed `taxon_no`. All of them stay in `legacyIDs.oldpbdbIDs`, so no alias table is needed. Resolving a citation of an absorbed number would mean looking it up in `oldpbdbIDs` (a payload index), and only if that is wanted. |
| name_opinions | `authorities.taxon_no` for rows migrated from Classic authorities (the authority-opinions root rows). Every other row gets a sequence number: concept and misspelling rows, name backfills from the opinions migration, and lineage rows. One Classic opinion can produce two `name_opinions` rows, so `opinion_no` cannot be used. |
| assignment_opinions, validity_opinions | the sequence for every row. `opinion_no` is not used, so it doesn't need to be carried through. |
| schemas, characters, states | the sequence (PBot only). |
| identifications | Classic `occurrence_no` for a root identification, which is also the occurrence's permid (the derived `occurrences` cache has no prefix of its own). Reidentifications and new identifications get a sequence number: `reid_no` overlaps `occurrence_no`, so it stays in `legacyIDs.oldpbdbReidID`. (Added for `occurrences` by `prefix-occurrence-permids`; moved to `identifications` 2026-11-23.) |
| occurrence_abundances | the sequence for every row (`ABD`): Classic has no abundance number. |

`name_opinions` is the only table that draws on more than one Classic table (`taxon_no` and
`opinion_no`). That's why a single source is fixed for it.

**Sequences.**
- One sequence per prefix.
- **Start each one at a fixed floor well above the Classic maximum**, not at max + 1. If Classic
  keeps taking writes after the dump, its new records would otherwise land on numbers pbdb2 has
  already issued.
- ~~The runner sets every sequence before it mints any row without a Classic number.~~ Superseded:
  each sequence is created with its start in the DDL, so no runner step is needed (see Decided).
- Legacy-numbered permids are deterministic across rebuilds. Sequence-numbered ones are
  deterministic as long as the run order is.

**Timing.** B is a broad rewrite (see Scope under B). It is only possible before permids are
published or cited.

*Reasoning:* the committee doc above; `place_in_lineage()` in `db/02-core.sql`; explored 2026-10-20,
including azlibrary's trigger-minted `<group>-<epoch ms>-<1..1000>` IDs, rejected because `now()` is
fixed per transaction (a collision is a coin flip at ~38 rows in one transaction), nothing retries, and the time part makes
the ID long without making it readable. The 2026-10-22 leaning came from a later explore session that assumed sequences, Classic numbers and a check digit.

### Decided (2026-10-27)

The leaning above was adopted, with these decisions the backlog didn't have. The full record is
`openspec/changes/archive/2026-10-30-adopt-prefixed-sequence-permids/design.md` and the spec
`prefixed-permids`.

- **Prefixes.** Classic data-service prefixes where the record type is the same, upper-cased:
  `REF` refs, `PRS` persons, `COL` collections, `SPM` specimens, `INT` intervals, `TSC` timescales.
  New ones: `AUT` authorities, `TXN` name_opinions, `AOP` assignment_opinions, `VOP`
  validity_opinions, `TAN` taxon_annotations, `SCH` schemas, `CHR` characters, `STA` states.
  Names have no prefix of their own: a taxon is cited by its root name opinion's `TXN` permid,
  whose number is the Classic `taxon_no`. (Revised 2026-10-29: name_opinions was `NOP`, and `TXL`
  and `TXC` were reserved for the derived taxa tables. `TXN` is Classic's taxon prefix, used so
  that taxa read as taxa; see design.md decision 20.) `OCC` occurrences, Classic's occurrence
  prefix, was added by `prefix-occurrence-permids` (2026-11-19); since 2026-11-23 it is on
  `identifications` (an occurrence's permid is its root identification's, as with `TXN`), and `ABD`
  `occurrence_abundances` was added by `port-identifications-to-prefixed-permids`.
- **One floor, 10,000,000, for every sequence**, above the largest Classic number that becomes a
  permid (`occurrence_no` 2,078,017). Legacy numbers at or above it are refused. (Raised from
  1,000,000, which was above `taxon_no` 526,272, by `prefix-occurrence-permids`, so that occurrences
  keep their Classic number.)
- **No runner step.** Each sequence is created with `START WITH 10000000` in the DDL.
- **Check digits only in SQL.** `register_permids(prefix, bigint[])` and `mint_permids(prefix, n)`
  in `db/02-core.sql` format, register and return permids in batches; nothing in JavaScript computes
  them. The API never needs to: cursors seek on `permid_no` and lookups go by the text.
- **One head per number is a deferred `EXCLUDE (permid_no WITH =) WHERE (succeeded_by_id IS NULL)`**,
  not a partial unique index. A unique index is checked row by row, and a new version is inserted
  as a head while `handle_new_version()` closes the old head only in its AFTER trigger, so the index
  would reject every new version. The deferred constraint is checked at commit.
- **ltree labels are the permids as stored** (PostgreSQL 16+ allows `-`), with no `_` swap.
- `homonyms.homonym_group_id` stays an internal UUIDv7.

### Open: one `TXN` permid, two resources (2026-10-29)

A root name opinion and the taxon derived from it share one `TXN` permid, while a spelling or
synonymy opinion (`TXN-10000123-…`) has a `TXN` permid that is never a taxon. That was true of `NOP`
and of the UUIDs before it. It is harmless while every link carries its `href` and nothing picks an
endpoint from a permid's prefix. To decide when it matters:

- **A resolver for a bare permid** (`/permids/{id}`, or a redirect from Classic `txn:`) needs a rule
  for `TXN`. A candidate: the taxon if one exists, else the opinion.
- **The docs for taxa and for an opinions endpoint** should say that name opinions share the `TXN`
  space and only a root opinion's permid is also a taxon, so a 404 on `/taxa/TXN-1000123-…` is
  expected.
- **`TXN-n` is not promised to equal Classic `txn:n`.** Our n is the spelling's `taxon_no`. Classic's
  `txn:` is believed to use `orig_no`, with `var:` for spellings (unverified). The two agree for
  original combinations and differ for respellings and recombinations. Check this before building a
  `txn:` resolver.

If the overlap becomes a real problem, a separate `TXN` space for the derived tables (with
name_opinions back on its own prefix) is the recorded fallback, as a change of its own.

## Collection reference model

**With the committee (2026-10-08): is reference order real data?** Nothing stores order today.
A collection's or schema's primary is `reference_id` on the parent, and its other references are an
unordered set of child rows (`additional_collection_refs`, `additional_schema_refs`). The answer
decides what comes next:
- **Order wanted:** keep only the child table, with a position column, and drop `reference_id`. The
  primary is the first item, and the source goes back to one ordered array.
- **Order not wanted:** nothing changes; the two fields stay.

**Done 2026-12-14: the primary is not repeated** (decided 2026-12-10,
`drop-primary-from-additional-refs`). Classic's `secondary_refs` lists the collection's own primary
for 277,996 of the 278,151 collections that have rows, and PBot linked one schema to the same
Reference twice. The migrations copied both. Now:
- the collections migration skips a secondary ref resolving to the primary (277,995 on localhost),
  and the schema migration skips one resolving to the primary or to one already kept (1);
- `UNIQUE (parent, reference_id)` on both child tables, and deferred constraint triggers
  (`db/02-core.sql`) refuse, at COMMIT, any child row citing its parent's primary, so no writer can
  bring the repeat back.

`additional_collection_refs` went from 441,514 rows to 163,519: 87,601 current collections keep
additional references, and the rest read `additionalReferences: []`. Both outcomes of the order
question are compatible with this.

**Write path, either way:**
- Does a PATCH that rewrites the references keep a removed reference that GET omitted?
- May a write cite the primary again among the additional references? **No** (decided 2026-12-10).
  A create, PUT or PATCH whose *merged* result has `primaryReference.permid` among
  `additionalReferences[].permid` is a **400** in the standard error envelope, naming both fields
  (decided 2026-12-14). The server does not swap them for the client: to swap the primary with an
  additional reference, a client sends both fields in one request. The write runs in one transaction;
  the deferred triggers check only the state at COMMIT, so the version swing moving child rows
  midway does not trip them, and they back up the 400 rather than replace it.

## Reference list filters

**Follow-ups** (`add-reference-shared-filters`). `references` lists filter on `doi`, `title`,
`authors`, `firstAuthor` and `publicationYear`; `enteredBy` is parked (see "Fields the server
supplies").

- **Stored DOIs: a question for the team.** 91 stored DOIs carry a resolver URL
  (`https://doi.org/`, `http://dx.doi.org/`) or a `doi:` prefix, and about 140 are not DOIs at all
  (handle and JSTOR URLs, `ISSN 1175-5334`, `June 2007`). The filter removes the prefixes when it
  compares, so it works either way. Open: should the migration normalize them, and where should
  the values that are not DOIs go?
- **Family-name matching is exact** on the whole name, so `Fuente` does not find `de la Fuente`.
  Prefix or particle-aware matching would be a new match kind.
- **No indexes.** A filtered list scans the current heads (about 40–100 ms on 96k refs). Trigram
  indexes (`pg_trgm`, available on localhost and Aurora) for `title`, and GIN or `unaccent`
  expression indexes for authors, can follow without an API change. `unaccent()` is `STABLE`, so
  an expression index needs an `IMMUTABLE` wrapper.

## Finding a record by a legacy ID

**Open** (from `legacy-ids-include`, 2026-12-16). A read can show a record's legacy IDs, but no
filter finds a record by one. For most Classic numbers none is needed: the permid holds the number.
Two cases have no way in:
- a PBot ID (`pbotID=`), for PBot links and for anyone matching PBot data to PBDB records;
- a Classic `taxon_no` merged into another authority, which is only in that authority's
  `legacyIDs.oldpbdbIDs`. Resolving an old citation of it needs this lookup.

Reidentifications are a smaller third: `reid_no` is only in `legacyIDs.oldpbdbReidID`.

Open: who would use it, and whether it is a filter on each list or one lookup across resources. Each
needs an index on the payload path (an expression index for `pbotID`, GIN for `oldpbdbIDs`); there
is none today.

## Series and volumes on book-type references

**Status (2026-11-13): the migration keeps the volume; the model question is open.** The
2026-11-10 leaning below (series fields on chapters, with the migration splitting `pubtitle`) was
dropped after a spike. `keep-chapter-volume-in-note` (first named `add-chapter-series-fields`)
only writes a chapter's `pubvol`/`pubno` to a container note in `comments` and leaves `bookTitle`
as the whole `pubtitle`. See [Open model
question](#open-model-question-a-chapter-in-a-series-volume) below.

**Spike (2026-11-13).** The split rules were run over all 5,680 chapter-shaped refs with a
`pubtitle`. The results were 286 exact-series matches and 432 splits, plus 58 "Series, Part X…"
and 219 mid-phrase matches left alone. The split was dropped because the series list is the weak
point. It is built from Classic `serial monograph` titles, and many of its 1,483 names aren't
series:
- generic words: Geology, Palaeontology, Paleontology
- publishers and institutions: Backhuys Publishers, Librairie RORET, British Museum (Natural
  History), Carnegie Institution of Washington
- journals: *Journal of Vertebrate Paleontology*, *Journal of Paleontology*
- multi-volume books: *The Mineral Conchology of Great Britain*
- book and series joined in one name: "Lower and Middle Cretaceous Terrestrial Ecosystems, NMMNH
  Bulletin"

About 10–20% of splits were wrong, and an exact match on a non-series would move a real book title
out of `bookTitle`. A hand-curated allow list of the ~110 series that actually match would fix the
list. The cut itself would still be a guess, because Classic never says where the book ends and
the series begins. Splits for the main series (NMMNH, MNA, SEPM, GSA Special Paper, Special Papers
in Palaeontology) were clean, so curators or a later pass can recover them if the model gains
series fields.

**Original leaning (2026-11-10, superseded): add `seriesTitle` and `seriesVolume` to `article in
edited collection` only.**

**The problem has two causes.**

1. *Classic has one container field set; pbdb2 has a set per type.* Every Classic ref has
   `pubtitle`, `pubvol` and `pubno`. pbdb2 has a volume only on `journal article`
   (`journalVolume`, `journalNumber`) and `serial monograph` (`seriesVolume`). `mapVolNo` drops
   `pubvol` and `pubno` on every other type, because no field exists for them. Counts in
   `pbdb_2026_10_18` (volume / number):

   | Classic type | Volume | Number |
   |---|---:|---:|
   | `book/book chapter` | 1,105 | 172 |
   | `book chapter` | 787 | 67 |
   | `book` | 247 | 74 |

2. *On a chapter, the volume usually belongs to a series, and the series name is inside
   `pubtitle`.* Classic writes "Book title. Series name" in one field, and `pubvol` is the
   series volume. For example, "The Continental Jurassic. Museum of Northern Arizona Bulletin"
   is vol. 60, and "Cretaceous Period: Biotic Diversity and Biogeography. New Mexico Museum of
   Natural History and Science Bulletin" is vol. 71. A volume field alone would make no sense
   without the series name, which only `pubtitle` holds. Neither Classic nor pbdb2 has a type for
   "chapter in a book that is a volume of a series".

Classic is also inconsistent: chapters of the same series volume (e.g. "Fossil Record 3. NMMNH
Bulletin" vol. 53) were entered as `book chapter`, `book/book chapter` and `journal article`.

**Measured** on the 2,139 book-type refs with a `pubvol`. Each `pubtitle` was compared with series
titles from Classic `serial monograph` refs, journal titles used by two or more `journal article`
refs, and series keywords. Plain string matching; each interpretation rests on samples of 6–10
rows.

| Evidence in `pubtitle` | Two titles (chapter-shaped) | Whole volume |
|---|---:|---:|
| exactly a series title | 290 | 5 |
| exactly a journal title | 189 | – |
| ends with a series title | 383 | 4 |
| contains a series title | 148 | 13 |
| series keyword only | 218 | 4 |
| no evidence | 729 | 86 |
| no `pubtitle` | – | 70 |
| **Total** | **1,957** | **182** |

About 63% of the chapter-shaped rows show a series. That is a lower bound: the "no evidence"
group includes series the list misses ("Cuadernos del Museo Geominero").

- **Exactly a series title (290).**
  - 66 start at page 1, 199 later, and 25 have no usable pages.
  - 212 share their series and volume with another ref.
  - 129 have the book title inside `reftitle` ("Order Protorthoptera, in Paleozoisk…").
  - **About 49 start at page 1 and share their volume with no other ref.** These are whole
    monographs and should be `serial monograph`: a Classic data-entry error.
  - Most of the rest (about 210–240) are chapters in a series volume.
  - At least one false match: "Librairie encyclopédique DE RORET, Paris" is a publisher that a
    `serial monograph` row also has as its series.
- **Exactly a journal title (189).** These are mostly the same "Book. Series" strings. They match
  because Classic also entered chapters of these volumes as `journal article`.
- **Ends with a series title.** Without the journal check first, there are 441 such rows:
  - 415 have a separator (`. , : ; –`) before the series and split cleanly, and 410 of those have
    a book part of 12 or more characters.
  - The 415 come from **41 series and 128 distinct volumes**. NMMNH Bulletin accounts for 217,
    MNA Bulletin 39, SEPM Special Publication 26 and GSA Special Paper 10.
  - Wrong matches: *Journal of Vertebrate Paleontology* (21) is almost certainly SVP abstracts in a
    journal supplement, not a book series; a couple of generic series titles ("Palaeontology")
    match by accident.
  - 26 match mid-phrase ("Textbook of / Palaeontology", "Alaska / Division of Geological…").
  - The realistic yield is about 380–390 correct splits, with a short exclusion list.
- **No evidence (729).** A mix:
  - field-conference volumes ("New Mexico Geological Society, 49th Field Conference", where
    vol. 49 is the conference number)
  - multi-volume works with no series (*Palaeontological Atlas of South-Central China* vol. 2,
    Richthofen's *China* vol. 5, *Dictionnaire des Sciences Naturelles* vol. 39)
  - series the matching misses

**The model.** A `serial monograph` already *is* a whole volume in a series. The schema allows it
editors for an edited series volume such as an NMMNH Bulletin. So series fields on
`standalone book` (or `edited collection`) would give two ways to say one thing, blurring the
types for curators and filters. Each type keeps one meaning:

|  | Whole volume | Part of a volume |
|---|---|---|
| **In a series** | `serial monograph` (authored or edited) | `article in edited collection` + `seriesTitle`, `seriesVolume` (new) |
| **Not in a series** | `standalone book`, `edited collection` | `article in edited collection` |

A chapter's series fields describe its containing volume, which is itself a `serial monograph`.
RIS fits: `CHAP` with `T2` book, `T3` series and `VL` series volume. Zotero's book section has
series and series number fields.

*Alternative considered:* a new type, "article in serial monograph". It works, but adds a type
curators must choose between, and splits chapter filters across two types.

### Open model question: a chapter in a series volume

pbdb2 can't say "this chapter's book is volume 60 of series X". This is a question about how
curators enter references, not a migration question, so it is decided with API design, possibly
with the committee. Whatever is chosen, curators fill it on real records. The migration doesn't
guess it (see the spike above).

- **How a chapter records its book's series and volume.** Options:
  1. `seriesTitle` and `seriesVolume` on `article in edited collection`: the 2026-11-10 leaning.
     It matches citation formats, which use flat fields on the chapter: CSL `container-title`,
     `collection-title`, `collection-number`; RIS `T2`, `T3`, `VL`.
  2. A new type, "article in serial monograph".
  3. A volume field only (e.g. `bookVolume`). It holds a series volume or the volume of a
     multi-volume work without saying which, so it covers *Palaeontological Atlas of South-Central
     China* vol. 2 too, but it's ambiguous.
  4. Nothing: the container note in `comments` stays the record.
- **Whether `serial monograph` is the right type for an edited volume in a series.** The schema
  already allows it editors (an NMMNH Bulletin), but the name reads as a single-author work, so
  curators may not reach for it.
- **Create rules,** if fields are added: whether `seriesVolume` requires `seriesTitle`, and whether
  either is required on create.

Left for curation, whatever the model:
- the ~49 whole monographs Classic filed as chapters (should be `serial monograph`)
- chapters whose book title is inside `reftitle` ("X, in Y")
- Classic chapters of one series volume entered as `journal article`

## Classic entry dates

**Open (2026-11-24).** No migration keeps when a record was entered in Classic. Every migrated table's
`created_at` is the load time, and Classic's `created` and `modified` are not read anywhere: collections,
specimens, refs, opinions, and (by `create-occurrences-migration` D4) identifications. So pbdb2 can't
answer "when was this entered in PBDB", and analyses of the database's own entry history would have to go
back to the Classic dump.

If they are wanted, decide it once for every table rather than per migration. The likely shape is an
`oldpbdb_created timestamp` column (no time zone, the value verbatim), alongside the other `oldpbdb_*`
columns, and not `created_at`, which should keep one meaning everywhere. Things to settle:
- `modified` as well, or only `created`.
- Classic's own data problems: `modified < created` on 53% of occurrences, `created` before 1998 on about
  11K records, and the zero date `0000-00-00` (99 on occurrences and reidentifications). The value would be
  kept as-is, with the zero date as NULL.
- The time zone of Classic's server, which isn't recorded; storing `timestamp` without a zone avoids
  guessing.
- Whether it is exposed through the API, and as what (`legacyIDs` holds identifiers, not dates).

It can be added later without re-migrating: every table carries its Classic number (`legacyIDs.oldpbdbID` or
an `oldpbdb_*` column), so the dates can be backfilled from the dump while it exists.

*Trigger:* a request for entry dates, or Classic's retirement date, whichever comes first.

## Known data issues that affect the API

- **PBot self-parent state.** One PBot state (`ed088383…`, "other") is its own parent and is skipped
  as an orphan on every run. Fix it in PBot.
- **PBot person pbotID collision.** Two PBot persons match one PostgreSQL row, so
  `legacyIDs.pbotID` alternates between runs. Pre-existing and unfixed.
- **Container data kept as a note, not a field.** Every Classic `pubtitle`, `pubvol` and `pubno`
  that no field of a ref's type holds goes into a container note in `comments`
  (`keep-classic-container-data`). There are three forms:
  - "Published in: …": chapters, two-title books, abstracts and other `other` refs, guidebooks;
  - "Source: …": theses, compendia, unpublished refs;
  - "Published as vol. …": a whole book's own volume.

  In `pbdb_2026_10_18` that is about 5,200 refs. A note isn't a field, so filters don't see it, and
  RIS carries it only as `N1`. In particular, `other` has no container field: abstracts keep their
  journal or meeting only in the note. Whether `other` (or a split-out abstract type) should get one
  is an open model question. See [Series and volumes on book-type
  references](#series-and-volumes-on-book-type-references).
- **Untyped Classic refs.** 1,183 Classic refs have no `publication_type`. All were entered
  1999–2005, mostly in a 2002 bulk import. 658 of them migrate as `journal article`, because most typed
  Classic refs with the same `pubtitle` are journal articles. The other 525 stay `other`, with a
  container note. Some are journal articles in journals Classic has no other refs for, some are
  books or series volumes. The refs migration lists all 1,183, with the type each got and its
  pubtitle's journal share, in `migrations/src/refs-migration/untyped-refs-review.csv` on every run.
  Curators retype them in pbdb2.
- **Edited volumes and chapters stored as standalone books.** Classic records nothing that tells an
  edited volume from an authored book, so no Classic ref migrates as `edited collection`
  (`reclassify-single-title-books`). Two groups contain misclassified refs:
  - the 665 single-title Classic `book/book chapter` refs, now `standalone book`: about 20–50 edited
    volumes whose editors were entered as authors, and about 30 chapters missing their chapter title;
  - single-title Classic `book` refs with editors, the route by which Classic curators enter edited volumes,
    including ones added before Classic retires.

  Curators fix them in pbdb2 by changing `publicationType`. The refs migration writes the suspects,
  with the signals each matches, to `migrations/src/refs-migration/single-title-books-review.csv` on
  every run.
