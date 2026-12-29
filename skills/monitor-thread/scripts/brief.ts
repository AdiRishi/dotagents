// What the agent reads before it updates a page.
import { readFileSync } from "node:fs";
import { forecast, type Facts, type Story } from "./model.ts";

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
	{ includes: (message: StampedMessage) => message.from === "user", total: 26_000, longest: 1500 },
	{ includes: (message: StampedMessage) => message.closing, total: 18_000, longest: 1500 },
	{ includes: (message: StampedMessage) => message.from !== "user" && !message.closing, total: 8_000, longest: 350 },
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
			const body = cut(message.text, opening.includes(message) ? 6_000 : length);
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
					: `left ${job.left.hours.join(" to ")} h, judged ${ago(job.left.at, now)} ago${guess?.overdue ? ", OVERDUE" : ""}`;
			const agents = Object.keys(job.agents).map((name) => `"${name}"`);
			return `- ${label([id, job])} [${left}] ${job.now ?? ""}${agents.length > 0 ? ` Agents: ${agents.join(", ")}` : ""}`;
		}),
		"jobs not started:",
		...of("todo").map((job) => `- ${label(job)}`),
		`done: ${of("done").map(label).join("; ") || "none"}`,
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

const guide = () => readFileSync(new URL("../references/writing.md", import.meta.url), "utf8");

export function brief(options: { story: Story; facts: Facts; news: News; page: string; transcript: string; command: string; every: number; now: Date }): string {
	const { story, facts, news, now } = options;
	const isFirst = story.headline === "";
	const messages = showMessages(news.messages);
	const claimed = new Set(Object.values(story.jobs).flatMap(({ prs }) => prs));
	const unsorted = Object.entries(facts.prs).filter(([key, pr]) => !claimed.has(key) && pr.state !== "closed");

	const sections = [
		`# Monitoring "${facts.title}"`,
		`Page: ${options.page}\nThread: ${facts.threadId}, started ${facts.createdAt}\nState: ${facts.state} (T3 status "${facts.status}") for ${ago(facts.since, now)}\nNow: ${now.toISOString()}\nRefreshes: at most every ${options.every} min\nEvery message, with its number, is in ${options.transcript}`,
		isFirst ? "This page has no story yet. Write its first one." : `## What the page says now\n\n${currentPage(story, facts, now)}`,
		`## New messages: ${news.messages.length}${messages.hidden > 0 ? `. ${messages.hidden} are left out here, so search the transcript for what you still need` : ""}\n\n${messages.text}`,
		news.pullRequests.length > 0 && `## Pull requests that changed\n\n${news.pullRequests.join("\n")}`,
		unsorted.length > 0 && `## Pull requests that belong to no job yet\n\n${unsorted.map(([, pr]) => `#${pr.number} ${pr.title ?? ""} (${pr.state}, opened ${pr.opened ?? "?"}${pr.merged === undefined ? "" : `, merged ${pr.merged}`})`).join("\n")}`,
		...news.files.map(({ path, added }) => `## New lines in ${path}\n\n${cut(added.join("\n"), 9_000)}`),
		news.problems.length > 0 && `## Problems\n\n${news.problems.join("\n")}`,
		`${guide()}\nSend the update with:\n\n\`\`\`sh\n${options.command} <<'JSON'\n{ ... }\nJSON\n\`\`\``,
	];
	return `${sections.filter((section) => section !== false).join("\n\n")}\n`;
}
