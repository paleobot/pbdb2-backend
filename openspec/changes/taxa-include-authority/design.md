## Context

A taxon's `authority` is a link stub projected in SQL by the taxa repository. Link includes
(`lib/link-includes.js`) wrap a resource's repository and fill stubs from the target route's own
read (`lib/target-reads.js`). An include's name is a path: one that ends at a link fills it, and one
that continues past it (`acceptedTaxon.containingTaxa`) adds one of the target's include fields to
the stub (`occurrence-includes`, D3a).

Measured on localhost with the existing wrapper and the two includes declared in a probe script
(pages of 1,000 taxa, best of 5):

| Includes | First page | Page citing the most references (512) | Queries |
|---|---|---|---|
| none | 0.32 MB | 0.33 MB, 8 ms | 1 |
| `authority` | 0.55 MB | 0.58 MB, 27 ms | 3 |
| `authority.reference` | 0.73 MB | 0.82 MB, 34 ms | 4 |
| both | 0.80 MB | 0.88 MB, 35 ms | 6 |

A single read grows from 474 to 957 bytes for `TXN-1-51`, and from 1 to 3 ms. A page of 1,000 taxa
cites 104 to 746 distinct authorities and 20 to 512 references. Every one of the 525,805 taxa has an
authority, and every authority a live reference.

The probe also confirmed two faults in the mechanism that no declared include can reach yet:
- **Order.** Names are filled in the order sent. `authority.reference,authority` adds the full
  reference, and then filling the link replaces the whole object, leaving the reference a stub.
- **CSV.** `linkExpansions` expands a link into all of its target's columns, even for an include that
  adds one field to the stub. The header would promise columns the records don't have.

## Goals / Non-Goals

**Goals:**
- A taxon with its authority and its reference, in one request, for one taxon or a page.
- The single read and the list agree for the same include set, as on every other resource.
- The fill mechanism gives a result that depends only on the set of names.

**Non-Goals:**
- A general derived include vocabulary, or fills more than one step past a link.
- `acceptedTaxon.authority` or `identification.taxon.authority` on occurrences, and
  `accepted` on taxa: no caller.
- Filters on taxa, and an authority's taxa (both in the backlog).

## Decisions

### D1. Two names: `authority` and `authority.reference`

They follow the path rule with no exception. `authority.reference` is the authority's own `reference`
include, reached through the link.

| `include=` | `authority` |
|---|---|
| nothing (list) | `{ permid, citation, href }` |
| `authority` | the authority's record, `reference` a stub |
| `authority.reference` | the stub, plus `reference` with the full reference |
| both | the authority's record, with the full reference |

*Alternative:* only `authority`, always with its reference filled. That makes a filled authority
differ from the authorities list's item, which breaks the rule that a filled record is exactly its
target's list record.

### D2. Both are in the single read's default set

A taxon's own page is where a reader wants who named it, when and where. The cost is about 0.5 KB
and 2 ms. Both rather than `authority` alone, because the authority's own single read already fills
its reference: following the link or reading the taxon then shows the same. Lists default to none,
as on every resource.

*Alternative:* opt-in everywhere, like `legacyIDs`. Adding a default later breaks nobody, while
removing one does. Considered and rejected: a taxon's own page should show its authority.

### D3. The description warns what the reference is

For 262,924 of 525,805 taxa (50%), the authority's `publishedInReference` is `false`: the linked
reference is where the name was taken from, not where it was published. The flag is on the authority
record, so `authority.reference` alone shows the reference without it. The include's description says
so and points to `authority`.

*Alternative:* have `authority.reference` carry the flag too. Then a name would add a second field,
against the rule that it adds exactly the field its last step names.

### D4. Each link is completed in one step from one read

The fill groups the requested names by link first. For each link it knows whether to fill it and
which target includes to add. Then, per target and set of target includes, it does one read:

```
names  →  per link { fill?, adds: {target includes} }
       →  per (target, adds): one readHeads({ ids, includes: adds })
       →  per link: fill?  { ...record }  (already has the added fields)
                    else   { ...stub, <added field>: record.<added field>, … }
```

The order of names can't matter, because no link is written twice. It also costs less: both taxa
includes need one read of the authorities, not two (the probe's 6 queries become 4). Existing
includes behave as before: occurrences' `reference` and `identification.reference` still share one
read, and `acceptedTaxon.containingTaxa` is a group of its own.

*Alternative:* keep one read per name and sort so that fills run before additions. Smaller, but it
reads every authority twice by default on each single read.

### D5. CSV: an expansion can nest

`linkExpansions` returns, for each link's path, `{ source, expand }`:
- `source` is the target's CSV source without its own includes' fields, as now. When the link is
  only added to, it is cut down to the link's `permid` and label plus the added fields.
- `expand` is the target's own expansions for the added includes, with paths relative to the target.

`csv.js` passes the nested `expand` on when it walks into the target. So the columns are:

| `include=` | Columns under `authority.` |
|---|---|
| nothing | `permid`, `citation` |
| `authority` | the authorities CSV's, with `reference.permid` and `reference.title` |
| `authority.reference` | `permid`, `citation`, and the reference's under `reference.` |
| both | the authorities CSV's, with the reference's under `reference.` |

A serializer is still a function of the include set only, and the cache key already names every
CSV-capable link include.

### D6. The taxa descriptor names its source; authorities get a target read

Like `occurrences`, `taxa` gains `source: taxonSource`, which the include checks, CSV and published
components need. It still has no `jsonbColumn`, so the generic repository keeps refusing it, and it
keeps its descriptor `links` for SQL projection.

`lib/target-reads.js` gains an `authorities` builder: the generic repository wrapped with its own
`reference` include, and `hydrateSourceLinks`. The authorities route uses it, so a filled authority
is that route's list item by construction. The taxa builder wraps its repository with the taxa
includes. Occurrences read taxa through the same builder, with only `containingTaxa` asked, so they
never trigger an authority read.

### D7. Published schemas

`AuthorityLink` is filled for the first time, so by the existing rule it gains every `Authority`
field as optional except `legacyIDs`. Its `reference` is a `ReferenceLink`, which already describes
both the stub and the full record. `Taxon` itself doesn't change. After this, every link component
has an include that fills or adds to it; the rule for one that hasn't stays in the spec.

The raw `taxonSource` `out` variant describes the stub, so a single read no longer validates against
it; a list item does. The published `Taxon` covers both. The same split already exists for
authorities.

## Risks / Trade-offs

- [The fill is rewritten under four resources] → Their existing tests stay unchanged and must pass,
  including those that count reads; new unit tests cover both orders of every mixed set.
- [Readers take the reference as the place of publication] → D3, and the docs.
- [A whole-taxonomy CSV with both includes is large: 525,805 rows with about 35 columns] → It streams
  in batches of 1,000 under the existing cap on concurrent exports. The tasks measure it.
- [`GET /taxa/{permid}` grows for clients that don't want the authority] → About 0.5 KB, against
  chains that already reach 70 levels.

## Migration Plan

Code only. No DDL, data change or rebuild on localhost or Aurora. Rollback is reverting the commit.

## Open Questions

None. The default set (D2) was confirmed by the user on 2026-12-16.
