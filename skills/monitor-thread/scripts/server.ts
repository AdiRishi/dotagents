// Serves every monitor's page, keeps its facts current, and wakes the agent that writes it when there is news.
// It is the only process that reads or writes the files under `home`.
import { createHash } from "node:crypto";
import {
	appendFileSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { brief, describePullRequest, type News, type StampedMessage } from "./brief.ts";
import {
	applyUpdate,
	emptyStory,
	type Facts,
	maxFailures,
	shouldRefresh,
	type Story,
	type ThreadState,
	UpdateError,
	view,
	withSince,
} from "./model.ts";
import { isBusy, type Message, readCommits, readPullRequests, readThread, sendMessage, threadState } from "./sources.ts";

export const home = process.env.MONITOR_THREAD_HOME ?? join(homedir(), ".local/state/monitor-thread");
export const port = Number(process.env.MONITOR_THREAD_PORT ?? 4747);

/** How often a working thread is read. Tests shorten it. */
const tick = Number(process.env.MONITOR_THREAD_TICK_MS ?? 30_000);

const asset = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const parts = ["scripts/server.ts", "scripts/model.ts", "scripts/brief.ts", "scripts/sources.ts", "assets/page.html"];
export const version = `monitor-thread ${createHash("sha1")
	.update(parts.map((path) => readFileSync(asset(path), "utf8")).join())
	.digest("hex")}`;

interface Config {
	threadId: string;
	/** The thread whose agent writes the page. */
	reportTo?: string;
	/** Minimum minutes between routine refreshes. */
	every: number;
	on: boolean;
	startedAt: string;
	stoppedAt?: string;
	updatedAt?: string;
	sentAt?: string;
	/** Refreshes in a row that led to no update. */
	failures: number;
	problem?: string;
}

/** How much of the thread the page already covers. */
interface Cursor {
	messages: number;
	prs: Record<string, string>;
	state: ThreadState;
	since: string;
	files: Record<string, string[]>;
}

const load = <T>(path: string, fallback: T): T => (existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : fallback);

/** Writes beside the file and renames, so a crash leaves the old copy whole. */
function save(path: string, value: unknown) {
	writeFileSync(`${path}.new`, typeof value === "string" ? value : JSON.stringify(value));
	renameSync(`${path}.new`, path);
}

const short = (time: number) => new Date(time).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" });

const refreshPrefix = "Refresh the progress page for";
const runNumber = (runId: string) => runId.split(":").at(-1) ?? "";

class Monitor {
	readonly id: string;
	readonly #folder: string;
	#config: Config;
	#story: Story;
	#facts: Facts | undefined;
	#messages: StampedMessage[];
	#cursor: Cursor;
	#pulled: Cursor | undefined;
	#githubProblems: string[] = [];
	#timer: NodeJS.Timeout | undefined;
	#turn: Promise<unknown> = Promise.resolve();

	constructor(id: string, config?: Config) {
		this.id = id;
		this.#folder = join(home, id);
		mkdirSync(this.#folder, { recursive: true });
		this.#config = config ?? JSON.parse(readFileSync(this.#path("config.json"), "utf8"));
		this.#story = load(this.#path("story.json"), emptyStory);
		this.#facts = load(this.#path("facts.json"), undefined);
		this.#messages = this.#loadMessages();
		this.#cursor = load(this.#path("cursor.json"), { messages: 0, prs: {}, state: "working", since: "", files: {} });
		if (this.#config.on) this.#schedule(0);
	}

	#path(name: string) {
		return join(this.#folder, name);
	}

	/** The file only grows. A message that was still being written when first read has a later, fuller line. */
	#loadMessages(): StampedMessage[] {
		const path = this.#path("messages.jsonl");
		if (!existsSync(path)) return [];
		const messages: StampedMessage[] = [];
		for (const line of readFileSync(path, "utf8").split("\n")) {
			if (line === "") continue;
			const message: StampedMessage = JSON.parse(line);
			messages[message.number - 1] = message;
		}
		return messages;
	}

	get isOn() {
		return this.#config.on;
	}

	get summary() {
		return {
			monitor: this.id,
			title: this.title,
			threadId: this.#config.threadId,
			state: this.#facts?.state,
			updates: this.#config.on,
			everyMinutes: this.#config.every,
			page: `http://localhost:${port}/${this.id}/`,
		};
	}

	get title() {
		return this.#facts?.title ?? "Thread";
	}

	/** Runs one piece of work at a time, so a pull never sees half a tick. */
	#inTurn<T>(work: () => Promise<T>): Promise<T> {
		const result = this.#turn.then(work);
		this.#turn = result.catch(() => {});
		return result;
	}

	#schedule(delay: number) {
		clearTimeout(this.#timer);
		this.#timer = setTimeout(async () => {
			try {
				await this.#inTurn(async () => {
					await this.#observe();
					await this.#refreshIfDue();
				});
			} catch (error) {
				console.error(new Date().toISOString(), this.id, error);
			}
			if (this.#config.on) this.#schedule(this.#facts?.state === "working" ? tick : 2 * tick);
		}, delay);
	}

	#saveConfig() {
		save(this.#path("config.json"), this.#config);
	}

	async #observe() {
		const now = new Date().toISOString();
		const before = this.#facts;
		let seen: Awaited<ReturnType<typeof readThread>>;
		try {
			seen = await readThread(this.#config.threadId, before === undefined ? 100_000 : 80);
			if (before !== undefined && !this.#append(seen, now)) {
				seen = await readThread(this.#config.threadId, 100_000);
				this.#append(seen, now, true);
			}
		} catch (error) {
			if (before === undefined) throw error;
			this.#facts = { ...before, state: "unreachable" };
			return;
		}
		const { thread } = seen;
		if (before === undefined) this.#append(seen, undefined, true);

		const state = threadState(thread);
		const stops = [...(before?.stops ?? [])];
		const open = stops.at(-1);
		if (state === "working" && open !== undefined && open.to === undefined) {
			// Pauses this short are the gaps between runs, not a stop.
			if (Date.parse(now) - Date.parse(open.from) < 120_000) stops.pop();
			else stops[stops.length - 1] = { from: open.from, to: now };
		} else if (state !== "working" && (open === undefined || open.to !== undefined))
			stops.push({ from: before === undefined ? thread.updatedAt : now });

		const recorded = this.#recordedState;
		const { prs, problems } = await readPullRequests(thread, before?.prs ?? {});
		this.#githubProblems = problems;
		const latest = this.#messages.findLast(({ from }) => from === "thread");
		this.#facts = {
			threadId: thread.threadId,
			title: thread.title,
			link: thread.link,
			createdAt: thread.createdAt,
			state,
			status: thread.status,
			since: before === undefined ? thread.updatedAt : recorded === state ? before.since : now,
			sinceIsKnown: before !== undefined && (before.sinceIsKnown || recorded !== state),
			stops,
			prs,
			commits: Object.keys(prs).length === 0 ? await readCommits(thread) : [],
			...(latest === undefined
				? {}
				: { latest: { text: latest.text.slice(0, 600), ...(latest.at === undefined ? {} : { at: latest.at }) } }),
		};
		save(this.#path("facts.json"), this.#facts);
	}

	/** The last state the thread was really in, which an unreachable T3 Code does not change. */
	get #recordedState(): ThreadState | undefined {
		return load<Facts | undefined>(this.#path("facts.json"), undefined)?.state;
	}

	/** Adds the messages after the last known one. Returns false when the known ones have scrolled out of reach. */
	#append({ thread, messages: all }: Awaited<ReturnType<typeof readThread>>, at: string | undefined, isWhole = false): boolean {
		const messages = all.filter(({ text }) => text !== "");
		const [previous, last] = [this.#messages.at(-2), this.#messages.at(-1)];
		// A message can still be growing when it is first read, so its opening has to be enough to recognise it.
		const matches = (message: Message | undefined, known: StampedMessage | undefined) =>
			message === undefined ||
			known === undefined ||
			(runNumber(message.runId) === known.run && message.text.startsWith(known.text.slice(0, 80)));
		const index =
			last === undefined
				? -1
				: messages.findLastIndex((message, at) => matches(message, last) && matches(messages[at - 1], previous));
		if (last !== undefined && index === -1 && !isWhole) return false;

		const known = messages[index];
		const hasGrown = last !== undefined && known !== undefined && known.text !== last.text;
		if (hasGrown) last.text = known.text;
		const firstChanged = this.#messages.length - (hasGrown ? 1 : 0);
		const fresh = messages.slice(index === -1 ? Math.min(this.#messages.length, messages.length) : index + 1);
		for (const message of fresh)
			this.#messages.push({
				number: this.#messages.length + 1,
				...(at === undefined ? {} : { at }),
				from:
					message.role === "assistant"
						? "thread"
						: message.createdBy === "user"
							? "user"
							: message.senderThreadId === null
								? "automatic"
								: "subagent",
				closing: false,
				run: runNumber(message.runId),
				text: message.text,
			});

		const running = thread.activeRunId === null ? undefined : runNumber(thread.activeRunId);
		const closed = new Set<string>();
		for (const message of this.#messages.toReversed()) {
			if (message.from !== "thread") continue;
			message.closing = !closed.has(message.run) && message.run !== running;
			closed.add(message.run);
		}
		const changed = this.#messages.slice(firstChanged).map((message) => `${JSON.stringify(message)}\n`);
		if (changed.length > 0) appendFileSync(this.#path("messages.jsonl"), changed.join(""));
		return true;
	}

	get #changedPullRequests() {
		return Object.entries(this.#facts?.prs ?? {}).filter(([key, { state }]) => this.#cursor.prs[key] !== state);
	}

	async #refreshIfDue() {
		const { reportTo, every, updatedAt, sentAt, failures, startedAt } = this.#config;
		const facts = this.#facts;
		if (reportTo === undefined || facts === undefined || this.#story.headline === "") return;
		const news = this.#messages.slice(this.#cursor.messages);
		const isDue = shouldRefresh({
			now: Date.now(),
			every,
			updatedAt: Date.parse(updatedAt ?? startedAt),
			sentAt: sentAt === undefined ? 0 : Date.parse(sentAt),
			failures,
			state: facts.state,
			stateSince: Date.parse(facts.since),
			stateAtUpdate: this.#cursor.state,
			isNewState: facts.state !== this.#cursor.state || facts.since !== this.#cursor.since,
			notable: news.filter(({ from, closing }) => from === "user" || closing).length + this.#changedPullRequests.length,
			messages: news.length,
		});
		if (!isDue) return;

		let reader: Awaited<ReturnType<typeof readThread>>;
		try {
			reader = await readThread(reportTo, 60);
		} catch (error) {
			return this.#hold("Updates are on hold because the thread that writes this page can’t be read.", error);
		}
		const { thread, messages } = reader;
		if (thread.archived) return this.#halt("The thread that writes this page was archived.");
		if (thread.settled) return this.#hold("Updates are on hold because the thread that writes this page is settled.");
		// A message to a thread with an open question would become its answer.
		if (thread.pendingRequestCount > 0)
			return this.#hold("Updates are on hold until you answer the question in the thread that writes this page.");
		if (isBusy(thread)) return;

		const isUnanswered = sentAt !== undefined && Date.parse(sentAt) > Date.parse(updatedAt ?? startedAt);
		this.#config.failures = isUnanswered ? failures + 1 : 0;
		if (this.#config.failures >= maxFailures)
			return this.#hold(`${maxFailures} refreshes in a row led to no update, so updates have stopped. Ask the thread that writes this page to start again.`);

		const lastRefresh = messages.findLastIndex((m) => m.createdBy !== "user" && m.text.startsWith(refreshPrefix));
		const userSpoke = messages.slice(lastRefresh + 1).some((m) => m.createdBy === "user");
		const script = asset("scripts/monitor.ts");
		await sendMessage(
			reportTo,
			`${refreshPrefix} "${facts.title}". Run \`node ${script} pull ${this.id}\` and follow "Refresh" in ${asset("SKILL.md")}. This message is automatic. The page's server sends one when the thread has news.`,
			!userSpoke,
		);
		this.#config.sentAt = new Date().toISOString();
		delete this.#config.problem;
		this.#saveConfig();
	}

	/** Leaves a refresh for later, and says why on the page. */
	#hold(problem: string, error?: unknown) {
		if (this.#config.problem !== problem) console.error(new Date().toISOString(), this.id, problem, error ?? "");
		this.#config.problem = problem;
		this.#saveConfig();
	}

	#halt(problem?: string) {
		this.#config.on = false;
		this.#config.stoppedAt = new Date().toISOString();
		if (problem === undefined) delete this.#config.problem;
		else this.#config.problem = problem;
		clearTimeout(this.#timer);
		this.#saveConfig();
	}

	start(reportTo: string | undefined, every: number | undefined) {
		this.#config.on = true;
		this.#config.failures = 0;
		if (reportTo !== undefined) this.#config.reportTo = reportTo;
		if (every !== undefined) this.#config.every = every;
		delete this.#config.stoppedAt;
		delete this.#config.problem;
		this.#saveConfig();
		return this.pull();
	}

	stop() {
		return this.#inTurn(async () => {
			this.#halt();
			return `Updates have stopped. The page stays at http://localhost:${port}/${this.id}/`;
		});
	}

	pull() {
		return this.#inTurn(async () => {
			await this.#observe();
			const facts = this.#facts;
			if (facts === undefined) throw new Error("The thread has not been read yet.");
			if (this.#config.on) this.#schedule(tick);

			const transcript = this.#messages.map(
				({ number, from, run, at, text }) => `### ${number}, ${from}, run ${run}${at === undefined ? "" : `, ${at}`}\n\n${text}\n`,
			);
			save(this.#path("transcript.md"), transcript.join("\n"));
			save(this.#path("pull-requests.md"), Object.values(facts.prs).map(describePullRequest).join("\n"));

			const files = this.#story.watch.flatMap(notesIn);
			const contents = Object.fromEntries(files.map((path) => [path, readFileSync(path, "utf8").split("\n")]));
			this.#pulled = {
				messages: this.#messages.length,
				prs: Object.fromEntries(Object.entries(facts.prs).map(([key, { state }]) => [key, state])),
				state: facts.state === "unreachable" ? this.#cursor.state : facts.state,
				since: facts.since,
				files: contents,
			};
			const news: News = {
				messages: this.#messages.slice(this.#cursor.messages),
				pullRequests:
					this.#cursor.messages === 0
						? []
						: this.#changedPullRequests.map(([, pr]) => `#${pr.number} ${pr.title ?? ""} is ${pr.state}${pr.merged === undefined ? "" : `, merged ${pr.merged}`}`),
				files: Object.entries(contents).flatMap(([path, lines]) => {
					const known = new Set(this.#cursor.files[path]);
					const added = lines.filter((line) => line.trim() !== "" && !known.has(line));
					return added.length > 0 ? [{ path, added }] : [];
				}),
				problems: [
					...this.#githubProblems,
					...this.#story.watch.filter((path) => !existsSync(path)).map((path) => `The watched path ${path} is gone. Set watch again without it.`),
					...(facts.state === "unreachable" ? ["T3 Code did not answer, so this may be out of date."] : []),
					...(this.#config.reportTo === undefined ? ["This monitor was not started from a T3 Code thread, so nothing will refresh the story by itself."] : []),
				],
			};
			return brief({
				story: this.#story,
				facts,
				news,
				page: `http://localhost:${port}/${this.id}/`,
				transcript: this.#path("transcript.md"),
				pullRequests: this.#path("pull-requests.md"),
				guide: asset("references/writing.md"),
				command: `node ${asset("scripts/monitor.ts")} update ${this.id}`,
				every: this.#config.every,
				now: new Date(),
			});
		});
	}

	update(input: unknown) {
		return this.#inTurn(async () => {
			let facts = this.#facts;
			if (facts === undefined) throw new Error("Run start or pull first.");
			const now = new Date();
			this.#story = applyUpdate(this.#story, input, facts, now);
			save(this.#path("story.json"), this.#story);
			facts = withSince(facts, this.#story.since);
			this.#facts = facts;
			save(this.#path("facts.json"), facts);
			if (this.#pulled !== undefined) {
				this.#cursor = { ...this.#pulled, since: facts.since };
				this.#pulled = undefined;
				save(this.#path("cursor.json"), this.#cursor);
			}
			this.#config.updatedAt = now.toISOString();
			this.#config.failures = 0;
			delete this.#config.problem;
			this.#saveConfig();

			const { jobs, finish, unknown } = view(this.#story, facts, { on: true }, now);
			const claimed = new Set(Object.values(this.#story.jobs).flatMap(({ prs }) => prs));
			const unsorted = Object.entries(facts.prs).filter(([key, { state }]) => state !== "closed" && !claimed.has(key));
			return [
				`The page is updated. ${jobs.filter(({ status }) => status === "done").length} of ${jobs.length} jobs are done.`,
				finish === undefined ? "" : `Likely finish ${short(finish.mid)}, between ${short(finish.lo)} and ${short(finish.hi)}, local time.`,
				unknown.length > 0 && this.#story.plan === "fixed" ? `No finish time is shown until these jobs have \`left\`: ${unknown.join(", ")}.` : "",
				unsorted.length > 0 ? `These pull requests belong to no job: ${unsorted.map(([, { number }]) => `#${number}`).join(", ")}.` : "",
			]
				.filter((line) => line !== "")
				.join("\n");
		});
	}

	get view() {
		const facts = this.#facts;
		if (facts === undefined) return undefined;
		const { on, updatedAt, stoppedAt, problem } = this.#config;
		return view(
			this.#story,
			facts,
			{
				on,
				...(updatedAt === undefined ? {} : { at: updatedAt }),
				...(stoppedAt === undefined ? {} : { stoppedAt }),
				...(problem === undefined ? {} : { problem }),
			},
			new Date(),
		);
	}
}

/** A watched path is one file, or a folder of Markdown notes. */
function notesIn(path: string): string[] {
	if (!existsSync(path)) return [];
	if (!statSync(path).isDirectory()) return [path];
	return readdirSync(path, { recursive: true, encoding: "utf8" })
		.filter((name) => name.endsWith(".md"))
		.map((name) => join(path, name));
}

function serve() {
	const monitors = new Map<string, Monitor>();
	mkdirSync(home, { recursive: true });
	for (const id of readdirSync(home)) if (existsSync(join(home, id, "config.json"))) monitors.set(id, new Monitor(id));
	let lastRequest = Date.now();

	const start = async (body: unknown) => {
		const { threadId, reportTo, every } = body as { threadId: string; reportTo?: string; every?: number | null };
		if (every !== undefined && !(typeof every === "number" && every >= 1)) throw new UpdateError("--every must be 1 minute or more");
		if (threadId === reportTo) throw new UpdateError("A thread cannot monitor itself. Start the monitor from another thread.");
		const id = /^[0-9a-f]{8}-/.test(threadId) ? threadId.slice(0, 8) : createHash("sha1").update(threadId).digest("hex").slice(0, 8);
		const monitor =
			monitors.get(id) ?? new Monitor(id, { threadId, every: 10, on: false, startedAt: new Date().toISOString(), failures: 0 });
		monitors.set(id, monitor);
		try {
			return await monitor.start(reportTo, every);
		} catch (error) {
			if (monitor.view === undefined) {
				await monitor.stop();
				monitors.delete(id);
				rmSync(join(home, id), { recursive: true });
			}
			throw error;
		}
	};

	const act = async (request: IncomingMessage, id: string, action: string): Promise<string> => {
		const body: unknown = JSON.parse(await text(request));
		if (id === "quit") {
			setTimeout(() => process.exit(), 50);
			return "bye";
		}
		if (id === "start") return start(body);
		if (id === "list") return JSON.stringify([...monitors.values()].map(({ summary }) => summary), null, 2);
		const monitor = monitors.get(id);
		if (monitor === undefined) throw new UpdateError(`There is no monitor ${id}. Run list to see them.`);
		if (action === "pull") return monitor.pull();
		if (action === "update") return monitor.update(body);
		if (action === "stop") return monitor.stop();
		throw new UpdateError(`${action} is not a command`);
	};

	const server = createServer(async (request, response) => {
		const send = (status: number, type: string, body: string) =>
			response.writeHead(status, { "content-type": `${type}; charset=utf-8`, "cache-control": "no-store" }).end(body);
		const [, id = "", rest] = new URL(request.url ?? "/", "http://localhost").pathname.split("/");
		if (request.method === "POST") {
			// Browsers always name the page a request comes from, and no page may change a monitor.
			if (request.headers.origin !== undefined) return send(403, "text/plain", "Commands come from the monitor script.");
			try {
				return send(200, "text/plain", await act(request, id, rest ?? ""));
			} catch (error) {
				return send(400, "text/plain", error instanceof Error ? error.message : String(error));
			}
		}
		if (id === "health") return send(200, "text/plain", version);
		lastRequest = Date.now();
		if (id === "") {
			const links = [...monitors.values()].map(({ id, title }) => `<li><a href="/${id}/">${title.replaceAll("&", "&amp;").replaceAll("<", "&lt;")}</a>`);
			return send(200, "text/html", `<!DOCTYPE html><title>Monitored threads</title><ul>${links.join("")}</ul>`);
		}
		const monitor = monitors.get(id);
		if (monitor === undefined) return send(404, "text/plain", "There is no monitor here.");
		if (rest === undefined) return response.writeHead(308, { location: `/${id}/` }).end();
		const data = JSON.stringify(monitor.view ?? null);
		if (rest === "data.json") return send(200, "application/json", data);
		const page = readFileSync(asset("assets/page.html"), "utf8");
		return send(200, "text/html", page.replace("/*DATA*/ null", () => data.replaceAll("<", "\\u003c")));
	});
	server.listen(port, "127.0.0.1");

	const day = 86_400_000;
	setInterval(() => {
		if ([...monitors.values()].every(({ isOn }) => !isOn) && Date.now() - lastRequest > day) process.exit();
	}, 3_600_000);
}

if (import.meta.main && process.argv[2] === "serve") serve();
