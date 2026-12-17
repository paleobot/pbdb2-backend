## Context

A taxon's `authority` is a link stub projected in SQL by the taxa repository. Link includes
(`lib/link-includes.js`) wrap a resource's repository and fill stubs from the target route's own
read (`lib/target-reads.js`). A filled record is what the target's *list* returns, so its own links
stay stubs. An include's name is a path: one that ends at a link fills it, and one that continues
past it (`acceptedTaxon.containingTaxa`) adds one of the target's include fields to the stub.

Every one of the 525,805 localhost taxa has an authority, and every authority a live reference. A page
of 1,000 taxa cites 104 to 746 distinct authorities and 20 to 512 references.

An authority's `publishedInReference` says what its reference is:

| `publishedInReference` | Taxa | The reference's year differs from the authority's |
|---|---|---|
| `true`: the name was published there | 262,881 | 4 |
| `false`: the name was only taken from there | 262,924 | 260,111 |

## Goals / Non-Goals

**Goals:**
- A taxon with its authority and its reference, in one request, for one taxon or a page.
- A taxon's reference never shown without the flag that says what it is.
- The single read and the list agree for the same include set, as on every other resource.

**Non-Goals:**
- Filling links inside filled records in general. This is one declared case.
- An authority include on occurrences, and `accepted` on taxa: no caller.
- Filters on taxa, and an authority's taxa (both in the backlog).

## Decisions

### D1. One name, `authority`, which always fills the reference too

`include=authority` gives the authority's record with its full reference, which is the `data` of
`GET /authorities/{permid}` plus the link's `href`.

This departs from the rule that a filled record is its target's list item. The user decided it on
2026-12-16, for two reasons:
- The relationship between an authority and its reference merits special treatment. With the
  reference separable, a client could get it without the flag and take it for the place of
  publication, which is wrong for half of the taxa. A warning in the description doesn't reach someone
  reading the response.
- A pair of names, `authority` and `authority.reference`, is unintuitive, and carrying the flag along
  with the second would have made it more so.

The result isn't a new form of an authority: it is the one its single read returns, and that read adds
nothing but the reference. Filling with single-read records in general stays rejected, because other
single reads add much more (`citedBy` on references).

*Alternatives (the first was implemented, then replaced before release):*
- Two names, `authority` (reference a stub) and `authority.reference` (the stub plus the reference).
- The same, with `authority.reference` also bringing `publishedInReference`. Safe, but it amends the rule
  that a name adds exactly the field its last step names.

*What is given up:* the authority without its full reference. That would save 0.3 MB on the heaviest
page of 1,000, and 21 CSV columns. Splitting them later would remove data from responses, so it would
be a breaking change. The stub already carries the citation for those who want only that.

### D2. It is in the single read's default set

A taxon's own page is where a reader wants who named it, when and where. The cost is about 0.5 KB
and 2 ms. Lists default to none, as on every resource. Confirmed by the user on 2026-12-16.

### D3. Declared as `fillWith` on the include

```js
authority: { link: 'authority', fillWith: 'reference', singleDefault: true, csv: true }
```

`fillWith` names an include of the link's target, checked at startup like `targetInclude`. The target
is read with it, and the link takes the whole record. Nothing else in the fill changes: one read per
target and include, shared by the links that need the same one.

*Alternative:* read the target through its `readHead`, whose defaults already fill the reference.
That is one read per authority instead of one per page.

### D4. CSV: an expansion can nest

`linkExpansions` returns `{ source, expand }` for each link. `expand` holds the target's own expansions
for `fillWith`, with paths relative to the target, and `csv.js` passes it on when it walks into the
target. So `include=authority` gives the columns of the authorities CSV with `include=reference`, under
`authority.`: 34 columns in all, against 8.

### D5. The taxa descriptor names its source; authorities get a target read

Like `occurrences`, `taxa` gains `source: taxonSource`, which the include checks, CSV and published
components need. It still has no `jsonbColumn`, so the generic repository keeps refusing it, and it
keeps its descriptor `links` for SQL projection.

`lib/target-reads.js` gains an `authorities` builder: the generic repository wrapped with its own
`reference` include, and `hydrateSourceLinks`. The authorities route uses it, so a filled authority
is that route's record by construction. The taxa builder wraps its repository with the taxa include.
Occurrences read taxa through the same builder, with only `containingTaxa` asked, so they never
trigger an authority read.

### D6. Published schemas

`AuthorityLink` is filled for the first time, so by the existing rule it gains every `Authority`
field as optional except `legacyIDs`. Its `reference` is a `ReferenceLink`, which already describes
the full record. Its description says the record is the one read with `include=reference`. After this,
every link component has an include that fills or adds to it; the rule for one that hasn't stays in
the spec.

The raw `taxonSource` `out` variant describes the stub, so a single read no longer validates against
it; a list item does. The published `Taxon` covers both. The same split already exists for
authorities.

## Risks / Trade-offs

- [An include that breaks the one-level rule invites others] → It is declared per include, with the
  reason beside it, and the spec names it as the exception.
- [A whole-taxonomy CSV with the include is large] → 190 MB and 21 s on localhost. It streams in
  batches of 1,000 under the existing cap on concurrent exports.
- [`GET /taxa/{permid}` grows for clients that don't want the authority] → About 0.5 KB, against
  chains that already reach 70 levels.

## Migration Plan

Code only. No DDL, data change or rebuild on localhost or Aurora. Rollback is reverting the commit.

## Open Questions

None.

## Verification (localhost, 2026-12-16)

Through the routes, pages of 1,000 taxa, best of 6:

| Read | Without | With `include=authority` |
|---|---|---|
| first page | 0.32 MB, 47 ms, 1 query | 0.80 MB, 56 ms, 4 queries |
| page after `TXN-38009-38` (512 references) | 0.34 MB, 10 ms, 1 query | 0.88 MB, 31 ms, 4 queries |
| all taxa as CSV | 55 MB, 10 s, 8 columns | 190 MB, 22 s, 34 columns |

- A single read (`TXN-1-51`) is 1.1 KB, 1 ms and 5 queries.
- A junior synonym, one under "authority unknown", one whose reference has no title, and a random 150
  taxa: the filled authority equals `GET /authorities/{permid}` with `publishedInReference` present,
  and the single read equals the `ids` read with both names.
- The CSV has 525,805 rows, the table's count, each permid once and every row 34 fields wide.
  `authority.publishedInReference` is filled on every row: 262,881 `true` and 262,924 `false`.
- Other resources: 1,000-item pages of occurrences (with no include and with all five), authorities,
  collections and taxa with the chain are byte-identical to before the change, with the same number of
  queries.
