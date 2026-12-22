# Starting a task in a new session

## What the user provides

- Name the repository or case if it is not already clear from the workspace.
- State the goal and expected outcome. Give an issue number, spec path, or link if one exists.
- Name any constraints or decisions that are specific to this task, including what should remain untouched.
- If continuing work, point to the handoff document or describe where to resume if that is not evident from the task.

## What the agent finds

- Read the applicable `AGENTS.md` files and follow their links to workflow instructions.
- Inspect the working tree and current branch. Preserve existing changes.
- Follow the issue tracker instructions to read the referenced issue and its comments when applicable.
- Read the relevant glossary, ADRs, plans and session notes. Check current state before relying on old handoff claims.
- Find the relevant code, tests and available commands in the repository. Consult the applicable skills as needed.

Summarize the goal and next step. Ask the user only for missing information or a decision that cannot be resolved from the available context. For implementation, follow [implementation.md](implementation.md), including its requirement for an explicit request with an issue number.
