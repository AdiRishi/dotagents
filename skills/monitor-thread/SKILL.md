---
name: monitor-thread
description: Follows a long-running T3 Code thread on a live local web page that shows its plan, progress, finish time, decisions, and what it needs from the user. Use when the user wants to monitor, watch, track, or keep up with another thread or agent, has lost track of what one is doing, or wants its status without interrupting it. Also use for questions about a page this skill made, and for messages that start with "Refresh the progress page for". For one pull request, use babysit-pr instead.
compatibility: Requires T3 Code with its t3 CLI, on the machine that runs the thread, and Node.js 24.2 or later. Uses gh for pull request times and git for commits when they are available.
---

# Monitor thread

Make a page that lets the user follow another thread without reading or interrupting it.

Two parts keep it current:

- **A local server** reads the thread every 30 seconds without a model. It keeps the thread's state, latest message and pull requests live, and it serves the page.
- **You** write the story: the plan, the work in progress, the history, and the time left. The server sends this thread a message when there is news worth writing up, so set no schedule or timer.

The monitored thread is read-only to you. Never message it, steer it, or change its files, branch or pull requests.

## Available scripts

- **`scripts/monitor.ts`** starts, reads, updates, stops and lists monitors. Run `node scripts/monitor.ts --help` for every command, option and exit code.

It starts the server, `scripts/server.ts`, by itself.

## Start

- [ ] **1. Find the thread.** Use the id or link the user gave. Otherwise find it with `t3_thread_search`, and ask only when several running threads fit.
- [ ] **2. Start the monitor from this thread.** Add `--every <minutes>` when the user names a pace. The default is 10.

  ```bash
  node scripts/monitor.ts start <thread id>
  ```

  It prints the page's address, a digest of the thread, and the paths of the full transcript and pull request list.
- [ ] **3. Read until you can explain the thread.** The digest holds the newest part of a long thread. Search the transcript for the plan, the decisions and the reasons behind them. When the thread keeps its plan or notes in files, read them and list their paths in `watch`, so later refreshes report what changed in them.
- [ ] **4. Write the first story.** Read [`references/writing.md`](references/writing.md) first. It has the update format and the rules for jobs, times and wording. The story is ready when every piece of work the thread has finished, is doing, or has planned is a job, and every open pull request belongs to one.

  ```bash
  node scripts/monitor.ts update <monitor> < update.json
  ```

  A rejected update changes nothing and names every problem. Fix them and send it again.
- [ ] **5. Look at the page** in a browser, wide and at 600 pixels. Fix any text that is wrong, vague, or needs knowledge the user does not have.
- [ ] **6. Show it.** In T3 Code, call `preview_open` with `target: { kind: "environment-port", port: 4747, path: "/<monitor>/" }`, so the page opens beside this thread. Elsewhere, give the user the address.

Then tell the user in a few sentences what the thread is doing, what it needs from them, and anything the page shows that the thread has not told them, such as a job that holds up most of the others.

## Refresh

A message that starts with "Refresh the progress page for" comes from the server. Do these yourself, without subagents:

1. Run the `pull` command it gives, and read `references/writing.md` if it is not in your context.
2. Send one `update` with what changed. Send `{}` when nothing on the page would change.
3. Reply with one sentence that says what changed, or "Nothing new". Lead with it if the thread needs the user.

Refreshes start with an empty context, so the page and its files are your memory. When the user asks for a lasting change to how the page is written, add it to `notes`.

## Answer and adjust

| The user says | Do this |
|---|---|
| "What is this agent doing?", "Why is the estimate so long?" | Run `pull`, find the answer in the page and the transcript, and answer it here. If the page should have told them, fix the page too. |
| "Update it" | Run `pull`, then `update`. |
| "Every 5 minutes" | `start <thread id> --every 5` |
| "Stop" | `stop <monitor>`. This stops the page's updates and leaves the thread running, so say so. |
| "Start again" | `start <thread id>`, then write up what the page missed. |
| "Give me a copy I can share" | Save the page's address with `curl`. The file works by itself. |

## Gotchas

- **A refresh comes only when there is news.** News is a finished run, a message from the user, or a pull request that opened or closed. Refreshes come no closer together than `--every`, and three times that when there is only progress talk. A stop or a question comes through within minutes. A quiet spell is not a fault.
- **An idle thread costs nothing.** Refreshes resume by themselves when it starts again, so never stop a monitor only because its thread stopped.
- **Settling this thread holds its refreshes** until it is unsettled. Archiving it stops the monitor.
- **A restart of the machine ends the server.** Run `start` again. The page keeps everything it had.
- **The script reads threads on this machine only.** For a thread on another machine, ask the user to start the monitor from a thread there.
- **The page describes private work,** and only this machine can open it. Publish a copy only when the user asks.
- **When a command fails,** the reason is in its output or in `~/.local/state/monitor-thread/server.log`.
