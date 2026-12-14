<!--
PRs are merged with "Rebase and merge": every commit lands on main as it is and
becomes a changelog line, so each commit must be a Conventional Commit, e.g.:
  fix(pptx): strip phantom slideMaster from Content_Types
Fold review fixes into their commits (git commit --fixup + git rebase -i --autosquash).
Give the PR a Conventional Commit title too.
-->

## What & why

<!-- What does this change do, and why is it needed? -->

Closes #

## Type of change

- [ ] fix — bug fix (patch)
- [ ] feat — new feature (minor)
- [ ] docs / chore / refactor / test / build / ci
- [ ] breaking change (major) — describe the migration below

## Checklist

- [ ] PR title follows Conventional Commits
- [ ] `pnpm verify` passes (lint + typecheck + test)
- [ ] Verified in the demo (`pnpm dev:demo`) if a renderer changed
- [ ] Updated the README/scope table if behavior or support changed
- [ ] No new runtime dependency added without discussion

## Notes for reviewers

<!-- Anything tricky, screenshots, trade-offs, follow-ups. -->
