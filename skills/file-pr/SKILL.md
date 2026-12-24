---
name: file-pr
description: File a concise pull request. Use when the user asks to file, open, or create a PR.
---

# File PR

Before filing, check whether a PR for this branch already exists. Review the
diff locally against the base branch (usually `origin/main`) to make sure its
contents match the goal.

## Title

The title says what the PR does. Write it for someone who knows the product but
has not seen the diff, the description, or this conversation. From the title
alone, they should be able to say what changed and where.

- **Name the change.** Say which feature or component changed and what is
  different about it. For a fix, name the failure that people saw. Leave the
  reasons and benefits to the description.
- **Use literal words.** Use the names that appear in the product, and describe
  the behavior itself rather than a metaphor or a theme for it.
- **Pick the main change.** Name the one that the PR exists for and leave the
  rest to the description. When the changes are equal parts of one project, name
  the project.
- **Keep it short.** Aim for 60 characters or fewer after any prefix.

BAD: gives the benefit, but not the change

> ❌ fix(billing): keep charging customers whose carts hold a retired coupon

GOOD

> ✅ fix(billing): ignore retired coupons instead of failing checkout

BAD: a figure of speech that only the author can decode

> ❌ fix: stop shipping labels from running ahead of the warehouse

GOOD

> ✅ fix(shipping): block label printing until an order is packed

BAD: names a mechanism, but not what it does

> ❌ perf(server): negotiate permessage-deflate on the websocket

GOOD

> ✅ perf(server): compress websocket messages

PR titles usually become commit messages, so match the repository's prefix,
scope, and capitalization. Take only that format from earlier PRs and commits,
including the commits on this branch, and write the wording from the rules above.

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
