// Reads the outside world: T3 Code through its CLI, GitHub through gh, and the thread's branch through git.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Facts, PullRequest, ThreadState } from "./model.ts";

const run = promisify(execFile);
const t3 = process.env.T3CODE_CLI_PATH ?? "t3";
const maxBuffer = 256 * 1024 * 1024;

export interface Message {
	role: "user" | "assistant";
	runId: string;
	createdBy: string | null;
	senderThreadId: string | null;
	text: string;
}

export interface Thread {
	threadId: string;
	title: string;
	link: string;
	status: string;
	activeRunId: string | null;
	createdAt: string;
	updatedAt: string;
	branch: string | null;
	worktreePath: string | null;
	pendingRequestCount: number;
	archived: boolean;
	settled: boolean;
	pullRequests?: { host: string; repository: string; number: number; url: string; state: string; watching: boolean }[];
}

export async function readThread(id: string, messages: number): Promise<{ thread: Thread; messages: Message[] }> {
	const args = ["thread", "show", id, "--json", "--messages", String(messages)];
	const { stdout } = await run(t3, args, { maxBuffer, timeout: 120_000 });
	return JSON.parse(stdout);
}

export async function sendMessage(id: string, text: string, fresh: boolean) {
	await run(t3, ["thread", "send", ...(fresh ? ["--fresh"] : []), id, text], { timeout: 60_000 });
}

export const isBusy = (thread: Thread) =>
	["preparing", "queued", "starting", "running", "waiting"].includes(thread.status);

export function threadState(thread: Thread): ThreadState {
	if (thread.pendingRequestCount > 0) return "needs-you";
	if (isBusy(thread)) return "working";
	// Between runs, a thread that watches a pull request is waiting for its checks.
	return thread.pullRequests?.some(({ watching }) => watching) ? "working" : "stopped";
}

/** Updates the pull requests on record, asking GitHub only about those that may have changed. */
export async function readPullRequests(
	thread: Thread,
	known: Facts["prs"],
): Promise<{ prs: Facts["prs"]; problems: string[] }> {
	const problems: string[] = [];
	const prs: Facts["prs"] = {};
	const wanted = new Map<string, number[]>();
	for (const { host, repository, number, url, state } of thread.pullRequests ?? []) {
		const repo = repository.toLowerCase();
		const key = `${repo}#${number}`;
		const before = known[key];
		prs[key] = { ...before, repo, number, url, state };
		const isCurrent = before?.opened !== undefined && before.state === state && (state !== "merged" || before.merged !== undefined);
		if (host === "github.com" && !isCurrent)
			wanted.set(repo, [...(wanted.get(repo) ?? []), number]);
	}
	const batches = [...wanted].flatMap(([repo, numbers]) =>
		Array.from({ length: Math.ceil(numbers.length / 50) }, (_, index) => ({
			repo,
			numbers: numbers.slice(index * 50, (index + 1) * 50),
		})),
	);
	await Promise.all(
		batches.map(async ({ repo, numbers }) => {
			try {
				for (const pr of await askGitHub(repo, numbers)) {
					const key = `${repo}#${pr.number}`;
					const current = prs[key];
					if (current !== undefined) prs[key] = { ...current, ...pr };
				}
			} catch (error) {
				const reason = error instanceof Error ? error.message.split("\n").slice(-2).join(" ").slice(0, 300) : error;
				problems.push(`gh could not read ${repo}, so its pull requests may have no titles or times: ${reason}`);
			}
		}),
	);
	return { prs, problems };
}

interface GitHubPullRequest {
	number: number;
	title: string;
	createdAt: string;
	mergedAt: string | null;
	closedAt: string | null;
}

async function askGitHub(repo: string, numbers: number[]): Promise<Omit<PullRequest, "repo" | "url" | "state">[]> {
	const [owner, name] = repo.split("/");
	const fields = numbers.map((n) => `p${n}: pullRequest(number: ${n}) { number title createdAt mergedAt closedAt }`);
	const query = `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${fields.join(" ")} } }`;
	const args = ["api", "graphql", "-f", `owner=${owner}`, "-f", `name=${name}`, "-f", `query=${query}`];
	const { stdout } = await run("gh", args, { maxBuffer, timeout: 60_000 });
	const answer: { data: { repository: Record<string, GitHubPullRequest | null> } } = JSON.parse(stdout);
	return Object.values(answer.data.repository).flatMap((pr) =>
		pr === null
			? []
			: {
					number: pr.number,
					title: pr.title,
					opened: pr.createdAt,
					...(pr.mergedAt === null ? {} : { merged: pr.mergedAt }),
					...(pr.closedAt === null ? {} : { closed: pr.closedAt }),
				},
	);
}

/** Commits on the thread's own branch. A thread that works on the default branch has none it can claim. */
export async function readCommits(thread: Thread): Promise<Facts["commits"]> {
	const { worktreePath, branch } = thread;
	if (worktreePath === null || branch === null) return [];
	try {
		const git = (...args: string[]) => run("git", ["-C", worktreePath, ...args], { maxBuffer, timeout: 20_000 });
		const range = `origin/HEAD..${branch}`;
		const { stdout } = await git("log", "--no-merges", "--reverse", "--format=%H%x09%cI%x09%s", range, "--");
		return stdout
			.split("\n")
			.filter((line) => line !== "")
			.map((line) => {
				const [sha = "", at = "", ...subject] = line.split("\t");
				return { sha, at: new Date(at).toISOString(), subject: subject.join("\t") };
			});
	} catch {
		return []; // The checkout is gone, or it has no remote to compare with.
	}
}
