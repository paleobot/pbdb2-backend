## Context

The taxa list offers one opt-in, `includeContainingTaxa=true`. It is declared in the taxa
descriptor as an expansion (`resource-tables.js`: `expansions: { includeContainingTaxa: { type:
'boolean' } }`). From there it flows through:

- `listQuerySchema` (a boolean property in the querystring schema)
- `collectListFilters` (copied into `filters.expansions`)
- `listReadHandler`, which hands it to `taxaRepository.readHeads`, which attaches the chain
- `sendExport`, which rejects any expansion set to true in a non-JSON format

The single read uses the fixed `SINGLE_QUERY_SCHEMA`, which accepts no parameters, and
`readHead` always attaches the chain.

The backlog ("Including related resources", update 2026-12-09) replaces this with named includes.
The decisions there are inputs to this design, not choices made here:

- one comma-separated `include` parameter, with a repeated one rejected
- an unknown name is a 400
- default include sets per read, with `include` adding to them
- no `include=all`, no field removal
- a 400 in CSV for an include that doesn't fit the column model

The schemas single read already returns more than its list (`characters`), so the rule on default
include sets covers two existing reads. Only taxa declares an include in this change.

## Goals / Non-Goals

**Goals:**

- `include=classification` replaces `includeContainingTaxa` on the taxa list and is accepted on
  the taxa single read.
- The `include` parameter is general plumbing: any route can declare names, and its validation,
  documentation and CSV behaviour come from that declaration.
- The OpenAPI document lists the accepted names as an enum, so the parameters it describes are the
  ones enforced (the rule from `add-openapi-for-reads`, D1).
- "Expansion" disappears from the code and specs in favour of "include".

**Non-Goals:**

- Forward-link includes (filling in a link stub), reverse relations, and includes on any resource
  but taxa.
- Classification in CSV.
- A compatibility alias for `includeContainingTaxa`.

## Decisions

### D1. `include` is an array of names in the querystring schema, split before validation

The querystring schema declares `include` as

```
{ type: 'array', items: { enum: [<declared names>] }, minItems: 1,
  style: 'form', explode: false, description: … }
```

`normalizeQuery` (the `preValidation` hook) splits a sent `include` on commas, trims each entry,
drops empty entries and duplicates, and replaces the string with the array before Ajv runs. Ajv
then enforces the names. `style: form, explode: false` is OpenAPI's description of `a,b` in one
parameter. The query Ajv must accept the two keywords; they are annotations, added as keywords the
way `ANNOTATION_KEYWORDS` are.

*Found during apply:* @fastify/swagger 9.9 does not copy `style` and `explode` from a querystring
property. It leaves them inside the parameter's `schema`, and copies the two only from the
querystring schema as a whole, which would apply them to every parameter. The OpenAPI plugin's
`transformObject` therefore lifts them from each parameter's `schema` onto the parameter
(`liftParameterFields`).

The repeated-parameter rule already lives in `normalizeQuery` and runs first, so
`?include=a&include=b` is a 400 before any splitting.

Errors, in the existing formatter's wording:
- An empty value (`include=`, `include=,`) fails `minItems`: "`include` must have a value".
- An unknown name fails `enum` on `/include/<n>`. The formatter names the unknown value (verbose Ajv
  gives `error.data`) and lists the accepted names: "`include` has an unknown name `foo`; this
  route accepts: `classification`".

*Alternatives:*
- **A string with a pattern built from the names.** Ajv reports a pattern failure without saying
  which name is wrong, and the document shows a regular expression instead of a list.
- **A string checked in `collectListFilters`.** The names would appear only in prose, so the
  document would no longer list what the route enforces.

### D2. The repository owns each read's default include set

`collectListFilters` returns the requested names as `filters.includes`, a `Set`; it is absent when
`include` was not sent. The list handler passes it to `readHeads({ …, includes })`. The single-read
handler parses the same parameter and passes it to `readHead(permid, { includes })`.

A repository returns its default set plus whatever is requested:
- `taxa` `readHeads` attaches the chain only when `includes.has('classification')`.
- `taxa` `readHead` always attaches it: `classification` is in the single read's default set, so
  the request is satisfied either way.

