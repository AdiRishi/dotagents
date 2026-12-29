// What the agent reads before it updates a page.
import { type Facts, forecast, type PullRequest, type Story } from "./model.ts";

export interface StampedMessage {
	number: number;
	/** When the server first saw it. Messages from before monitoring began have no time. */
	at?: string;
	from: "user" | "thread" | "subagent" | "automatic";
	/** The last thing the thread said in a run, which usually reports the result. */
	closing: boolean;
	run: string;
	text: string;
}

export interface News {
	messages: StampedMessage[];
	pullRequests: string[];
	files: { path: string; added: string[] }[];
	problems: string[];
}

const cut = (text: string, length: number) => {
	const flat = text.trim();
	return flat.length <= length ? flat : `${flat.slice(0, length).trimEnd()} [cut]`;
};

const labels = { user: "USER", thread: "thread", subagent: "subagent report", automatic: "automatic message" };

/** The three kinds of message in the order they matter, each with its share of the space. */
const shares = [
	{ includes: (message: StampedMessage) => message.from === "user", total: 6_000, longest: 1500 },
	{ includes: (message: StampedMessage) => message.closing, total: 7_000, longest: 1500 },
	{ includes: (message: StampedMessage) => message.from !== "user" && !message.closing, total: 2_500, longest: 350 },
];

/** Shows as many messages as fit, newest first, and shortens them all when there are many. */
function showMessages(messages: StampedMessage[]): { text: string; hidden: number } {
	const shown = shares.flatMap(({ includes, total, longest }) => {
		const own = messages.filter(includes);
		const length = Math.max(200, Math.min(longest, Math.floor(total / Math.max(1, own.length))));
		// The user's first message says what the thread is for, so it is always here.
		const opening = own.filter(({ from, number }) => from === "user" && number === 1);
		return [...opening, ...own.filter((message) => !opening.includes(message)).slice(-Math.floor(total / length))].map((message) => {
			const from = message.closing ? "THREAD, end of run" : labels[message.from];
			const at = message.at === undefined ? "" : `, ${message.at.slice(0, 16)}Z`;
			const body = cut(message.text, opening.includes(message) ? 3_000 : length);
			return { number: message.number, text: `[${message.number}, ${from}, run ${message.run}${at}]\n${body}` };
		});
	});
	return {
		text: shown.toSorted((a, b) => a.number - b.number).map(({ text }) => text).join("\n\n") || "None.",
		hidden: messages.length - shown.length,
	};
}

const ago = (from: string, now: Date) => {
	const minutes = Math.round((now.getTime() - Date.parse(from)) / 60_000);
	return minutes < 60 ? `${minutes} min` : `${(minutes / 60).toFixed(1)} h`;
};

function currentPage(story: Story, facts: Facts, now: Date): string {
	const jobs = Object.entries(story.jobs);
	const estimate = forecast(story, facts, now);
	const of = (status: string) => jobs.filter(([, job]) => job.status === status);
	const label = ([id, job]: (typeof jobs)[number]) => `${id}${job.group === undefined ? "" : ` (${job.group})`}: ${job.name}`;
	const lines = [
		`goal: ${story.goal}`,
		`headline: ${story.headline}`,
		`summary: ${story.summary}`,
		`plan: ${story.plan}, ${of("done").length} of ${jobs.length} jobs done`,
		`groups: ${Object.entries(story.groups).map(([id, { name }]) => `${id} ${name}`).join("; ") || "none"}`,
		"active jobs:",
		...of("active").map(([id, job]) => {
			const guess = estimate.jobs[id];
			const left = job.ongoing
				? "ongoing"
				: job.left === undefined
					? "NO TIME LEFT GIVEN"
					: job.left === "unknown" ? "left unknown"
					: `left ${job.left.hours.join(" to ")} h, judged ${ago(job.left.at, now)} ago${guess?.overdue ? ", OVERDUE" : ""}`;
			const agents = Object.keys(job.agents).map((name) => `"${name}"`);
			return `- ${label([id, job])} [${left}] ${job.now ?? ""}${agents.length > 0 ? ` Agents: ${agents.join(", ")}` : ""}`;
		}),
		"jobs not started:",
		fit(of("todo").map((job) => `- ${label(job)}`), 2_000, "They are on the page."),
		`done: ${cut(of("done").map(label).toReversed().join("; "), 1_800) || "none"}`,
		`parked: ${of("parked").map(label).join("; ") || "none"}`,
		"needsYou:",
		...Object.entries(story.needsYou).map(([id, ask]) => `- ${id}${ask.blocking ? " (blocking)" : ""}: ${ask.title}. ${ask.text}`),
		"newest log entries:",
		...story.log.slice(-6).map((entry) => `- ${entry.at.slice(0, 16)}Z ${entry.kind}: ${entry.text}`),
		`watched files: ${story.watch.join(", ") || "none"}`,
		"standing requests from the user:",
		...story.notes.map((note) => `- ${note}`),
	];
	return lines.join("\n");
}

