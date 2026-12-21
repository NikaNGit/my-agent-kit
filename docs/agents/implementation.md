# Implementation

1. Start implementation only when the user explicitly requests it with an Issue number.
2. Create a separate branch from `main`. Include the Issue number in every commit.
3. Commit the changes before review. Review the committed changes against `main`.
4. Fix confirmed review findings and review the affected areas again.
5. Open one pull request per Issue for `implement`, or one for the entire specification for `implement-spec`.
6. Write the pull request description using the [`pr` skill](https://github.com/mattpocock/skills/blob/5beb35b040e3de97e54fa9e386d7e42d15c295c2/skills/engineering/pr/SKILL.md). Include what changed, evidence of correctness, merge risk, and review findings. Write the description in Russian.
7. Ask the user when a new material decision is needed. Wait for their answer before proceeding with the dependent work.
8. Merge only after the user explicitly approves in a comment on the pull request. The user alone posts that approval.
9. After merging, close the corresponding Issues in the tracker and remove the branches and worktrees you created for the work.