The descriptor also marks a name `singleDefault`, but only so the single read's parameter
description can say the name is already included (found during apply: the document needs to know).
The route never adds defaults itself; `readHead` is what attaches them.

That keeps the default sets where the cost decisions behind them were made (`taxa-repository.js`
already explains why the single read always pays for the chain). A resource whose single read lacks
one of its includes will honour the parameter in `readHead` the same way.

*Alternative:* declaring the default sets in the descriptor (`includes: { classification: {
singleDefault: true } }`) and having the route add them. That is a second place to keep in step with
the repository, and there is only one resource to describe. Revisit when there are two.

### D3. The descriptor declares names; routes build their schemas from it

The taxa descriptor's `expansions: { includeContainingTaxa: { type: 'boolean' } }` becomes
`includes: { classification: { description, singleDefault: true } }`. The `Expansion` typedef is
replaced by `Include`. (Planned as `includes: ['classification']`; a map holds each name's
description and its `singleDefault` mark, which the parameter description needs.)

- `listQuerySchema({ filters, source, includes })` adds `include` when `includes` is non-empty.
- The fixed `SINGLE_QUERY_SCHEMA` becomes `singleQuerySchema({ includes })`. With no includes it is
  the same closed, empty schema, so every other single read still rejects every parameter.
- `registerCrudRoutes` takes `includes` in place of `expansions` and gives it to both routes.

The `include` description lists each name with what it adds (from the declaration), then says
which names the read always includes (a single read's `singleDefault` names; none on a list).

### D4. An include in CSV is a 400, as the old parameter was

Today `sendExport` (`lib/export.js`) answers a CSV list request that sets `includeContainingTaxa=true`
with a 400:

```
GET /api/v1/taxa?includeContainingTaxa=true     Accept: text/csv
→ 400 "`includeContainingTaxa` is not available as text/csv"
```

After this change the same request, with the new parameter, gets the same answer:

```
GET /api/v1/taxa?include=classification         Accept: text/csv
→ 400 "`include=classification` is not available as text/csv"
```

The check stays in `sendExport` and still runs before any query. Since it is written in terms of
`include`, the open question is how general it should be:

1. **Reject any include in CSV.** This is simple, and correct today because the only include,
   `classification`, can't be CSV (`containingTaxa` is a recursive object, not an array).
2. **Have each include say whether it works in CSV**, and reject only the ones that don't. That is
   needed eventually: a forward-link include such as `include=reference` on occurrences would fit
   CSV, adding columns like `reference.authors`.

This change takes option 1. Option 2 waits for the first include that works in CSV, probably in the
forward-link change.

### D5. No alias; the old parameter is unrecognized

`includeContainingTaxa` is removed from the schema, so strict query-param handling answers 400. Its
message already lists the accepted parameters, which now include `include`, so a client sending the
old name is pointed at the new one without a special case.

### D6. The published `containingTaxa` description

`published-schemas.js` says the chain is "Always present on a single read; on a list, only with
`includeContainingTaxa=true`". It becomes "Present when the read's include set has
`classification`: by default on a single read, with `include=classification` on a list". The
`Taxon` component is unchanged: `containingTaxa` was already optional.

## Risks / Trade-offs

- **A client that uses `includeContainingTaxa` breaks.** → The API has no public deployment. The
  400 names `include` among the accepted parameters.
- **Splitting `include` in `normalizeQuery` makes it the one parameter Ajv sees as an array.** →
  It is keyed off the property's declared `type: 'array'`, not the name `include`, and covered by a
  test that the document's parameter and the enforced rule agree.
- **@fastify/swagger's `style`/`explode` pass-through could change in an upgrade.** → The
  `api-description` scenario reads the parameter from the generated document, so a regression
  fails a test.
- **A single read that accepts `include` but changes nothing could confuse a reader.** → The
  parameter description says `classification` is in the single read's default, and the response
  shape matches the list's with the same include.

## Migration Plan

No data, DDL or deployment steps. The change is code, tests, specs and `api/docs/csv-output.md`.
Rollback is a revert.

## Open Questions

None blocking. Decide during apply: whether the unknown-name message lists the accepted names
(proposed above) or only names the bad one.
