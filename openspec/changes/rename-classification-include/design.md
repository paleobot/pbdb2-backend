## Context

`taxa-include-classification` (archived 2026-12-09) introduced named includes and replaced the taxa
list's `includeContainingTaxa=true` with `include=classification`. It chose the name from the
backlog rule "an include's names are domain nouns, not cost tiers". The archived design gives no
other reason for the name.

Three includes have followed (`reference`, `primaryReference`, `additionalReferences`). Each is
named after the link field it fills, as are `characters` on schemas and the reverse relation
`occurrences` on collections. `classification`, which adds the field `containingTaxa`, is now the
only include whose name is not a field in the response.

The next include change, on occurrences, writes include names as paths to the link being filled
(`identification.reference`). A later one could reach a taxon's chain as
`acceptedTaxon.containingTaxa`. Every segment of such a path is a field name only if every include
is named after its field.

`include=classification` exists only on ddm-dev, from 36ad71c on. `main` is at 060c6ae and still
has `includeContainingTaxa=true`, so no deployed client uses the name.

## Goals / Non-Goals

**Goals:**

- Rename the taxa include from `classification` to `containingTaxa` everywhere it is declared,
  documented, tested and specified.
- State the naming rule in the "Named includes" requirement: an include's name is the name of the
  field it adds or fills.

**Non-Goals:**

- Any change to the chain itself: its shape, its defaults (always on single reads, opt-in on lists)
  or its CSV status (a 400).
- Includes on occurrences, and dotted include names (the next change).
- Rewriting archived changes. They record what was decided at the time.
- Renaming `docs/taxa-classification-reads.md` or the `classification_path` column and its
  helpers. "Classification" stays the right word for the concept; only the parameter value
  changes.

## Decisions

### D1. Rename the include, not the field

The include becomes `containingTaxa`, matching the field it adds.

*Alternative:* rename the field to `classification`. Rejected: the chain is recursive, with each
node nesting its container under the same field, so responses would read
`classification.classification.classification…`. `containingTaxa` names each node's relation to
the next one correctly.

### D2. The naming rule: an include's name is its field's name

"Named includes" (`resource-routes`) replaces "include names are domain nouns" with: each include
name is the name of the field it adds to its records or fills in. A link include is named after its
link's field. An include that adds a field is named after that field.

This rule is stricter than the old one, and it still rules out cost tiers such as `full`, which the
old rule existed to stop. It is also what lets the next change treat a dotted name as a path of
fields.

### D3. No alias; the old name is an unknown name

`include=classification` is rejected like any unknown name: a 400 that names `classification` and
lists `containingTaxa`. This follows the backlog rule that a renamed include keeps no compatibility
name, and nothing outside ddm-dev uses it.

### D4. The description keeps the word "classification"

The include's description calls the chain the taxon's classification, for example "the taxon's
classification: its containing taxa, immediate container first". A client looking for Classic's
`show=class` equivalent in the OpenAPI document or the docs page still finds it.

### D5. Its own change, before the occurrences includes

The rename touches only taxa. Done separately, the occurrences change starts from the settled rule
instead of carrying an unrelated taxa rename.

## Risks / Trade-offs

- [A ddm-dev client or script sends `include=classification`] → It gets a 400 that names the
  replacement. The only known users are this repository's tests, which change here.
- [A stray reference to the old name survives in docs] → The task list names every live file that
  mentions it (from a grep that excludes the archive), and a final grep closes the change.
- [The `taxa-reads` Purpose text names the include, and a delta cannot change a Purpose] → It is
  edited by hand when the change is synced, as a listed task.

## Migration Plan

There is no data or schema change. Deploy is the normal ddm-dev push. Rollback is a revert of the
implementation commit.
