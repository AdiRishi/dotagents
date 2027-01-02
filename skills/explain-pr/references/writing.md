# Design a visual explanation

## Find the idea behind the diff

Read the changeset, commits and tests, then trace the code at the merge base and head. In a large diff, find the shared decision that many callers now make differently. A single symptom can lead to a system-wide change.

- Find the assumption that broke. What did the old code know at the moment it decided? What information did it lose or never receive?
- Check earlier work when the user asks about it or a safeguard already exists. Read the old check. Show a case where it gives the right answer to the wrong question.
- Follow the decisive value or responsibility through the new code. Who captures it, who receives it, who acts on it? What would still fail if you removed one part?
- Find the limits. Check unchanged behavior, exceptions, old clients and rollout. For a refactor, trace a future maintenance task and identify what callers still own.

Keep a source for each claim. Use recorded decisions for intent. Label inferences, pseudocode and illustrative values. Distinguish tracing code from running it. Compare measurements only for equivalent work. Report discrepancies to the author.

## Sketch before writing HTML

Write the idea in one sentence. Then list the questions a skeptical reader will ask, including the user's own questions. Put them in the order the reader needs their answers. These are planning notes, not page headings.

Sketch two genuinely different ways to reveal the hard part. Try showing **where a value came from** in one and **what the system would do without it** in the other. Choose the one that makes the explanation easiest to see.

For a broad PR, build a short sequence of connected visuals. Open with the purpose of the PR. Show the failure or missing capability. Show the design change and what it means for the rest of the system. A small change may need just one annotated snippet. Delete any panel whose removal leaves every question answered.

## Make the mechanism visible

Use the subject itself. A booking calendar can show double-booking. A receipt can show rounding. A file tree can show who now owns a policy. Let the reader see the effect before they have to learn internal vocabulary.

| What would settle the question? | Ways to show it |
| --- | --- |
| When the result diverges | Align event lanes on a clock. Shade the race window. Move one event and show the new outcome. |
| What a guard misses | Run one request past the old checks. Show the exact value each compares and the first check that can stop it. |
| How the pieces connect | Draw the old and new paths with shared parts in the same positions. Label each edge with the data or action it carries. |
| How a value survives several layers | Trace the same highlighted value through a screen, a request payload and a write condition. Keep the real identifiers. |
| How an algorithm works | Step through one input. Align the deciding lines with the changing queue, stack, tree or output. |
| Which cases differ | Use a state diagram, decision matrix, overlaid intervals or several miniature views of the same object. Show a boundary case. |
| What got faster or smaller | Draw a waterfall, scaled bars or the work eliminated. Keep the units, scale and workload visible. |

Combine forms freely. For example, put a short code excerpt under the diagram it explains. A screenshot shows what someone sees. Show the operation that produced it too.

## Edit for a reader who skims

- Give each visual a conclusion as its heading. Prefer "Only the latest search can replace results" to "Which search wins?" Use one or two short sentences to explain the cause or consequence the drawing cannot show. If the reader needs a paragraph to decode the picture, redraw it.
- Keep the same people, values, positions and color meanings across the page. Label changes directly. Use color as a second cue.
- Carry one example as far as it explains the design. Add a contrasting case when it rules out a plausible misunderstanding. Group repeated applications of a rule. Give unrelated changes separate explanations.
- Keep before and after visible together. Use interaction to explore a variable. The default view must explain the point on its own.
- Keep exceptions that change the conclusion beside the claim. Put secondary evidence, source locations and rollout instructions in named `<details>`. Avoid a tour of each caller. For example, eight callers adopting one rule need one dependency diagram. Put the full list behind a disclosure only if it helps someone verify a claim. Apply `unslop` and `technical-writing`.

## Build for the viewer

Use semantic HTML, CSS grid, inline SVG and cropped images embedded as data URIs. The viewer blocks scripts, external resources and links. Add local styles for this PR. The supplied CSS includes `.pair`, `.before`, `.after`, `dl.trace`, `fieldset.switch` and light and dark colors.

Use a labeled radio group with one option checked, or a checkbox, and CSS `:checked` or `:has()`. Use unique names per group. The builder tries one control at a time with details open. Check combinations yourself if controls interact.

Give informative SVGs an accessible name. For collision checks, wrap each shape and label in `g.node`. Use a direct child `rect`, `circle` or `path.shape` for the outline and `.edge` on connector paths, lines or polylines. Prefer HTML for long labels that need to wrap.
