## 1. Code

- [ ] 1.1 In the taxa descriptor (`api/src/lib/resource-tables.js`), rename the include key
      `classification` to `containingTaxa`, and word its description per D4 (the taxon's
      classification: its containing taxa, immediate container first). Update the `Include` typedef
      comment that cites `classification`.
- [ ] 1.2 `api/src/lib/taxa-repository.js`: test `includes.has('containingTaxa')`, and update the
      `readHead` comment that cites `classification`.
- [ ] 1.3 `api/src/lib/published-schemas.js`: the `containingTaxa` property description names
      `include=containingTaxa`. "A taxon in a classification chain" stays.
- [ ] 1.4 `api/src/lib/export.js`: update the comment that names `classification`.

## 2. Tests

- [ ] 2.1 `api/test/taxa.test.js`: every `include=classification` becomes `include=containingTaxa`,
      including the unknown-name message (`this route accepts: \`containingTaxa\``) and the test
      names. Add a test that `include=classification` is a 400 naming `classification` and listing
      `containingTaxa`, on the list and the single read.
- [ ] 2.2 `api/test/openapi.test.js`: the taxa include enum is `['containingTaxa']`, the single
      read's description says it always includes `containingTaxa`, and the description contains the
      word "classification".
- [ ] 2.3 `api/test/csv-output.test.js` and `api/test/authority-includes.test.js`: the CSV 400 for
      the taxa include names `include=containingTaxa`. In `authority-includes.test.js`, the
      unknown-name example on authorities becomes `include=containingTaxa`, another route's name.
- [ ] 2.4 `api/test/link-includes.test.js`: update the comment that names `classification`.
- [ ] 2.5 `api/test/integration/taxa.test.js`: every `include=classification` becomes
      `include=containingTaxa`, including the test names and assertion messages.
- [ ] 2.6 `npm test -w api` and `npm run test:integration` pass.

## 3. Docs

- [ ] 3.1 `api/CLAUDE.md`: in "Named includes", the taxa include is `containingTaxa`, and the
      naming rule "an include's name is the name of the field it adds or fills" is stated.
- [ ] 3.2 `api/docs/csv-output.md`: the include that has no columns is `containingTaxa`.
- [ ] 3.3 `docs/api-design-backlog.md`, "Including related resources": replace the domain-noun
      rule with the field-name rule (D2), dated 2026-12-11. Rename `classification` to
      `containingTaxa` in the 2026-12-09 decisions and note the rename and why (D1, D3).
- [ ] 3.4 `payloadSchemas/taxon.schema.js`: its header comment names `include=containingTaxa`.

## 4. Close

- [ ] 4.1 `grep` the repository, excluding `openspec/changes/archive/` and `node_modules`, for
      `include=classification` and for `classification` used as an include name. Nothing should
      be left, apart from this change's own artifacts and the main specs that sync updates.
- [ ] 4.2 `openspec validate rename-classification-include --strict` passes.
- [ ] 4.3 When syncing, hand-edit the `taxa-reads` Purpose (a delta cannot change it): "the
      `containingTaxa` include (`include=containingTaxa`) that adds it to a list".
