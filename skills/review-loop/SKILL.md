---
name: review-loop
description: Use when the user says "review loop".
---

# review-loop

Reviewer model: Claude Opus 5.6.

Have a second model review your code in a loop before (or after) opening a PR.

Keep the simplest design that meets the requirements. Treat findings as claims
to verify. Never add complexity just to secure approval. If the PR size starts
to grow meaningfully from review changes, stop immediately.

## Reviewer

Use the reviewer model above, unless the user names another model. If no
version is named, pick the latest.

- **In T3 Code:** Find the model with `orchestrator_capabilities`, then call
  `delegate_task` with `role: "review"`. When more than one provider offers the
  model, pick its native provider.
- **Outside T3 Code:** Use a native subagent on the reviewer model, or a custom
  subagent set up to run it.

If no route runs the reviewer model, report the blocker. Do not substitute a
model. One reviewer at a time; it must not start subagents.

## Budget

- Up to 3 rounds (up to 5 for security, auth, permissions, data loss, or
  concurrency, or if the user asks).
- Stop early if a round only has nits, or if your edits are only docs,
  comments, formatting, or deleting redundant tests.

## 1. Scope

Check `git status --short` and keep unrelated changes out of scope (stop and
ask if they overlap). Find the base commit (`git merge-base HEAD
origin/<base-branch>` after `git fetch origin`, or `HEAD` for uncommitted work
only). Run the relevant checks before sending for review.

## 2. Review brief

Send this brief in round 1:

```
Review only. Do not edit, commit, push, comment on PRs, or start subagents.
Repo: <abs path>
Base: <sha> (diff with `git diff <base> [-- <paths>]`, plus untracked files in `git status --short`)
Intent: <1-2 sentences>
Out of scope: <scope>
Checks: <results; note missing or pre-failing>

Read surrounding code. Find real bugs, broken callers, or mismatches with intent.

For each bug, trace a realistic trigger through the change to an observable
failure. Start with an existing caller, a supported use case, or an external
input. Respect existing invariants and framework guarantees. Omit hypothetical
callers, unsupported scenarios, and future requirements, even as nits.

Skip style unless it hides a bug. Favor the smallest change.
Flag unneeded code, guards, or low-value tests (say whether to delete, trim, or fold).
Only ask for a test if you name the realistic regression and why existing checks miss it.

Judge rare failures by their impact. Request changes only for a blocker or should.
Severity: blocker (intent is broken), should (other material bug in scope), nit (minor cost or optional change).
Reply format:
VERDICT: APPROVE or CHANGES
S1 [blocker|should|nit] <file>:<line> <trigger, path, failure or what to trim>. Fix: <suggestion>
```

## 3. Handle findings

Verify the trigger, failure, and severity of each finding yourself. Would you
make this change without the reviewer's suggestion? Does the impact justify the
added complexity?

- **Unsupported:** Decline in one line, regardless of severity. Do not add
  code, tests, or follow-up work. Reopen only with new evidence.
- **Agree:** Make the smallest fix (prefer deleting or narrowing code over
  adding helpers, caches, or options) and prove it works. Keep a permanent test
  only if it clears the repo's testing bar.
- **Disagree:** Reply with concrete evidence (`file:line`, test, or output).
- **Nit or out of scope:** Decline in one line. Note only verified issues as
  follow-ups.

Re-run checks and `git diff --shortstat <base>`. If the PR grew meaningfully
from review changes, stop immediately and check with the user before doing more.

## 4. Follow-up rounds

Run another round only if a blocker or `should` is still open, or if behavior
code changed after the last review.

Send a fresh review task (or follow up the saved subagent) with the original
brief, what you fixed or disputed (with evidence), and the diff since the last
round. Ask the reviewer to check only open findings and changed code, and mark
each old ID as `resolved` or `still open: <reason>`.

## 5. Finish

- **Approved:** No open blockers or `should` items on the current diff.
- **Stuck or out of rounds:** Summarize both sides in 2-3 lines each and let
  the user decide. Hitting the round limit is not approval.

Do not push during the loop. Push after approval only if asked. When pushing to
a PR, add above the model blurb:

`Reviewed with review-loop: <N> rounds with <model>. Verdict: approved`.

Summarize: rounds, model used, diff size before/after, what changed, declined
findings, and whether you pushed.
