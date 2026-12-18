# Domain docs

This repository uses a multi-context layout. Each case keeps its `GLOSSARY.md` in its case folder. The root `GLOSSARY-MAP.md` links to the case glossaries.

## Before exploring

Read `GLOSSARY-MAP.md` and the glossaries for the cases relevant to the task. Read relevant ADRs from the case's `docs/adr/` directory and any system-wide decisions in the root `docs/adr/`.

When a case glossary is created, add its path and a short description to the root map. If a glossary or ADR does not exist yet, proceed without it. The domain-modeling skill can create documentation as terms and decisions are resolved.

## Use the glossary's vocabulary

Use the terms defined in the relevant glossary in issue titles, proposals, hypotheses, and tests. Avoid synonyms the glossary explicitly discourages. Note genuine gaps for the domain-modeling skill.

## Flag ADR conflicts

If a proposal contradicts an existing ADR, identify the decision and explain why it may need to be revisited.
