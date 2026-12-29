// What a monitor knows and how it reasons. No input or output happens here.

const hour = 3_600_000;
const minute = 60_000;

export type Status = "todo" | "active" | "done" | "parked";
export type LogKind = "done" | "decision" | "finding" | "problem" | "direction";
export type Range = [low: number, high: number];

export interface Job {
	name: string;
	what: string;
	status: Status;
	group?: string;
	needs: string[];
	started?: string;
	finished?: string;
	/** Hours of work left, and when that was judged. Unknown work is never given the usual size. */
	left?: { hours: Range; at: string } | "unknown";
	/** Runs alongside everything else, so it has no finish of its own. */
	ongoing?: boolean;
	now?: string;
	note?: string;
	/** What each named subagent on this job is doing. */
	agents: Record<string, string>;
	prs: string[];
}

export interface LogEntry {
	at: string;
	kind: LogKind;
	text: string;
	why?: string;
	job?: string;
}

export interface Ask {
	title: string;
	text: string;
	blocking: boolean;
	since: string;
}

/** Everything the agent writes. */
export interface Story {
	goal: string;
	headline: string;
	summary: string;
	plan: "fixed" | "open";
	groups: Record<string, { name: string; purpose: string }>;
	jobs: Record<string, Job>;
	log: LogEntry[];
	needsYou: Record<string, Ask>;
	watch: string[];
	notes: string[];
	pauses: [from: string, to: string][];
	/**
	 * When the thread really entered the state it was first seen in, beside the server's guess. The guess itself
	 * never changes, because the server recognises a state by when it saw it begin.
	 */
	since?: { guess: string; actual: string };
	/** Each finish time the page has shown, so it can say when the finish moves. */
	forecasts: { at: string; finish: string }[];
}

export type ThreadState = "working" | "needs-you" | "stopped" | "unreachable";

export interface PullRequest {
	repo: string;
	number: number;
	url: string;
	state: string;
	title?: string;
	opened?: string;
	merged?: string;
	closed?: string;
}

/** Everything the server records without an agent. */
export interface Facts {
	threadId: string;
	title: string;
	link: string;
	createdAt: string;
	state: ThreadState;
	status: string;
	since: string;
	/** False until the server has seen the state change, because T3 Code does not say when a run ended. */
	sinceIsKnown: boolean;
	stops: { from: string; to?: string }[];
	prs: Record<string, PullRequest>;
	commits: { sha: string; at: string; subject: string }[];
	/** Without a time when it was written before monitoring began. */
	latest?: { text: string; at?: string };
}

export const emptyStory: Story = {
	goal: "",
	headline: "",
	summary: "",
	plan: "open",
	groups: {},
	jobs: {},
	log: [],
	needsYou: {},
	watch: [],
	notes: [],
	pauses: [],
	forecasts: [],
};

// Reading an update. Agents write these by hand, so every problem is reported at once with its path.

export class UpdateError extends Error {}

type Read<T> = (value: unknown, path: string, problems: string[]) => T | undefined;

