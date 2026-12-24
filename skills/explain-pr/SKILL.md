---
name: explain-pr
description: Use after opening a PR with several connected ideas, or when asked to explain a PR visually.
---

# Explain PR

Make one page that lets an engineer understand a change without opening the diff. It reads like a **walkthrough** from the colleague who knows the change best: what it is for, the few ideas it is made of, how those ideas connect, and what is different for everything around them.

The page explains and leaves judgement to the reader. It has no findings, scores, review checklist, or advice about merging.

The page is finished when someone who has read only the page can say why the change exists, draw its main picture from memory, and name what else in the system behaves differently.

## Who does what

Two agents make the page, because each knows something the other cannot.

- The **author** wrote the change or is handling the PR. It knows why, from the user's request and the decisions along the way.
- The **explainer** is a fresh subagent on the author's own model. It knows only what the code says, so it meets the change the way a reader will.

As the author, start the explainer with the full path of this file and this brief:

```
Follow Explain in <path to this SKILL.md>. You are the explainer.
Repo: <absolute path>   PR: <url>   Base: <sha>   Head: <full sha>
Why: <the user's request in their words, minus anything private>
Decided: <each choice a reader would question, what was rejected, and the reason>
Return: the path of the built page, and every place where the code and this brief disagree.
```

For a PR that someone else wrote, or when you cannot start a subagent, do both parts yourself and leave out what you do not know. Continue at [Accept and publish](#accept-and-publish) when the page comes back.

## Explain

### 1. Learn what changed

Read the diff, then read the files around it at the base commit and at the head. The base matters as much as the head: a reader cannot see what a change does until they see what happened before it.

Treat the PR description, commit messages, and brief as claims. They establish why. Only the code establishes what happens. Check a measurement against the run or log it cites, and check that both sides did the same work. Explain the change as of its head commit, and leave out what happened to it later.

Trace one real case through the old code and then the new, such as one request, one record, or one failure. This is where you find the effects nobody wrote down, which are often the most useful thing on the page.

When the code contradicts the description or the brief, the page says what the code does, in a neutral sentence. The contradiction itself goes in your report to the author.

Done when, for every behaviour the diff changes, you can say what happened before, what happens now, and who or what notices.

### 2. Find the intents

An **intent** is one thing the change sets out to make true, such as "a seat is held before the card is charged". State it as a sentence about how the system behaves. File, package, and layer names describe where work happened, so they are not intents.

Something done only so that another intent could work belongs inside that intent. A dependency upgraded to get a faster checker is part of "CI checks types faster".

Most changes have one to four intents and none has more than five. A change with one intent needs no letters or key. When intents do not serve one larger purpose, say so in the opening: "this does two unrelated things" is a real explanation.

Done when every changed file serves an intent or belongs in the footer as mechanical work, and you can say in one sentence how the intents depend on each other.

### 3. Find the picture

Before you write prose, find the one picture that would make the change obvious if the reader saw nothing else. Take it from the purpose of the change, because that is what the reader came for. The picture of a speedup is time. The picture of a bug fix is the failure, before and after. The picture of a redesign is the parts and how they connect. Show the old state's problem, so the reader sees why the change was needed before you tell them.

| What the reader needs to see | Pattern |
|---|---|
| Which parts exist and how they reach each other | Map |
| Who does what, in what order, or a race between them | Sequence |
| What a thing can become, and how | States |
| Which of many things are affected | Tiles |
| What a person reads, clicks, or prints | Screen |
| When things happen, and which fall inside a window | Timeline |
| How long something takes, or how much it uses | Bars |
| How scattered cases became uniform | Ledger |
| How a decision with several branches is made | Pseudocode |

Read [`references/patterns.html`](references/patterns.html) for the markup of each. Combine them, and draw something new when none of them fits.

Then choose a figure for each intent that needs one. A figure earns its place by showing what would take a paragraph to say. Two or three sentences are enough for a simple intent.

### 4. Write the page

Write the contents of `<main>` as an HTML file outside the repository. The build script adds the rest of the document and the styles. Use this order:

1. **Headline.** One sentence that says what is now true, in words a newcomer to this code understands.
2. **Opening.** Two to four sentences: the part of the system involved, what was wrong or missing, and what this change does about it.
3. **The picture**, with a key that names each intent in one line. An intent that has no place in the picture still gets its line.
4. **One section per intent.** The behaviour first, then its figure, then how it works, then the proof.
5. **The rest of the system.** At most five effects outside the intents, chosen by who would be caught out: users, operators, other modules, deployment, data. Say what is lost in anything destructive, and name one thing a reader would expect to have changed that has not. Smaller effects go in your report to the author.
6. **Footer.** The commit explained, what you read, what is made up, and what you left out.

Give each intent one **pen** and keep it for that intent everywhere: the picture, its section, its figures, and its marked code. Leave parts the change did not touch grey. Colour then always answers "which idea is this?".

Write for a senior engineer who has never opened this part of the code:

- Name things for what they do, and give the code's name once: "a seat set aside while its buyer pays, which the code calls a hold". Then use one of the two throughout, and never one word for two things. An "app" that is sometimes a server and sometimes a screen loses the reader.
- The picture comes before the sections that explain it, so its labels use only words the opening has explained.
- Use one concrete case with real-looking values, such as "seat 14C" and "10 minutes", and keep its numbers the same in every figure.
- When there was an obvious simpler way, say what it was and why it does not work here.
- Show code only as proof of a claim or when its wording is the point. Cut it to the lines that decide the matter. Say in the footer if you simplified it.
- Put reasons where they come from: "ADR 12 says", "the PR says". Wrap a reason you worked out yourself in `<span class="inferred">`. Leave out a reason you can neither cite nor infer from the code.
- Apply `unslop`, and `technical-writing` for sentence style.

Keep the prose to about 400 words for one intent and 200 for each one after it, and never over 900. The build prints the count. Cut until nothing repeats the picture in words.

### 5. Build and look

```sh
node <this skill>/scripts/build.ts <body.html> --title "How this PR works" --out <dir>
```

The build wraps the page, rejects what GitHub's viewer blocks, reports text and arrows that collide, and takes a screenshot of every state and every part of the page. The viewer runs no scripts, loads nothing remote, and opens no links, so everything the reader needs is in the page.

Fix every fault, then read every screenshot and check each for these:

- Does the picture make sense with the prose covered?
- Does switching states show the difference at a glance?
- Is every grey part untouched by the change, and every pen the right intent?
- Do the figures, the prose, and the code agree with each other?

Then check each factual sentence, number, and quoted phrase against the code at the head or base commit. Correct or cut any you cannot point to.

Done when the build passes, the screenshots pass, and every claim has a source.

## Accept and publish

As the author, check that the reasons match what the user asked for. Settle each disagreement the explainer reported by reading the code. When the code is what is wrong, tell the user before you publish.

Then, if you can start subagents, test the page on a **stranger**, a fresh one that gets only the built page and its screenshots:

```
Read only <page.html> and the images beside it. Answer from them alone, and say where the page does not tell you.
1. Why does this change exist?
2. How did the system behave before, and how does it now?
3. <a specific case the change affects>: what happens, before and now?
4. What could catch out someone who uses, deploys, or extends this?
Then quote every sentence you read twice, every term used before it was explained, and everything that seems to contradict something else.
```

Fix wrong answers and contradictions, then the terms and sentences that cost the reader most. Leave out questions a reader of this PR would not ask. One round is enough.

Everyone who can see the PR can read the page, so remove secrets, customer data, and private remarks.

```sh
gh extension install github/gh-pr-artifact   # once per machine
gh pr-artifact publish <pr url> "<out>/page.html#How this PR works" --commit <full head sha>
```

Add a line to the PR description after its opening: `The Artifacts tab has a visual walkthrough of this change.` The description must still stand alone, because the tab is a preview that each reader has to turn on.

If publishing fails, give the user the path of `page.html` and the error.

## After more commits

GitHub hides a page from the default list once the PR has a newer head. Update it once, when the review has settled:

- **Behaviour or structure changed:** correct the page, build it, and publish it again under the same name.
- **Neither changed:** point the page at the new head with `gh pr-artifact edit <pr url> "How this PR works" --commit <full head sha>`.
