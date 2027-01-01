---
name: explain-pr
description: Explains why a pull request exists and how it works in a short visual example. Use after opening a PR with several connected ideas, when asked for a visual explanation or when updating a walkthrough after review.
compatibility: Requires Git, Node.js 22.18 or later and agent-browser. Publishing requires GitHub CLI with the gh-pr-artifact extension.
---

# Explain a pull request

Give a senior engineer who hasn't read the diff one screen they can skim. They should be able to explain **why this change exists** and predict what happens in a case you didn't show.

## Prepare the handoff

If you wrote the change and can delegate, start a fresh agent on your model with only this brief. Otherwise do the explainer's work yourself. Omit unknowns and private context.

```text
Follow "Explain" in <absolute path to SKILL.md>. Stop before "Check with a reader".
Repo <absolute path>   PR <url>   Base <sha>   Head <full sha>
Goal <the request in the user's words>
Decisions <constraints, rejected options and why>
Return the built page, sources for the claims, significant omissions and any
disagreement between the brief and the code. Give me one new case and its
expected outcome to test the explanation.
```

## Explain

Read [the writing guide](references/writing.md) before drafting. Trace the same case at the merge base and the PR head. Find the decision that changes the outcome and show why it matters.

Write an HTML fragment outside the repo. Choose your own layout. If a sample helps, adapt just the one that fits. These examples use fictional data.

- [Checkout pseudocode](assets/checkout.html) shows why the order of two calls matters.
- [Key ownership](assets/access.html) shows a rule and its exception in a table.
- [Cleanup preview](assets/command.html) shows what someone sees in a terminal.

[The builder](scripts/build.ts) wraps the fragment in `<main>` and includes [the stylesheet](assets/page.css). Run it from the skill directory. Use `--help` for options and exit codes.

```sh
node scripts/build.ts <body.html> --title "How this PR works" --out <dir>
```

Read `light-1.png` and `phone-1.png` first. Can you see the problem, the decision and its effect without scrolling, tapping or reading a paragraph? Cut or rearrange until you can. Inspect every remaining screenshot for clipping, contrast, misleading alignment and tiny text. Fix every build fault. Verify each claim, value and quotation against its source.

## Check with a reader

As the author, confirm the goal and the explainer's predictions against the code. Resolve discrepancies. Tell the user before publishing if the implementation misses the goal.

Give a fresh agent only the first screenshot and this prompt when you can. Otherwise perform the same check yourself. Pick a case that tests the main reason for the PR. Withhold the answer.

```text
Look only at <light-1.png>. In a few words, what problem prompted the change?
How does the example show the fix? What happens if <new case>, and why?
Point to anything you had to guess or read twice.
```

If the reader misses the point, replace the confusing example or label first. If they predict too much, bring the limiting case into view. Rebuild after edits.

## Publish

Remove secrets, customer data and private remarks, including in embedded images and HTML comments. Confirm the PR head still matches. For a local preview, stop here and return `page.html`.

```sh
gh extension install github/gh-pr-artifact   # once per machine
gh pr-artifact publish <pr url> "<out>/page.html#How this PR works" --commit <full head sha>
```

Keep the PR description useful without the preview. Add this line once after the opening.

> The Artifacts tab has a visual walkthrough of this change.

If publishing fails, give the user the path of `page.html` and the error.

## After more commits

GitHub hides older artifacts by default. Once review settles, check changes since the published commit. If behavior, structure or evidence changed, correct the page, rebuild and publish under the same name. Otherwise point the existing page at the new head.

```sh
gh pr-artifact edit <pr url> "How this PR works" --commit <full head sha>
```
