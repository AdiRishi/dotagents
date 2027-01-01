# Write a PR walkthrough

## Find the rule that changed

Read the diff from the merge base to the given head. Trace the **same case** through both versions, including callers and stored data. Find the first decision that differs and follow it until someone notices. Try a nearby case where the result should stay the same. This catches claims that are too broad.

Work out these answers privately before choosing a layout.

- What couldn't someone do, or what could go wrong? Why did the old design allow that?
- What has to be true now? Which change makes it true? If you removed that change, what would break?
- Where does that guarantee end? Check defaults, existing data, rollout, failures and anyone who loses access or data.

For a refactor, trace a future edit through the old and new code. Show where a maintainer now makes the decision and which behavior stays the same. For a new capability, show someone using it. For a tool that produces something, show the output. Setup and maintenance can wait.

Account for the whole diff. Group changes that need each other to produce one result. If two changes solve independent problems, explain each briefly on its own terms.

Use the request, PR and recorded decisions for intent. Check effects against code at both revisions. Verify measurements against comparable runs. Label inferred reasons, illustrative values and simplified code where they appear. Omit guesses. If the brief disagrees with the code, show the actual behavior and report the discrepancy to the author.

## Show the decision in context

Lead with the outcome that prompted the PR. Check the headline against the example. If the example proves an upload failed, saying the build failed goes too far.

A short headline and one sentence usually cover the problem and its cause. Spend the rest of the first screen showing **how the change solves it**. Put any exception that changes the answer beside it. If a simpler fix looks obvious, show the case it would miss.

Choose the smallest demonstration that lets the reader work out the result. Try two ways to show the hard part. Keep the one that needs less explanation.

- When a condition or ordering matters, let a short snippet carry the explanation. Use real code if it reads on its own. Otherwise write labeled pseudocode. Highlight only the deciding expression or step.
- When outcomes vary, line up the same inputs and their results. Keep both sides visible. A single changed value in a receipt, command output or cropped screen can say enough.
- Draw when position, distance, time or connections explain something hard to see in a few lines. Label each relationship where it happens. Keep shared parts in place and give the eye one path to follow. If a reader needs a legend or has to follow crossing arrows, try a simpler form.

Use the same names and values throughout. Use short labels and ordinary verbs. Name the function or setting when it helps someone locate the decision. Cut any sentence that repeats what the reader can see. Apply `unslop` and `technical-writing`.

Aim for **under 100 visible words** including labels and code. Stop as soon as the example explains the change. Spend more only on a distinct consequence or independent change. Keep secondary evidence in an optional `<details>` with a specific summary. Keep the full audit, review opinions and merge advice off the page.

## HTML for the artifact

The viewer blocks scripts, external files and links. Embed images as data URIs. Crop screenshots to the part that changed and keep labels readable at phone width.

Give SVG drawings an accessible name. For collision checks, wrap each shape and label in `g.node`. Use a direct child `rect`, `circle` or `path.shape` for the outline and `path.edge` for connectors.
