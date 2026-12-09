## ADDED Requirements

### Requirement: Includes are not available in CSV

A CSV list request that sends `include` SHALL be rejected with HTTP 400 in the standard error shape,
naming `include` and the requested name, before any record is read. Every include is rejected
because none fits the CSV column model: `classification`'s `containingTaxa` is a recursive object,
not an array.

#### Scenario: Classification

- **WHEN** a client sends `GET /api/v1/taxa?include=classification` with `Accept: text/csv`
- **THEN** the system responds with HTTP 400 naming `include=classification`

## REMOVED Requirements

### Requirement: Expansions are not available in CSV

**Reason**: Expansions are replaced by named includes (`resource-routes`, "Named includes"); the
taxa list's `includeContainingTaxa` is now `include=classification`.

**Migration**: "Includes are not available in CSV" carries the same rule for `include`.
