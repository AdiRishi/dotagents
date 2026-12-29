import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import {
	applyUpdate,
	emptyStory,
	type Facts,
	forecast,
	type RefreshInput,
	shouldRefresh,
	UpdateError,
	view,
} from "../../skills/monitor-thread/scripts/model.ts";

const now = new Date("2026-03-02T12:00:00Z");
const at = (time: string) => `2026-03-02T${time}:00.000Z`;
const hoursFromNow = (time: number | undefined) => (time === undefined ? undefined : (time - now.getTime()) / 3_600_000);

const facts: Facts = {
	threadId: "thread",
	title: "Checkout rewrite",
	link: "https://example.com/thread",
	createdAt: at("06:00"),
	state: "working",
	status: "running",
	since: at("06:00"),
	sinceIsKnown: true,
	stops: [],
	prs: {
		"acme/shop#12": { repo: "acme/shop", number: 12, url: "https://example.com/12", state: "open" },
	},
	commits: [],
};

const tell = (update: object, story = emptyStory, when = now) =>
	applyUpdate(story, story === emptyStory ? { headline: "Under way", ...update } : update, facts, when);
const job = (fields: object) => ({ name: "Job", what: "Something works", ...fields });

test("an update keeps what it does not mention and removes what it sets to null", () => {
	const first = tell({
		headline: "Refunds are next",
		jobs: { cart: job({ status: "active", prs: [12] }), refunds: job({ note: "Card only" }) },
		needsYou: { currency: { title: "Which currency?", text: "Pick one." } },
	});
	const second = tell({ jobs: { cart: { status: "done" }, refunds: { note: null } }, needsYou: { currency: null } }, first);

	assert.equal(second.headline, "Refunds are next");
	assert.equal(second.jobs.cart?.status, "done");
	assert.deepEqual(second.jobs.cart?.prs, ["acme/shop#12"]);
	assert.equal(second.jobs.refunds?.name, "Job");
	assert.equal(second.jobs.refunds?.note, undefined);
	assert.deepEqual(second.needsYou, {});
});

test("only a change seen during monitoring stamps a job with the current time", () => {
	const first = tell({ headline: "Under way", jobs: { old: job({ status: "done" }), next: job({}) } });
	assert.equal(first.jobs.old?.finished, undefined);

	const second = tell({ jobs: { old: { status: "done" }, next: { status: "active" } } }, first);
	assert.equal(second.jobs.next?.started, now.toISOString());
});

test("a rejected update names every problem", () => {
	assert.throws(
		() =>
			tell({
				headlin: "Typo",
				jobs: { a: job({ needs: ["b"] }), b: job({ needs: ["a"] }), c: job({ needs: ["missing"], prs: [99] }) },
			}),
		(error) => {
			assert.ok(error instanceof UpdateError);
			for (const part of ["headlin", "a > b > a", "missing", "99"]) assert.match(error.message, new RegExp(part));
			return true;
		},
	);
});

test("the finish follows the order of the jobs that are left", () => {
	const story = tell({ plan: "fixed", jobs: { b: job({ needs: ["a"], left: [1, 4] }), a: job({ left: [1, 4] }) } });
	const { finish } = forecast(story, facts, now);
	assert.deepEqual(
		[finish?.lo, finish?.mid, finish?.hi].map(hoursFromNow),
		[2, 4, 8],
	);
});

test("jobs that ran side by side so far are expected to keep doing so", () => {
	const done = { status: "done", started: at("08:00"), finished: at("10:00") };
	const story = tell({
		plan: "fixed",
		jobs: { a: job(done), b: job(done), c: job(done), d: job({ status: "done" }), next: job({}), other: job({}), third: job({}) },
	});
	assert.equal(hoursFromNow(forecast(story, facts, now).finish?.mid), 2);
});

test("time the thread spent stopped pushes the finish back and is not counted as work", () => {
	const update = { plan: "fixed", jobs: { a: job({ status: "active", left: [1, 4] }) } };
	const judged = new Date(at("09:00"));
	const seen = { ...facts, stops: [{ from: at("09:30"), to: at("11:30") }] };
	assert.equal(hoursFromNow(forecast(tell(update, emptyStory, judged), seen, now).finish?.mid), 1);

	const told = tell({ ...update, pauses: [[at("09:30"), at("11:30")]] }, emptyStory, judged);
	assert.equal(hoursFromNow(forecast(told, facts, now).finish?.mid), 1);
});

