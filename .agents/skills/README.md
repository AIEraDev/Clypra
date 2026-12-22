# Agent skills

`.agents/skills` is canonical. Run `npm run skills:lint`, `npm run skills:coverage`, `npm run skills:routing`, then `npm run skills:sync` to update `.kiro/skills`. CI runs these checks and fails when the generated mirror drifts.

## Add or update guidance

- Put short, always-on repository invariants in `.agents/rules`; put task-specific procedures in a skill.
- Each skill has one routing description and a concise `SKILL.md`. Link to one-level `references/` files for detailed procedures. Shared guidance must exist in exactly one file.
- To add a catalog type, add one reference file and one row to the catalog routing table in `catalog-generator/SKILL.md`. Keep the trigger words and destination together in that row.
- Do not add nested reference chains. Keep each `SKILL.md` under 500 lines and reference files under 1200 lines.
