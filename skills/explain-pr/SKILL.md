---
name: explain-pr
description: Use after opening a PR with several connected ideas, when asked to explain a PR visually, or when updating its walkthrough after review.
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

### Find the rule that changed

Read the diff from the merge base to the given head. Trace the **same case** through both versions, including callers and stored data. Find the first decision that differs and follow it until someone notices. Try a nearby case where the result should stay the same. This catches claims that are too broad.

Work out these answers privately before choosing a layout.

- What couldn't someone do, or what could go wrong? Why did the old design allow that?
- What has to be true now? Which change makes it true? If you removed that change, what would break?
- Where does that guarantee end? Check defaults, existing data, rollout, failures and anyone who loses access or data.

For a refactor, trace a future edit through the old and new code. Show where a maintainer now makes the decision and which behavior stays the same. For a new capability, show someone using it. For a tool that produces something, show the output. Setup and maintenance can wait.

Account for the whole diff. Group changes that need each other to produce one result. If two changes solve independent problems, explain each briefly on its own terms.

Use the request, PR and recorded decisions for intent. Check effects against code at both revisions. Verify measurements against comparable runs. Label inferred reasons, illustrative values and simplified code where they appear. Omit guesses. If the brief disagrees with the code, show the actual behavior and report the discrepancy to the author.

### Show the decision in context

Lead with the outcome that prompted the PR. Check the headline against the example. If the example proves an upload failed, saying the build failed goes too far.

A short headline and one sentence usually cover the problem and its cause. Spend the rest of the first screen showing **how the change solves it**. Put any exception that changes the answer beside it. If a simpler fix looks obvious, show the case it would miss.

Choose the smallest demonstration that lets the reader work out the result. The linked examples are complete, fictional pages. Borrow only what helps, or invent a better way to show this particular change.

- When a [condition or ordering](references/checkout.html) matters, let a short snippet carry the explanation. Use real code if it reads on its own. Otherwise write labeled pseudocode. Highlight only the deciding expression or step.
- When [outcomes vary](references/access.html), line up the same inputs and their results. Keep both sides visible. A single changed value in a receipt, [command output](references/command.html) or cropped screen can say enough.
- Draw when position, distance, time or connections explain something hard to see in a few lines. Label each relationship where it happens. Keep shared parts in place and give the eye one path to follow. If a reader needs a legend or has to follow crossing arrows, try a simpler form.

Use the same names and values throughout. Use short labels and ordinary verbs. Name the function or setting when it helps someone locate the decision. Cut any sentence that repeats what the reader can see. Apply `unslop` and `technical-writing`.

Aim for **under 100 visible words** including labels and code. Stop as soon as the example explains the change. Spend more only on a distinct consequence or independent change. Keep secondary evidence in an optional `<details>` with a specific summary. Keep the full audit, review opinions and merge advice off the page.

### Build and inspect

Write an HTML fragment outside the repo. The build supplies `<main>` and [page.css](assets/page.css). Add local styles as needed. The viewer blocks scripts, external files and links. Embed images as data URIs. GitHub records the commit when you publish.

For SVG, give the drawing an accessible name. Use `g.node` around each shape and its label, and `path.edge` for connectors so the build can check for collisions.

```sh
node <this skill>/scripts/build.ts <body.html> --title "How this PR works" --out <dir>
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

After publication, add this line once after the opening of the PR description. Keep the description useful for readers without the preview.

> The Artifacts tab has a visual walkthrough of this change.

If publishing fails, give the user the path of `page.html` and the error.

## After more commits

GitHub hides older artifacts by default. Once review settles, check changes since the published commit. If behavior, structure or evidence changed, correct the page, rebuild and publish under the same name. Otherwise point the existing page at the new head.

```sh
gh pr-artifact edit <pr url> "How this PR works" --commit <full head sha>
```
