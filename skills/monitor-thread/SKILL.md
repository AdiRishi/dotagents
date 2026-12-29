---
name: monitor-thread
description: Follow a long-running T3 Code thread on a live progress page. Use when the user wants to monitor, watch, or keep up with another thread without interrupting it, or asks about a page this skill made.
---

# Monitor thread

Make a page that lets the user follow another thread without reading or interrupting it. The page shows whether the thread needs them, what it is doing, how far along it is, when it should finish, and what it decided on its own.

Two parts keep it current:

- **A local server** reads the thread every 30 seconds without a model. It keeps the thread's state, latest message and pull requests live, and it serves the page.
- **You** write the story: the plan, the work in progress, the history, and the time left. The server sends this thread a message when there is news worth writing up, so set no schedule or timer.

The monitored thread is read-only to you. Never message it, steer it, or change its files, branch or pull requests.

## Start

1. **Find the thread.** Use the id or link the user gave. Otherwise find it with `t3_thread_search`, and ask only when several running threads fit.
2. **Start the monitor from this thread.**

   ```sh
   node <this skill>/scripts/monitor.ts start <thread id>
   ```

   Add `--every <minutes>` when the user names a pace. The default is 10.

   It prints the page's address, everything the thread has said and shipped, and how to write the page.
3. **Read until you can explain the thread.** The printout holds the user's messages and how each run ended. Search the transcript it names for the plan, the decisions and the reasons behind them. When the thread keeps its plan or notes in files, read them and list their paths in `watch`, so later refreshes report what changed in them.
4. **Write the first story** as the printout describes. It is ready when every piece of work the thread has finished, is doing, or has planned is a job, and every open pull request belongs to one.
5. **Look at the page** in a browser, wide and at 600 pixels. Fix any text that is wrong, vague, or needs knowledge the user does not have.
6. **Show it.** In T3 Code, call `preview_open` with `target: { kind: "environment-port", port: 4747, path: "/<monitor>/" }`, so the page opens beside this thread. Elsewhere, give the user the address.

Then tell the user in a few sentences what the thread is doing, what it needs from them, and anything the page shows that the thread has not told them, such as a job that holds up most of the others.

## Refresh

A message that starts with "Refresh the progress page for" comes from the server. Run the `pull` command it gives and do what that prints. A refresh is two commands, `pull` and `update`, and one sentence of reply. Do the work yourself, without subagents.

Refreshes start with an empty context, so the page and its files are your memory. When the user asks for a lasting change to how the page is written, add it to `notes`.

The server sends a refresh when a run ends, the user speaks to the thread, or a pull request opens or closes. They come no closer together than the monitor's `--every` minutes, and three times that when there is only progress talk. It sends one at once when the thread stops or needs the user. An idle thread costs nothing, and refreshes resume by themselves when it starts again. Settling this thread holds refreshes until it is unsettled, and archiving it stops the monitor.

## Answer and adjust

| The user says | Do this |
|---|---|
| "What is this agent doing?", "Why is the estimate so long?" | Run `pull`, find the answer in the page and the transcript, and answer it here. If the page should have told them, fix the page too. |
| "Update it" | Run `pull`, then `update`. |
| "Every 5 minutes" | `monitor.ts start <thread id> --every 5` |
| "Stop" | `monitor.ts stop <monitor>`. This stops the page's updates and leaves the thread running, so say so. |
| "Start again" | `monitor.ts start <thread id>`, then write up what the page missed. |
| "Which threads am I monitoring?" | `monitor.ts list` |
| "Give me a copy I can share" | Save the page's address with `curl`. The file works by itself. |

## Limits

- The script reads threads on this machine. For a thread on another machine, ask the user to start the monitor from a thread there.
- The page describes private work, and only this machine can open it. Publish a copy only when the user asks.
- The server ends when the machine restarts. Run `start` again to resume. The page keeps everything it had.
- When a command fails, the reason is in its output or in `~/.local/state/monitor-thread/server.log`.