test("the stop time an agent supplies can be corrected, and still counts once the thread resumes", () => {
	const stopped: Facts = { ...facts, state: "stopped", since: at("11:55"), sinceIsKnown: false, stops: [{ from: at("11:55") }] };
	const updates = { on: true };
	assert.equal(view(emptyStory, stopped, updates, now).since, undefined);

	const wrong = applyUpdate(emptyStory, { headline: "Stopped", since: at("03:00") }, stopped, now);
	const story = applyUpdate(wrong, { since: at("09:00") }, stopped, now);
	assert.equal(view(story, stopped, updates, now).since, at("09:00"));

	const resumed: Facts = { ...stopped, state: "working", since: at("11:58"), sinceIsKnown: true, stops: [{ from: at("11:55"), to: at("11:58") }] };
	const seen = view(story, resumed, updates, now);
	assert.equal(seen.since, at("11:58"));
	assert.deepEqual(seen.idle, [[Date.parse(at("09:00")), Date.parse(at("11:58"))]]);
	assert.throws(() => applyUpdate(story, { since: at("10:00") }, resumed, now), /the server saw this one begin/);
});

test("no finish time is claimed for an open plan or for work of unknown size", () => {
	assert.equal(forecast(tell({ plan: "open", jobs: { a: job({ left: [1, 2] }) } }), facts, now).finish, undefined);
	const unsized = forecast(tell({ plan: "fixed", jobs: { a: job({}), b: job({ needs: ["a"], left: [1, 2] }) } }), facts, now);
	assert.equal(unsized.finish, undefined);
	assert.deepEqual(unsized.unknown.toSorted(), ["a", "b"]);

	const done = job({ status: "done", started: at("08:00"), finished: at("09:00") });
	const open = tell({ plan: "fixed", jobs: { a: done, b: done, c: done, d: job({ left: "unknown" }) } });
	assert.deepEqual(forecast(open, facts, now).unknown, ["d"]);
});

test("a replaced job leaves its history on the page", () => {
	const first = tell({ headline: "Under way", jobs: { a: job({}) }, log: [{ kind: "decision", text: "Use one table", job: "a" }] });
	const second = tell({ jobs: { a: null, b: job({}) } }, first);
	assert.deepEqual(Object.keys(second.jobs), ["b"]);
	assert.equal(second.log[0]?.text, "Use one table");
	assert.equal(second.log[0]?.job, undefined);
});

const minute = 60_000;
const quiet: RefreshInput = {
	now: 1000 * minute,
	every: 10,
	updatedAt: 900 * minute,
	sentAt: 0,
	failures: 0,
	state: "working",
	stateSince: 800 * minute,
	stateAtUpdate: "working",
	isNewState: false,
	notable: 0,
	messages: 0,
};

test("the agent is woken for news and never for silence", () => {
	assert.equal(shouldRefresh(quiet), false);
	assert.equal(shouldRefresh({ ...quiet, state: "stopped", stateAtUpdate: "stopped" }), false);

	const news = { ...quiet, notable: 1, messages: 4 };
	assert.equal(shouldRefresh({ ...news, updatedAt: 995 * minute }), false);
	assert.equal(shouldRefresh({ ...news, updatedAt: 990 * minute }), true);

	const chatter = { ...quiet, messages: 4 };
	assert.equal(shouldRefresh({ ...chatter, updatedAt: 985 * minute }), false);
	assert.equal(shouldRefresh({ ...chatter, updatedAt: 970 * minute }), true);
});

test("a stop is reported early, but the gap between two runs is not", () => {
	const stopped: RefreshInput = { ...quiet, updatedAt: 996 * minute, state: "needs-you", isNewState: true };
	assert.equal(shouldRefresh({ ...stopped, stateSince: 999 * minute }), false);
	assert.equal(shouldRefresh({ ...stopped, stateSince: 998 * minute }), true);

	const secondQuestion: RefreshInput = { ...stopped, stateSince: 998 * minute, stateAtUpdate: "needs-you" };
	assert.equal(shouldRefresh(secondQuestion), true);
	const secondStop: RefreshInput = { ...secondQuestion, state: "stopped", stateAtUpdate: "stopped", notable: 1 };
	assert.equal(shouldRefresh(secondStop), false);
	assert.equal(shouldRefresh({ ...secondStop, updatedAt: 990 * minute }), true);
});

test("an unanswered refresh is not repeated at once, and three in a row end the refreshes", () => {
	const news = { ...quiet, notable: 1 };
	assert.equal(shouldRefresh({ ...news, sentAt: 985 * minute }), false);
	assert.equal(shouldRefresh({ ...news, sentAt: 980 * minute }), true);
	assert.equal(shouldRefresh({ ...news, sentAt: 900 * minute, failures: 3 }), false);
});

