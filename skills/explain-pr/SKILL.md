---
name: explain-pr
description: Explain a pull request visually, including its intent, design and effects before and after. Use after opening a PR with connected changes, when asked to explain a PR visually, or when updating its walkthrough after review.
compatibility: Requires Git, Node.js 22.18 or later and agent-browser. Publishing requires GitHub CLI with the gh-pr-artifact extension.
---

# Explain a pull request

Make a visual explanation for a senior engineer who wants to understand the design without reading the diff. They skim first. Give them something they can point at to explain why the old code fell short, what changed and why the pieces belong together.

## Decide what the reader should learn

Read the original request, the decisions and the full diff summary. Before choosing an example, write a private answer key. Include the user's questions, the old assumption, the gap in existing protections, the new mechanism, how far it reaches and its limits. Include one new case that would distinguish the real fix from a partial one.

If you authored the PR and can delegate, start a fresh explainer on your model with the brief below. Otherwise do the work yourself. Keep the answer key for checking the result. Omit private details.

```text
Follow "Explain" in <absolute path to SKILL.md>. Stop before "Check understanding".
Repo <absolute path>   PR <url>   Base <sha>   Head <full sha>
Original problem and questions <user's words>
Design decisions <constraints, alternatives considered and reasons>
Return the built page, sources for the claims, significant omissions and
any disagreement between the brief and the code.
```

## Explain

Read [the writing and visual design guide](references/writing.md). Trace the change through the code. Plan the page as a sequence of reader questions. Draw the answer to each, with short explanations where they help. Choose the form and number of visuals to fit the argument.

These are complete fictional examples. Inspect the relevant ones for techniques. Invent a better form when the subject suggests one.

- [Where does the request go?](assets/export.html) A routing diagram holds the components still while a new field changes the path.
- [Which reply wins?](assets/timing.html) Change the timing to see why the comparison matters.
- [Who owns the rule?](assets/refactor.html) A dependency diagram shows what moved while outputs stayed the same.
- [Where did the time go?](assets/waterfall.html) Aligned traces show what overlaps and what still has to wait.
- [Which operation comes first?](assets/checkout.html) Paired pseudocode explains a small fix.

Write the contents of `<main>` to an HTML fragment outside the repo. [The builder](scripts/build.ts) includes [page styles](assets/page.css). Run it from the skill directory with a dedicated output directory.

```sh
node scripts/build.ts <body.html> --title "How this PR works" --out <dir>
```

Inspect the screenshots in light, dark and phone views, including the options and expanded evidence. If a tall screenshot shrinks the text, crop it into sections at full size for inspection and reader checks.

Read just the headline, visuals and highlighted code first. If these teach only the example, put the general rule in view. If the page lists every caller or test, collapse that inventory and show what the callers have in common instead.

Check the reading order, label placement, contrast, code wrapping and accuracy. Fix every build fault. Verify each claim at the stated revisions.

## Check understanding

When possible, give a fresh agent only the rendered page or its screenshots, including interactive states. Otherwise do the same check yourself. Withhold the PR, brief and answer key.

```text
Skim the opening visual. What is this PR for?
Now read the page. Walk me through the old implementation and the new one.
What could the old checks miss? Why does the fix belong in each place?
What would happen if <unseen case>? What did you have to guess or reread?
```

Compare the answers with your key and the code. Reject a page that teaches only the example, leaves the reader guessing how the code works, or could equally describe a narrower fix. If an answer is missing, repair the visual or explanation that should have supplied it. Rebuild and retest the missed points.

Resolve discrepancies with the explainer. If the code misses the goal, tell the user before publishing.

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