const fail = (problems: string[], problem: string): undefined => {
	problems.push(problem);
	return undefined;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const text =
	(limit: number): Read<string> =>
	(value, path, problems) => {
		const trimmed = typeof value === "string" ? value.trim() : "";
		if (trimmed === "") return fail(problems, `${path} must be a non-empty string`);
		if (trimmed.length > limit)
			return fail(problems, `${path} has ${trimmed.length} characters. Cut it to ${limit} so the page stays quick to read`);
		return trimmed;
	};

const id = text(60);

const flag: Read<boolean> = (value, path, problems) =>
	typeof value === "boolean" ? value : fail(problems, `${path} must be true or false`);

const time: Read<string> = (value, path, problems) => {
	const at = typeof value === "string" ? Date.parse(value) : Number.NaN;
	return Number.isNaN(at)
		? fail(problems, `${path} must be a time such as 2026-01-31T14:05:00+11:00`)
		: new Date(at).toISOString();
};

const hours: Read<Range> = (value, path, problems) => {
	const [low, high] = Array.isArray(value) ? value : [];
	return typeof low === "number" && typeof high === "number" && low >= 0 && high > 0 && high >= low
		? [low, high]
		: fail(problems, `${path} must be [low, high] in hours, or "unknown"`);
};

const left: Read<Range | "unknown"> = (value, path, problems) => (value === "unknown" ? value : hours(value, path, problems));

const reference: Read<string> = (value, path, problems) =>
	typeof value === "number" || (typeof value === "string" && /^([\w.-]+\/[\w.-]+#)?\d+$/.test(value))
		? String(value)
		: fail(problems, `${path} must be a pull request number or owner/repo#number`);

const oneOf =
	<const T extends string>(...allowed: T[]): Read<T> =>
	(value, path, problems) =>
		allowed.find((option) => option === value) ??
		fail(problems, `${path} must be one of ${allowed.join(", ")}`);

const list =
	<T>(read: Read<T>): Read<T[]> =>
	(value, path, problems) =>
		Array.isArray(value)
			? value.flatMap((item, index) => {
					const result = read(item, `${path}[${index}]`, problems);
					return result === undefined ? [] : [result];
				})
			: fail(problems, `${path} must be a list`);

/** A map from id to value, where null removes the id. */
const mapOf =
	<T>(read: Read<T>): Read<Map<string, T | null>> =>
	(value, path, problems) => {
		if (!isRecord(value)) return fail(problems, `${path} must be an object`);
		const entries = new Map<string, T | null>();
		for (const [id, item] of Object.entries(value)) {
			const result = item === null ? null : read(item, `${path}.${id}`, problems);
			if (result !== undefined) entries.set(id, result);
		}
		return entries;
	};

type Fields = Record<string, Read<unknown>>;
type Patch<F extends Fields> = {
	[K in keyof F]?: Exclude<ReturnType<F[K]>, undefined> | null;
};

/** An object where any field may be missing, and null clears a field. */
const patch =
	<F extends Fields>(fields: F): Read<Patch<F>> =>
	(value, path, problems) => {
		if (!isRecord(value)) return fail(problems, `${path || "The update"} must be an object`);
		const result: Patch<F> = {};
		for (const [key, item] of Object.entries(value)) {
			const at = path === "" ? key : `${path}.${key}`;
			const read = fields[key];
			if (read === undefined) {
				problems.push(`${at} is not a field. Use ${Object.keys(fields).join(", ")}`);
				continue;
			}
			const field = item === null ? null : read(item, at, problems);
			if (field !== undefined) Object.assign(result, { [key]: field });
		}
		return result;
	};

const readUpdate = patch({
	goal: text(300),
	headline: text(90),
	summary: text(420),
	plan: oneOf("fixed", "open"),
	groups: mapOf(patch({ name: text(40), purpose: text(240) })),
	jobs: mapOf(
		patch({
			name: text(48),
			what: text(240),
			status: oneOf("todo", "active", "done", "parked"),
			group: id,
			needs: list(id),
			started: time,
			finished: time,
			left,
			ongoing: flag,
			now: text(280),
			note: text(280),
			agents: mapOf(text(200)),
			prs: list(reference),
		}),
	),
	log: list(
		patch({
			at: time,
			kind: oneOf("done", "decision", "finding", "problem", "direction"),
			text: text(240),
			why: text(240),
			job: id,
		}),
	),
	needsYou: mapOf(patch({ title: text(80), text: text(420), blocking: flag, since: time })),
	watch: list(text(1000)),
	notes: list(text(400)),
	pauses: list(list(time)),
	since: time,
});

/** Sets each field in a change, and removes the fields it sets to null. */
function assign<T extends object>(target: T, change: { [K in keyof T]?: T[K] | null }): T {
	for (const [key, value] of Object.entries(change))
		if (value === null) Reflect.deleteProperty(target, key);
		else Reflect.set(target, key, value);
	return target;
}

function mergeMap<T>(current: Record<string, T>, changes: Map<string, T | null> | null | undefined) {
	if (changes === null) return {};
	const merged = { ...current };
	for (const [id, value] of changes ?? []) {
		if (value === null) delete merged[id];
		else merged[id] = value;
	}
	return merged;
}

/** Applies one update from the agent. Throws an UpdateError that lists every problem, and changes nothing. */
export function applyUpdate(story: Story, input: unknown, facts: Facts, now: Date): Story {
	const problems: string[] = [];
	const update = readUpdate(input, "", problems) ?? {};
	const at = now.toISOString();
	// The first story describes work that began earlier, so its missing times stay missing.
	const isFirst = story.headline === "";

	const groups = { ...story.groups };
	for (const [id, change] of update.groups ?? []) {
		if (change === null) delete groups[id];
		else {
			const group = assign({ name: "", purpose: "", ...groups[id] }, change);
			if (!group.name || !group.purpose) problems.push(`groups.${id} needs a name and a purpose`);
			groups[id] = group;
		}
	}

	const jobs = { ...story.jobs };
	const removed = new Set<string>();
	for (const [id, change] of update.jobs ?? []) {
		if (change === null) {
			delete jobs[id];
			removed.add(id);
			continue;
		}
		const before = jobs[id];
		const { agents, prs, left, needs, ...fields } = change;
		const job = assign<Job>(
			{ name: "", what: "", status: "todo", needs: [], agents: {}, prs: [], ...before },
			fields,
		);
		if (needs !== undefined) job.needs = needs ?? [];
		job.agents = mergeMap(job.agents, agents);
		const added = (prs ?? []).map((ref) => pullRequestKey(ref, facts, problems, `jobs.${id}.prs`));
		job.prs = [...new Set([...(prs === null ? [] : job.prs), ...added])];
		if (left === "unknown") job.left = left;
		else if (left) job.left = { hours: left, at };
		else if (left === null) delete job.left;
		if (!job.name || !job.what || !job.status) problems.push(`jobs.${id} needs a name, what it delivers and a status`);

		// Times already on record win, so repeating a status never moves them.
		if (job.status === "active" && !isFirst) job.started ??= at;
		if (job.status === "done") {
			if (!isFirst) job.finished ??= at;
			job.agents = {};
			delete job.left;
		} else delete job.finished;
		if (job.status !== "active") delete job.now;
		jobs[id] = job;
	}

	const log = story.log.map((entry) => (entry.job !== undefined && removed.has(entry.job) ? assign({ ...entry }, { job: null }) : entry));
	for (const [index, entry] of (update.log ?? []).entries()) {
		if (entry.job && !(entry.job in jobs)) problems.push(`log[${index}].job names ${entry.job}, which is not a job`);
		if (!entry.kind || !entry.text) problems.push(`log[${index}] needs a kind and a text`);
		else log.push(assign<LogEntry>({ at, kind: entry.kind, text: entry.text }, { ...entry, at: entry.at ?? at }));
	}
	log.sort((a, b) => a.at.localeCompare(b.at));

	const needsYou = update.needsYou === null ? {} : { ...story.needsYou };
	for (const [id, change] of update.needsYou ?? []) {
		if (change === null) {
			delete needsYou[id];
			continue;
		}
		const ask = assign<Ask>({ title: "", text: "", blocking: false, since: at, ...needsYou[id] }, change);
		ask.since ??= at;
		if (!ask.title || !ask.text) problems.push(`needsYou.${id} needs a title and a text`);
		needsYou[id] = ask;
	}

	const pauses = update.pauses?.flatMap((pause, index): Story["pauses"] => {
		const [from, to] = pause;
		if (from !== undefined && to !== undefined && from < to) return [[from, to]];
		problems.push(`pauses[${index}] must be [stopped, restarted]`);
		return [];
	});

	const next: Story = {
		goal: update.goal ?? story.goal,
		headline: update.headline ?? story.headline,
		summary: update.summary ?? story.summary,
		plan: update.plan ?? story.plan,
		groups,
		jobs,
		log,
		needsYou,
		watch: update.watch ?? story.watch,
		notes: update.notes ?? story.notes,
		pauses: pauses ?? story.pauses,
		forecasts: story.forecasts,
	};
	if (update.since) {
		if (facts.sinceIsKnown) problems.push("since is only for a state that began before monitoring, and the server saw this one begin");
		next.since = { guess: facts.since, actual: update.since };
	} else if (story.since !== undefined) next.since = story.since;
	if (next.headline === "") problems.push("headline is missing. The page needs one from its first update on");
	checkReferences(next, problems);
	if (problems.length > 0) throw new UpdateError(problems.join("\n"));

	const finish = forecast(next, facts, now).finish;
	if (finish !== undefined) {
		const shown = new Date(finish.mid).toISOString();
		if (next.forecasts.at(-1)?.finish !== shown) next.forecasts = [...next.forecasts, { at, finish: shown }];
	}
	return next;
}

/** Turns "760" into "owner/repo#760", the key that facts use. */
function pullRequestKey(ref: string, facts: Facts, problems: string[], path: string): string {
	if (ref.includes("#")) return ref.toLowerCase();
	const matches = Object.keys(facts.prs).filter((key) => key.endsWith(`#${ref}`));
	const [match] = matches;
	if (match !== undefined && matches.length === 1) return match;
	problems.push(
		matches.length === 0
			? `${path}: the thread has no pull request ${ref}. Use owner/repo#number if it belongs here anyway`
			: `${path}: ${ref} is in more than one repository. Use one of ${matches.join(", ")}`,
	);
	return ref;
}

function checkReferences(story: Story, problems: string[]) {
	for (const [id, job] of Object.entries(story.jobs)) {
		if (job.group !== undefined && !(job.group in story.groups))
			problems.push(`jobs.${id}.group names ${job.group}, which is not a group`);
		for (const need of job.needs)
			if (!(need in story.jobs)) problems.push(`jobs.${id}.needs names ${need}, which is not a job`);
		if (job.started !== undefined && job.finished !== undefined && Date.parse(job.finished) < Date.parse(job.started) - minute)
			problems.push(`jobs.${id} finished before it started`);
	}

	const finished = new Set<string>();
	const visit = (id: string, path: string[]) => {
		if (finished.has(id)) return;
		if (path.includes(id)) {
			problems.push(`These jobs need each other: ${[...path.slice(path.indexOf(id)), id].join(" > ")}`);
			return;
		}
		for (const need of story.jobs[id]?.needs ?? []) visit(need, [...path, id]);
		finished.add(id);
	};
	for (const id of Object.keys(story.jobs)) visit(id, []);
}

// Estimating.

/** Milliseconds since the epoch, or a number of hours. */
export interface Spread {
	lo: number;
	mid: number;
	hi: number;
}

export interface JobForecast {
	start: number;
	finish: Spread;
	work: Spread;
	basis: "judged" | "typical";
	/** The work has outlasted the longest estimate. */
	overdue: boolean;
}

export interface Forecast {
	jobs: Record<string, JobForecast>;
	finish?: Spread;
	/** Open jobs that nothing can be said about yet. */
	unknown: string[];
	/** How many jobs run at once, measured from the jobs so far. */
	parallel: number;
	/** How many finished jobs the typical size comes from. */
	measured: number;
}

const quantile = (values: number[], at: number): number => {
	const sorted = values.toSorted((a, b) => a - b);
	const place = (sorted.length - 1) * at;
	const below = sorted[Math.floor(place)] ?? 0;
	const above = sorted[Math.ceil(place)] ?? below;
	return below + (above - below) * (place - Math.floor(place));
};

/** Work overruns more often than it finishes early, so the likely time sits nearer the low end of a wide range. */
const spread = ([lo, hi]: Range): Spread => ({ lo, mid: Math.sqrt(Math.max(lo, hi / 10) * hi), hi });

function workingHours(from: number, to: number, pauses: [number, number][]): number {
	const idle = pauses.reduce((sum, [start, end]) => sum + Math.max(0, Math.min(to, end) - Math.max(from, start)), 0);
	return Math.max(0, to - from - idle) / hour;
}

/** When the thread entered its state, or undefined when nobody knows. */
export function startOfState(story: Story, facts: Facts): string | undefined {
	return facts.sinceIsKnown ? facts.since : story.since?.actual;
}

/** Times nothing ran, from the agent and from what the server saw, joined where they overlap. */
export function idleTimes(story: Story, facts: Facts, now: Date): [number, number][] {
	const all = [
		...story.pauses.map(([from, to]): [number, number] => [Date.parse(from), Date.parse(to)]),
		...facts.stops.map(({ from, to }): [number, number] => [
			Date.parse(from === story.since?.guess ? story.since.actual : from),
			to === undefined ? now.getTime() : Date.parse(to),
		]),
	].toSorted((a, b) => a[0] - b[0]);
	const joined: [number, number][] = [];
	for (const [from, to] of all) {
		const last = joined.at(-1);
		if (last !== undefined && from <= last[1]) last[1] = Math.max(last[1], to);
		else joined.push([from, to]);
	}
	return joined;
}

/** When each open job and the whole plan should finish, from judged and measured times. */
export function forecast(story: Story, facts: Facts, now: Date): Forecast {
	const t0 = now.getTime();
	const pauses = idleTimes(story, facts, now);
	const jobs = Object.entries(story.jobs);

	const spans = jobs.flatMap(([, job]): [number, number][] =>
		job.started === undefined || job.ongoing || job.status === "todo" || job.status === "parked"
			? []
			: [[Date.parse(job.started), job.finished === undefined ? t0 : Date.parse(job.finished)]],
	);
	const covered = spans
		.toSorted((a, b) => a[0] - b[0])
		.reduce<[number, number][]>((joined, [from, to]) => {
			const last = joined.at(-1);
			if (last !== undefined && from <= last[1]) last[1] = Math.max(last[1], to);
			else joined.push([from, to]);
			return joined;
		}, []);
	const sum = (parts: [number, number][]) =>
		parts.reduce((total, [from, to]) => total + workingHours(from, to, pauses), 0);
	const busy = sum(covered);
	const parallel = busy > 0 ? Math.max(1, Math.round(sum(spans) / busy)) : 1;

	const took = jobs.flatMap(([, job]) =>
		job.status === "done" && !job.ongoing && job.started !== undefined && job.finished !== undefined
			? [workingHours(Date.parse(job.started), Date.parse(job.finished), pauses)]
			: [],
	);
	const typical: Range | undefined =
		took.length >= 3 ? [quantile(took, 0.25), Math.max(quantile(took, 0.75), 0.1)] : undefined;

	const open = jobs.filter(([, job]) => !job.ongoing && (job.status === "active" || job.status === "todo"));
	const result: Record<string, JobForecast> = {};
	const unknown: string[] = [];
	const active = new Map<string, JobForecast>();
	const waiting: { id: string; needs: string[]; work: Spread; basis: JobForecast["basis"] }[] = [];

	for (const [id, job] of open) {
		if (job.status === "active") {
			if (job.left === undefined || job.left === "unknown") {
				unknown.push(id);
				continue;
			}
			// Finish times count from when they were judged, so they hold still between updates.
			const judged = Date.parse(job.left.at);
			const idle = t0 - judged - workingHours(judged, t0, pauses) * hour;
			const work = spread(job.left.hours);
			const from = judged + idle;
			const finish = {
				lo: Math.max(t0, from + work.lo * hour),
				mid: Math.max(t0, from + work.mid * hour),
				hi: Math.max(t0, from + work.hi * hour),
			};
			active.set(id, {
				start: job.started === undefined ? t0 : Date.parse(job.started),
				finish,
				work,
				basis: "judged",
				overdue: from + work.hi * hour < t0,
			});
		} else {
			const size = job.left === "unknown" ? undefined : (job.left?.hours ?? typical);
			if (size === undefined) unknown.push(id);
			else waiting.push({ id, needs: job.needs, work: spread(size), basis: job.left ? "judged" : "typical" });
		}
	}

	// Run the remaining plan forward: a job starts once its needs are met and one of the parallel places is free.
	const run = (edge: keyof Spread) => {
		const ends = new Map([...active].map(([id, job]) => [id, job.finish[edge]]));
		const starts = new Map<string, number>();
		const left = waiting.filter(({ needs }) => !needs.some((need) => unknown.includes(need)));
		let at = t0;
		while (left.length > 0) {
			const running = [...ends.values()].filter((end) => end > at);
			const isMet = (need: string) => {
				if (left.some(({ id }) => id === need)) return false;
				const end = ends.get(need);
				return end === undefined || end <= at;
			};
			const ready = running.length < parallel ? left.findIndex(({ needs }) => needs.every(isMet)) : -1;
			const job = ready === -1 ? undefined : left.splice(ready, 1)[0];
			if (job !== undefined) {
				starts.set(job.id, at);
				ends.set(job.id, at + Math.max(job.work[edge], 1 / 60) * hour);
			} else if (running.length > 0) at = Math.min(...running);
			else break; // Every job still here waits on one that cannot be estimated.
		}
		return { starts, ends };
	};
	const runs = { lo: run("lo"), mid: run("mid"), hi: run("hi") };

	for (const [id, job] of active) result[id] = job;
	for (const { id, work, basis } of waiting) {
		const start = runs.mid.starts.get(id);
		const [lo, mid, hi] = [runs.lo.ends.get(id), runs.mid.ends.get(id), runs.hi.ends.get(id)];
		if (start === undefined || lo === undefined || mid === undefined || hi === undefined) unknown.push(id);
		else result[id] = { start, finish: { lo, mid, hi }, work, basis, overdue: false };
	}

	const forecasts = Object.values(result);
	const last = (edge: keyof Spread) => Math.max(...forecasts.map(({ finish }) => finish[edge]));
	return {
		jobs: result,
		unknown,
		parallel,
		measured: took.length,
		...(story.plan === "fixed" && unknown.length === 0 && forecasts.length > 0
			? { finish: { lo: last("lo"), mid: last("mid"), hi: last("hi") } }
			: {}),
	};
}

/** How far the finish has moved against what the page showed at least an hour ago, unless the thread stopped since. */
function slip(story: Story, facts: Facts, now: Date): { minutes: number; since: string } | undefined {
	const latest = story.forecasts.at(-1);
	const earlier = story.forecasts.findLast(({ at }) => now.getTime() - Date.parse(at) >= hour);
	if (latest === undefined || earlier === undefined || latest === earlier) return undefined;
	const from = Date.parse(earlier.at);
	const paused = idleTimes(story, facts, now).some(([start, end]) => end > from && end - start > 10 * minute);
	const minutes = Math.round((Date.parse(latest.finish) - Date.parse(earlier.finish)) / minute);
	return paused || Math.abs(minutes) < 30 ? undefined : { minutes, since: earlier.at };
}

// Deciding when to wake the agent.

export interface RefreshInput {
	now: number;
	/** Minimum minutes between routine refreshes. */
	every: number;
	updatedAt: number;
	sentAt: number;
	failures: number;
	state: ThreadState;
	stateSince: number;
	/** The state the page was last brought up to date with. */
	stateAtUpdate: ThreadState;
	/** The thread entered its state after that, even if it had been in the same state before. */
	isNewState: boolean;
	/** New messages from the user, finished runs, and pull requests that opened or closed. */
	notable: number;
	messages: number;
}

/** How long an unanswered refresh has before the server treats it as lost. */
export const refreshTimeout = 20 * minute;
export const maxFailures = 3;

export function shouldRefresh(input: RefreshInput): boolean {
	const { now, updatedAt, sentAt } = input;
	if (input.state === "unreachable" || input.failures >= maxFailures) return false;
	if (sentAt > updatedAt && now - sentAt < refreshTimeout) return false;

	const sinceUpdate = now - Math.max(updatedAt, sentAt);
	// A thread that waits on checks stops and starts within seconds, so a stop counts once it has lasted.
	const settled = now - input.stateSince >= 2 * minute;
	const needsNotice = input.state === "needs-you" ? input.isNewState : input.state !== input.stateAtUpdate;
	if (input.state !== "working" && needsNotice && settled) return true;
	if (input.notable > 0 || input.isNewState) return sinceUpdate >= input.every * minute;
	return input.messages > 0 && sinceUpdate >= 3 * input.every * minute;
}

// What the page draws.

export interface Updates {
	on: boolean;
	at?: string;
	stoppedAt?: string;
	problem?: string;
}

export function view(story: Story, facts: Facts, updates: Updates, now: Date) {
	const estimate = forecast(story, facts, now);
	const entries = Object.entries(story.jobs);
	const isDone = (id: string) => story.jobs[id]?.status === "done";
	const claimed = new Map(entries.flatMap(([id, job]) => job.prs.map((key) => [key, id] as const)));

	const jobs = entries.map(([id, job]) => {
		const prs = job.prs.map((key) => facts.prs[key] ?? { url: "", number: 0, repo: key, state: "unknown" });
		const opened = prs.flatMap(({ opened }) => opened ?? []).toSorted();
		const merged = prs.flatMap(({ merged }) => merged ?? []).toSorted();
		const { agents, needs, left, status, started, finished, ...rest } = job;
		return {
			...rest,
			id,
			status: status === "todo" && needs.length > 0 && needs.every(isDone) ? ("ready" as const) : status,
			start: started ?? (status === "todo" ? undefined : opened[0]),
			end: finished ?? (status === "done" ? merged.at(-1) : undefined),
			took:
				started !== undefined && finished !== undefined
					? workingHours(Date.parse(started), Date.parse(finished), idleTimes(story, facts, now))
					: undefined,
			forecast: estimate.jobs[id],
			judgedAt: left === undefined || left === "unknown" ? undefined : left.at,
			needs,
			next: entries.filter(([, other]) => other.needs.includes(id)).map(([other]) => other),
			agents: Object.entries(agents).map(([name, doing]) => ({ name, doing })),
			prs,
		};
	});

	const pullRequests = Object.entries(facts.prs);
	return {
		asOf: now.toISOString(),
		title: facts.title,
		link: facts.link,
		createdAt: facts.createdAt,
		state: facts.state,
		status: facts.status,
		since: startOfState(story, facts),
		latest: facts.latest,
		goal: story.goal,
		headline: story.headline,
		summary: story.summary,
		plan: story.plan,
		groups: Object.entries(story.groups).map(([id, group]) => ({ id, ...group })),
		jobs,
		log: story.log,
		needsYou: Object.entries(story.needsYou).map(([id, ask]) => ({ id, ...ask })),
		landed:
			pullRequests.length > 0
				? pullRequests.map(([key, pr]) => ({
						job: claimed.get(key),
						label: `#${pr.number} ${pr.title ?? ""}`.trim(),
						url: pr.url,
						state: pr.state,
						opened: pr.opened,
						at: pr.merged,
					}))
				: facts.commits.map(({ sha, at, subject }) => ({
						job: undefined,
						label: `${sha.slice(0, 7)} ${subject}`,
						url: "",
						state: "merged",
						opened: undefined,
						at,
					})),
		landedKind: pullRequests.length > 0 ? ("pull request" as const) : ("commit" as const),
		idle: idleTimes(story, facts, now),
		finish: estimate.finish,
		slip: slip(story, facts, now),
		parallel: estimate.parallel,
		measured: estimate.measured,
		unknown: estimate.unknown,
		updates,
	};
}