async function freePort(): Promise<number> {
	const server = createServer().listen(0, "127.0.0.1");
	await new Promise((resolve) => server.once("listening", resolve));
	const address = server.address();
	await new Promise((resolve) => server.close(resolve));
	assert.ok(address !== null && typeof address === "object");
	return address.port;
}

/** Runs the real commands and server against a stand-in for the t3 CLI. */
async function bench(t: TestContext) {
	const root = await mkdtemp(join(tmpdir(), "monitor-thread-"));
	const port = await freePort();
	const origin = `http://127.0.0.1:${port}`;
	const quit = async () => {
		await fetch(`${origin}/quit`, { method: "POST", body: "{}" }).catch(() => {});
		await new Promise((resolve) => setTimeout(resolve, 150));
	};
	t.after(async () => {
		await quit();
		await rm(root, { recursive: true });
	});

	// Answers `t3 thread show` the way T3 Code 0.1.18 does.
	const threadFile = join(root, "thread.json");
	const says = (text: string, run: number, createdBy = "agent") => ({
		role: createdBy === "user" ? "user" : "assistant",
		runId: `run:thread:x:ordinal:${run}`,
		createdBy,
		senderThreadId: null,
		text,
	});
	const setMessages = (messages: object[], state: object = {}, file = threadFile) =>
		writeFile(
			file,
			JSON.stringify({
				thread: {
					threadId: "abcdef12-0000", title: "Checkout rewrite", link: "https://example.com", status: "completed",
					createdAt: at("06:00"), updatedAt: at("11:00"), branch: null, worktreePath: null,
					activeRunId: null, pendingRequestCount: 0, archived: false, settled: false, ...state,
				},
				messages,
			}),
		);
	const t3 = join(root, "t3");
	const writer = join(root, "writer.json");
	const sent = join(root, "sent.txt");
	await setMessages([], {}, writer);
	await writeFile(
		t3,
		`#!/bin/sh\ncase "$2 $3" in\n"show writer") cat "${writer}" ;;\nshow*) cat "${threadFile}" ;;\nsend*) echo "$@" >> "${sent}" ;;\nesac\n`,
	);
	await chmod(t3, 0o755);

	const script = fileURLToPath(new URL("../../skills/monitor-thread/scripts/monitor.ts", import.meta.url));
	const { T3CODE_THREAD_ID: _, ...inherited } = process.env;
	const env: NodeJS.ProcessEnv = { ...inherited, T3CODE_CLI_PATH: t3, MONITOR_THREAD_HOME: join(root, "home"), MONITOR_THREAD_PORT: String(port) };
	const monitor = (args: string[], input = "") =>
		new Promise<{ code: unknown; output: string }>((resolve) => {
			const child = execFile(process.execPath, [script, ...args], { env }, (error, stdout, stderr) =>
				resolve({ code: error?.code ?? 0, output: stdout + stderr }),
			);
			child.stdin?.end(input);
		});
	const page = async () => (await fetch(`${origin}/abcdef12/data.json`)).json();
	const wakes = async () => (await readFile(sent, "utf8").catch(() => "")).split("\n").filter((line) => line !== "");
	return { root, env, writer, says, setMessages, monitor, page, quit, wakes };
}

test("start, pull, update and stop keep one page in step with a thread", async (t) => {
	const { root, says, setMessages, monitor, page } = await bench(t);
	const opening = [says("Rewrite the checkout", 1, "user"), says("The cart is rebuilt", 1)];
	await setMessages(opening);
	const started = await monitor(["start", "abcdef12-0000"]);
	assert.match(started.output, /Rewrite the checkout/);

	const story = { headline: "The cart is rebuilt", jobs: { cart: job({ status: "done" }) } };
	assert.equal((await monitor(["update", "abcdef12"], JSON.stringify(story))).code, 0);
	assert.equal((await page()).headline, "The cart is rebuilt");

	await setMessages([...opening, says("Add refunds", 2, "user"), says("Refunds work", 2)]);
	const pulled = await monitor(["pull", "abcdef12"]);
	assert.match(pulled.output, /Add refunds/);
	assert.doesNotMatch(pulled.output, /Rewrite the checkout/);

	const rejected = await monitor(["update", "abcdef12"], '{"headline": "Refunds work", "jobs": {"refunds": {}}}');
	assert.equal(rejected.code, 1);
	assert.match(rejected.output, /jobs\.refunds needs a name/);
	assert.equal((await page()).headline, "The cart is rebuilt");
	assert.match((await monitor(["pull", "abcdef12"])).output, /Add refunds/);

	await monitor(["update", "abcdef12"], "{}");
	assert.match((await monitor(["pull", "abcdef12"])).output, /New messages: 0/);

	await monitor(["stop", "abcdef12"]);
	assert.equal((await page()).updates.on, false);
	assert.match(await readFile(join(root, "home/abcdef12/transcript.md"), "utf8"), /Refunds work/);
});

