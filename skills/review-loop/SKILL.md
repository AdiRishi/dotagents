---
name: review-loop
description: Use when the user says "review loop".
---

# review-loop

Reviewer model: GPT-6.3 Astra.

This is a workflow for making your code changes more correct before (or
sometimes after) filing a pull request. tl;dr - use the reviewer model above
to review your code in a loop.

Keep the simplest design that meets the requirements. Treat findings as
claims to verify. Never add complexity just to secure approval.

## Budget

- Default: 3 rounds total. Round 1 is full. Later rounds check only
  changed code and open findings.
- Extend to 5 only for security, permissions, auth, data loss, or
  state/concurrency, while a blocker or should stays open with evidence. Or when
  the user asks.
- Stop early if a round returns only nits. Declined nits, comment/doc/format-only
  fixes, and deleting or trimming low-value tests need no new round.
- One reviewer only. The reviewer must not start subagents or reviewers.
- Keep a ledger: id, severity, outcome, usage if returned. Never guess it.

## 1. Scope

Run `git status --short`. Do not stash, discard, or include unrelated
changes. Limit review to the change paths if they separate cleanly.
Otherwise stop and ask.

Find the base after `git fetch origin`:

- PR: `gh pr view <n> --json baseRefName,headRefOid`. Check out the branch
  only if clean. Confirm `HEAD` is the PR head, or ahead only by this
  change. Base: `git merge-base HEAD origin/<baseRefName>`.
- Local: `git merge-base HEAD origin/<default-branch>`. No remote: a base
  the user names, or `HEAD` for uncommitted changes only.

The change is base to working tree in those paths, with untracked files.
Use one diff command all rounds. State intent and out-of-scope in 1-2
sentences. Run covering checks. Do not send code this change breaks. Note
missing or pre-failing checks in the brief.

## 2. Start the reviewer

In T3, call `orchestrator_capabilities`. Resolve the reviewer model from the
available providers. When more than one provider offers the model, pick its
native provider. If no version is named, pick the latest. Do not hardcode an
ID. Record provider, model, and effort only if exposed. Use `delegate_task`
every round (`role: "review"`, `mode: "async"`). Save `taskId`. New
`clientRequestId` per round. `childThreadId` is storage, not the next target.
Do not use `t3_thread_send`, `create_threads`, or `t3_thread_launch` for
review.

If T3 tools are not listed, try one direct capability call. Outside T3, use a
native subagent on the reviewer model and keep its ID, or use a custom subagent
set up to run that model. If no route runs the reviewer model, report the
blocker. Do not substitute a model.

Do not edit scoped files while review runs. Wait for the notice. Do not
poll or start a second reviewer. Timeout, error, or no reply is not
approval. On failure, cancel, verify stop, restart with the ledger.

Round 1 brief (T3 children get no history):

```
Review only. Do not edit, commit, push, comment on PRs, or start subagents.
Repo: <abs path> Base: <sha> Intent: <intent> Out of scope: <scope> Checks: <results>
See: git diff <base> [-- <paths>]; git status --short (read untracked).
Read the surrounding code. Look for bugs, broken callers, and mismatches
with the stated intent.

For each bug, trace a realistic trigger through the change to an observable
failure. Start with an existing caller, a supported use case, or an
external input. Respect existing invariants and framework guarantees.
Omit hypothetical callers, unsupported scenarios, and future requirements,
even as nits.

Skip style unless it hides a bug. Flag unnecessary code, guards, or tests
and say what to delete or trim. Ask for a test only if you can name a
realistic regression and explain why existing checks miss it.

Judge rare failures by their impact. Request changes only for a blocker
or should.
blocker = breaks intended behavior. should = other material bug in scope.
nit = minor cost, extra compatibility, or other optional change.
Reply:
VERDICT: APPROVE or CHANGES
S1 [blocker|should|nit] <file>:<line> <trigger, path, failure or what to trim>. Fix: <suggestion> (stable ids)
```

## 3. Answer findings

Verify the trigger, failure, and severity yourself. Would you make this
change without the reviewer's suggestion? Does the impact justify the
added complexity?

- Unsupported: decline in one line, regardless of severity. Do not add
  code, tests, or follow-up work. Reopen only with new evidence.
- Agree: smallest fix. Prefer delete or narrow over new lock, cache,
  helper, or option. Fix the verified failure and prove the fix (repro,
  throwaway test, or runtime check). Commit a permanent test only if it
  clears the repo's testing bar; delete throwaway repro tests after
  verifying. Never add tests to satisfy a nit or optional suggestion.
- Disagree: say why, with evidence (file:line, test, output).
- Out of scope or nit: decline in one line. List only verified issues as
  follow-ups.

Update the ledger. Re-run checks and `git diff --shortstat <base>`. If
review grew the diff, cut first. Do not agree just to end the loop.

## 4. Next round

Start one only if budget remains and a blocker or should is open, behavior code
changed, or approval does not cover the current behavior diff. Use a fresh
`delegate_task` in T3, or follow up the saved native ID. Send the round 1 brief,
the ledger (`fixed:` / `disagree:` / `declined:` + evidence), the same base
diff, and the change since last round. Tell the reviewer: open ids and changed code only.
Mark each old id `resolved` or `still open: <reason>`.

## 5. Stop and ship

Agreed: APPROVE on the current behavior diff, no blocker or should open,
no concern of your own. Stuck: an item stays disputed after two replies,
or budget ends. Show both sides in 2-3 lines each. The user decides.
Budget end is not approval.

Do not push during the loop. Push after agreement only if the user asked
to push, ship, or update the PR. If you push to a PR, add above the model
blurb:

`Reviewed with review-loop: <N> rounds with <model>. Verdict: approved`.

Add `on <effort>` only if verified.

Report: rounds, model, what the reviewer changed, diff size before/after, fixed and
declined findings with reasons, usage if exposed (else say not), pushed or not.
