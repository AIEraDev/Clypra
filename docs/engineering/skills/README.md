# Clypra Agent Skills

This directory is the canonical source for agent skills. `.kiro/skills/` is generated from it with `npm run skills:sync`; run `npm run skills:check` to verify exact parity.

## Add a skill

1. Add one folder named for the skill under `.agents/skills/` with a `SKILL.md` whose frontmatter `name` matches the folder.
2. Write a concise description that states the task triggers first and does not overlap another skill's description.
3. Put detailed, topic-specific procedures in `references/` one level below `SKILL.md`. Keep shared guidance in exactly one file and link to it; do not copy it between skills.
4. Add one or more routing cases and expected skills to `scripts/skills/routing-cases.json`.
5. Run `npm run skills:lint`, `npm run skills:coverage`, `npm run skills:routing`, and `npm run skills:check`.

## Add a catalog type

Add the type-specific procedure to one file under `catalog-generator/references/`, add one row to the catalog routing table in `docs/engineering/agent-routing.md`, and add a realistic routing case. Reuse the shared catalog lifecycle and design protocol; do not duplicate it.

## Where guidance belongs

Keep short, unconditional architectural invariants in `.agents/rules/` and `AGENTS.md`. Put task-triggered workflows, examples, and specialized verification procedures in skills. Shared guidance must have exactly one canonical file.
