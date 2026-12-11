## Why

Every include on the API is named after the field it adds or fills (`reference`,
`primaryReference`, `additionalReferences`, `characters`) except one: the taxa include
`classification` adds the field `containingTaxa`. A client should see in the response a field with
the name it asked for. The next include change (occurrences: `collection`, `reference`,
`identification.reference`) will write include names as field paths, and later
`acceptedTaxon.containingTaxa`. That only reads as one rule if every segment is a field name, so the
one exception goes now, before anything outside ddm-dev depends on it (`main` still has the older
`includeContainingTaxa=true`).

## What Changes

- **BREAKING** (ddm-dev only): the taxa include `classification` is renamed `containingTaxa` on the
  list, the `ids` read and the single read. `include=classification` becomes an unknown name, a
  400 like any other. There is no alias, by the backlog rule that a renamed include keeps no
  compatibility name.
- The single taxon read's default include set becomes `{ containingTaxa }`. Behaviour is otherwise
  unchanged: the chain is still always on single reads, opt-in on lists, and a 400 in CSV.
- The naming rule for includes changes from "include names are domain nouns" to "an include's name
  is the name of the field it adds or fills". The parameter description keeps the word
  *classification* so the include stays findable by that term.
- The field `containingTaxa` keeps its name. Renaming the field to `classification` instead was
  rejected, because the chain is recursive and would read `classification.classification…`.
- Docs follow: `api/CLAUDE.md`, `docs/api-design-backlog.md` ("Including related resources"), and
  the comment in `payloadSchemas/taxon.schema.js`.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `resource-routes`: "Named includes" states the new naming rule, and its scenarios use
  `containingTaxa`.
- `taxa-reads`: the taxa routes declare `containingTaxa` in place of `classification`; the purpose
  text follows.
- `api-description`: the taxa operations enumerate `containingTaxa` as the include.
- `csv-output`: the CSV rule names `containingTaxa` as the include that does not flatten.
- `payload-schema-variants`: "The taxon source" names the include `include=containingTaxa`.

## Impact

- `api/src/lib/resource-tables.js`: the taxa descriptor's `includes` key and description.
- `api/src/lib/taxa-repository.js` and `api/src/lib/published-schemas.js`: any place that tests
  for the name `classification`.
- Tests: `api/test/taxa.test.js`, `api/test/openapi.test.js`, `api/test/csv-output.test.js`,
  `api/test/authority-includes.test.js`, `api/test/integration/taxa.test.js`.
- Docs: `api/CLAUDE.md`, `docs/api-design-backlog.md`, `payloadSchemas/taxon.schema.js` (comment
  only).
- No database, migration or data change, so there is no risk to stored data. Clients of ddm-dev
  that send `include=classification` will get a 400 that lists `containingTaxa`.
- Archived changes are left as written.
