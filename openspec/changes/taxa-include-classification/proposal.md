## Why

The taxa list's `includeContainingTaxa=true` is the per-route boolean the API design backlog rules
out ("Including related resources"): booleans don't combine, are hard to retire, and each one gives
the response schema a shape of its own. The backlog has now adopted named includes
(`?include=<name>`) as the general mechanism, and this flag is its first real caller, so converting
it settles the parameter's rules on a route that already needs them.

## What Changes

- **BREAKING**: the taxa list's `includeContainingTaxa` parameter is removed and replaced by
  `include=classification`. No alias is kept (backlog rule: a later general mechanism takes over the
  name).
- A general `include` query parameter for read routes: one parameter, a comma-separated list of
  names. Each route declares the names it accepts. An unknown name is a 400 naming it, and a repeated
  `include` parameter is a 400 like any repeated parameter. An empty value is also a 400.
- Each read has a **default include set**, and `include` adds to it. Lists default to none. The
  single taxa read's default is `{ classification }`, so it keeps its chain. It now accepts
  `include=classification`, which is satisfied and changes nothing. A response's shape depends only
  on the resource and its final include set, so `/taxa?ids=X&include=classification` and `/taxa/X`
  return the same shape.
- The "expansion" vocabulary in the API's code and specs becomes "include" (the descriptor's
  `expansions` declaration becomes `includes`).
- The OpenAPI document describes `include` on the taxa list and single read as a comma-separated
  string whose names are listed, in place of the boolean.
- CSV: an include that doesn't fit the existing column model is a 400 in CSV. `classification` is
  one (`containingTaxa` is a recursive object, not an array), so `include=classification` with
  `Accept: text/csv` is a 400 naming `include`, as `includeContainingTaxa=true` is today.

Not in this change:
- Includes on any other resource, including `include=characters` on schemas. The schemas single
  read's default set is `{ characters }` under the new rule, but schemas declares no includes until
  a caller wants the tree on a list.
- Forward-link includes (filling in a link stub) and reverse relations.
- `include=all`, and removing fields.

## Capabilities

### New Capabilities

None. The general `include` rules join `resource-routes`, next to strict query-param handling, and
can move to a spec of their own when a second resource declares an include.

### Modified Capabilities

- `resource-routes`: a new requirement for the `include` parameter (syntax, declared names, unknown
  or empty → 400, default include sets). "Strict query-param handling" recognizes a declared
  `include` instead of declared expansion parameters.
- `taxa-reads`: "The chain is always present on single reads and opt-in on lists" is restated in
  terms of `include=classification` and default include sets. The single read accepts `include`.
- `api-description`: the "An expansion is discoverable" scenario describes `include` and its names,
  not a boolean.
- `csv-output`: "Expansions are not available in CSV" becomes a rule about includes that don't fit
  the column model, with `classification` as the case.

## Impact

- **API clients:** anyone sending `includeContainingTaxa` gets a 400 (unknown parameter) and must
  send `include=classification`. The API has no public deployment yet, so this is a contract change
  in the repo only.
- **Code (`api/`):** `lib/resource-tables.js` (taxa's declaration), `lib/query-schemas.js` (the
  querystring schema and the parsed value), `lib/crud-routes.js` (passing includes to the list
  handler and the single read), `lib/taxa-repository.js` (the includes the repository reads),
  `lib/published-schemas.js` (the documented parameter), and the CSV rejection.
- **Tests:** `test/taxa.test.js`, `test/openapi.test.js`, `test/csv-output.test.js`,
  `test/integration/taxa.test.js`.
- **Docs:** `api/docs/csv-output.md`. `docs/api-design-backlog.md` already records the decisions.
- **Data:** none. No DDL, migration or stored data changes; reads return the same records.
