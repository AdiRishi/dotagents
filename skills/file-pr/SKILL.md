---
name: file-pr
description: File a concise pull request. Use when the user asks to file, open, or create a PR.
---

# File PR

Before filing, check whether a PR for this branch already exists. Review the
diff locally against the base branch (usually `origin/main`) to make sure its
contents match the goal.

## Title

These rules cover the titles of both pull requests and commits.

Write every title as `type(area): description`. The description names the result
that the change exists to deliver. Write it for someone who knows the product
but has not seen the diff, the PR description, or this conversation.

### Format

- **Type.** Use a Conventional Commits type, such as `feat`, `fix`, `refactor`,
  `docs`, `test`, or `chore`.
- **Area.** Give exactly one: the part of the product or codebase that changed,
  such as `auth`, `billing`, or `deps`. When a change touches several, use the
  one it mainly exists for. Reuse an area name from the repository's history
  when one fits, and name the area yourself when none does.
- **Breaking changes.** Add `!` before the colon only when the change breaks
  something that has already been released, such as a published package or a
  live API. Before the first release, no change is breaking.
- **Description.** Start with a lowercase imperative verb and leave out the final
  period. Aim for 60 characters or fewer after the prefix.

Take only area names from earlier titles. Use this format even when those titles
are mixed or have no areas. The exception is a repository that sets its own
format in writing, such as in a contributing guide or a commit linter.

### Intent

- **Name the result.** Say what someone can now do, or what no longer goes
  wrong. When only developers notice the change, say what is different for them.
  A part of the change, or the technique behind it, is too low. A benefit that
  doesn't say what is different is too high.
- **Name one result.** When a change has several parts, name what they achieve
  together. If that only gives you a vague theme, name the most important result
  instead. Leave the rest to the PR description or the commit body.
- **Be specific.** If the title could also describe a different PR, say more
  exactly what changed.
- **Use literal words.** Use the names that appear in the product, and describe
  the behavior itself rather than a metaphor or a theme for it.

### Good and bad titles

The type and area are missing, so nobody can see which part changed:

- ❌ `Let visitors sign in with emailed codes on both hosts`
- ✅ `feat(auth): sign visitors in with emailed codes`

It has several areas. The files hold sales, so the area is `payments`:

- ❌ `feat(orders,payments,commerce): give the bookkeeper files of what was sold`
- ✅ `feat(payments): let staff download sales as CSV files`

It lists the parts instead of what they achieve together. It also has a `!`,
although the product was never released:

- ❌ `feat(commerce)!: stock codes, categories, and an order that staff choose`
- ✅ `feat(commerce): let staff organise products in the store`

Too low. It names the technique, but not what stopped going wrong:

- ❌ `fix(deploy): read builds with older compatibility dates`
- ✅ `fix(deploy): keep existing sites deployable after an upgrade`

Too high. It gives the benefit, but not what changed:

- ❌ `fix(billing): keep charging customers whose carts hold a retired coupon`
- ✅ `fix(billing): ignore retired coupons instead of failing checkout`

It is vague. It says how the problems were found, but not what they were:

- ❌ `fix(deploy): remove what got in the way of running a clinic site`
- ✅ `fix(deploy): refuse releases that hide saved values`

It uses a figure of speech that only the author can decode:

- ❌ `fix(shipping): stop labels from running ahead of the warehouse`
- ✅ `fix(shipping): block label printing until an order is packed`

## Description

When writing the description, use the `pr-writing` skill.

Include a brief Verification section stating how you proved the change (repro
command output, temporary test run before cleanup, scenario run, or
before/after captures). When no permanent test cleared the repo's bar, write
`Tests kept: none` and show the proof instead.

End the description with the model name and harness that made the changes, for
example `Created with <model> in <harness>.` Include subagent models that wrote
part of the change. Use the human-readable model name reported by the harness,
runtime info, or model catalog rather than a raw slug. Treat models reported by
the harness as public by default; do not omit or replace a known model name
because it is newer than your training cutoff or unfamiliar. Use the harness
name alone only when the harness does not expose a model identity, and never
substitute another model's name.

Before submission, check the title, description, quotes, and attachments for
secrets and private details.

Open a real PR rather than a draft so review bots run. If `gh pr create` fails
because the GraphQL rate limit is used up, open it through REST with
`gh api repos/<owner>/<repo>/pulls -f title=... -f head=... -f base=... -F body=@<file>`. If the user also asked
to babysit it, continue with the `babysit-pr` skill.

Once the PR is open, use the `explain-pr` skill if a reviewer could only
understand the change by piecing several files together. Judge that by how many
ideas the change has and how they connect, not by its size: a large dependency
update needs no explanation.

Do not post a follow-up PR comment unless it serves the user's request. When a
comment is needed, use the `leaving-pr-comments` skill.