test("the digest of a huge thread fits in what an agent harness will show", async (t) => {
	const { says, setMessages, monitor } = await bench(t);
	const long = "A detail that matters. ".repeat(200);
	const runs = Array.from({ length: 300 }, (_, run) => [says(`Request ${run}. ${long}`, run, "user"), says(long, run), says(`Result ${run}. ${long}`, run)]);
	await setMessages(runs.flat());

	const { output } = await monitor(["start", "abcdef12-0000"]);
	assert.ok(output.length < 30_000, `${output.length} characters`);
	assert.match(output, /Request 0\./);
	assert.match(output, /Result 299\./);
});

test("wrong arguments say what was expected and exit with 2", async (t) => {
	const { monitor } = await bench(t);
	const help = await monitor(["--help"]);
	assert.equal(help.code, 0);
	assert.match(help.output, /start <thread id>/);

	for (const [args, expected] of [
		[["begin"], /"begin" is not a command/],
		[["start", "abcdef12-0000", "--every", "soon"], /--every must be a number of minutes.*soon/],
		[["update", "abcdef12"], /update reads JSON from standard input/],
	] as const) {
		const { code, output } = await monitor([...args]);
		assert.equal(code, 2);
		assert.match(output, expected);
	}
});

test("news that came while the server was off wakes the writer once, in a fresh session, when it is free", async (t) => {
	const { root, env, writer, says, setMessages, monitor, page, quit, wakes } = await bench(t);
	env.T3CODE_THREAD_ID = "writer";
	env.MONITOR_THREAD_TICK_MS = "50";
	const someTicks = () => new Promise((resolve) => setTimeout(resolve, 600));

	const opening = [says("Rewrite the checkout", 1, "user"), says("The cart is rebuilt", 1)];
	await setMessages(opening);
	await monitor(["start", "abcdef12-0000"]);
	await monitor(["update", "abcdef12"], '{"headline": "The cart is rebuilt"}');
	await quit();

	const configFile = join(root, "home/abcdef12/config.json");
	const config = JSON.parse(await readFile(configFile, "utf8"));
	await writeFile(configFile, JSON.stringify({ ...config, updatedAt: new Date(Date.now() - 3_600_000).toISOString() }));
	await setMessages([...opening, says("Add refunds", 2, "user")]);

	await setMessages([], { pendingRequestCount: 1 }, writer);
	await monitor(["list"]);
	await someTicks();
	assert.deepEqual(await wakes(), []);
	assert.match((await page()).updates.problem, /until you answer the question/);

	await setMessages([], {}, writer);
	await someTicks();
	const [wake, ...others] = await wakes();
	assert.match(wake ?? "", /^thread send --fresh writer .*pull abcdef12/);
	assert.deepEqual(others, []);
	assert.equal((await page()).updates.problem, undefined);
});

test("a question the page has not covered survives a T3 Code outage", async (t) => {
	const { root, says, setMessages, monitor } = await bench(t);
	const opening = [says("Rewrite the checkout", 1, "user")];
	const cursor = async () => JSON.parse(await readFile(join(root, "home/abcdef12/cursor.json"), "utf8"));
	await setMessages(opening);
	await monitor(["start", "abcdef12-0000"]);
	await monitor(["update", "abcdef12"], '{"headline": "Under way"}');
	const covered = await cursor();

	await setMessages(opening, { pendingRequestCount: 1 });
	await monitor(["pull", "abcdef12"]);
	await writeFile(join(root, "thread.json"), "T3 Code is restarting");
	assert.match((await monitor(["pull", "abcdef12"])).output, /T3 Code did not answer/);
	await monitor(["update", "abcdef12"], "{}");
	assert.deepEqual(await cursor(), covered);

	await setMessages(opening, { pendingRequestCount: 1 });
	assert.match((await monitor(["pull", "abcdef12"])).output, /The thread is waiting for the user/);
});