/** The most a brief holds. Agent harnesses cut command output that is much longer, often without saying so. */
export const longestBrief = 28_000;

/** Shares the space for lists that can be any length, and says where the rest is. */
function fit(lines: string[], total: number, rest: string): string {
	const shown: string[] = [];
	let size = 0;
	for (const line of lines) {
		size += line.length + 1;
		if (size > total) break;
		shown.push(line);
	}
	return shown.length === lines.length ? shown.join("\n") : `${shown.join("\n")}\n${lines.length - shown.length} more. ${rest}`;
}

export const describePullRequest = (pr: PullRequest) =>
	`#${pr.number} ${pr.title ?? ""} (${pr.state}, opened ${pr.opened ?? "?"}${pr.merged === undefined ? "" : `, merged ${pr.merged}`})`;

export function brief(options: {
	story: Story;
	facts: Facts;
	news: News;
	page: string;
	/** Files that hold everything a brief has to leave out. */
	transcript: string;
	pullRequests: string;
	guide: string;
	command: string;
	every: number;
	now: Date;
}): string {
	const { story, facts, news, now } = options;
	const isFirst = story.headline === "";
	const messages = showMessages(news.messages);
	const claimed = new Set(Object.values(story.jobs).flatMap(({ prs }) => prs));
	const unsorted = Object.entries(facts.prs).filter(([key, pr]) => !claimed.has(key) && pr.state !== "closed");

	const sections = [
		`# Monitoring "${facts.title}"`,
		`Page: ${options.page}\nThread: ${facts.threadId}, started ${facts.createdAt}\nState: ${facts.state} (T3 status "${facts.status}")${facts.sinceIsKnown ? ` for ${ago(facts.since, now)}` : story.since === undefined ? ". It is not known since when, so set `since`" : ""}\nNow: ${now.toISOString()}\nRefreshes: at most every ${options.every} min\nTranscript, with every message in full: ${options.transcript}`,
		isFirst ? "This page has no story yet. Write its first one." : `## What the page says now\n\n${currentPage(story, facts, now)}`,
		facts.state === "needs-you" &&
			`## The thread is waiting for the user\n\nIts question is not in the messages below. Find it with \`t3_pending_request\`, using \`list\` and then \`read\` for thread ${facts.threadId}, and put it in \`needsYou\`. When nothing is listed, it is a permission request that shows only in the thread. Only the user answers it.`,
		`## New messages: ${news.messages.length}${messages.hidden > 0 ? `. ${messages.hidden} are left out and long ones are cut, so search the transcript for what you still need` : ""}\n\n${messages.text}`,
		news.pullRequests.length > 0 && `## Pull requests that changed\n\n${fit(news.pullRequests, 2_000, `See ${options.pullRequests}`)}`,
		unsorted.length > 0 && `## Pull requests that belong to no job yet\n\n${fit(unsorted.map(([, pr]) => describePullRequest(pr)).toReversed(), 2_500, `See ${options.pullRequests}`)}`,
		...news.files.map(({ path, added }) => `## New lines in ${path}\n\n${fit(added.map((line) => cut(line, 400)), 4_000 / news.files.length, "Read the file for the rest.")}`),
		news.problems.length > 0 && `## Problems\n\n${news.problems.join("\n")}`,
		`## Next\n\nThe format and the writing rules are in ${options.guide}. Read it unless it is already in your context. Then send what changed, or {} when nothing on the page would change:\n\n${options.command} <<'JSON'\n{ ... }\nJSON`,
	];
	return sections.filter((section) => section !== false).join("\n\n");
}
