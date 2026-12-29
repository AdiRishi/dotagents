#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, openSync } from "node:fs";
import { text } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { home, port, version } from "./server.ts";

const help = `Usage: node scripts/monitor.ts <command>

Follows a T3 Code thread on a live local web page.

Commands:
  start <thread id> [--every <minutes>]  Begin or resume a monitor, and print a digest of the thread.
                                         Refreshes come at most every 10 minutes unless you set --every.
  pull <monitor>                         Print what is new since the last update.
  update <monitor> < update.json         Change the page, and mark the last pull as covered.
                                         The format is in references/writing.md.
  stop <monitor>                         Stop the updates, and keep the page.
  list                                   Print every monitor as JSON.

A monitor is the 8-character id that start prints and list shows. Starting twice is safe.

Environment:
  MONITOR_THREAD_PORT  Port of the page server (default 4747)
  MONITOR_THREAD_HOME  Where monitors are stored (default ~/.local/state/monitor-thread)

Exit codes: 0 done, 1 the command failed and changed nothing, 2 wrong arguments

Examples:
  node scripts/monitor.ts start 1d643f5f-18dc-4515-a01b-f47cb9986fe9 --every 5
  echo '{"headline": "Refunds work"}' | node scripts/monitor.ts update 1d643f5f`;

const origin = `http://localhost:${port}`;

async function call(path: string, body: unknown = {}): Promise<string> {
	const response = await fetch(origin + path, { method: "POST", body: JSON.stringify(body) });
	const answer = await response.text();
	if (!response.ok) throw new Error(answer);
	return answer;
}

const runningVersion = async () => {
	try {
		const response = await fetch(`${origin}/health`, { signal: AbortSignal.timeout(2_000) });
		return await response.text();
	} catch {
		return undefined;
	}
};

/**
 * Starts a server that outlives the agent. T3 Code runs each agent in a systemd scope and ends every process in it,
 * detached ones included, so on Linux the server gets a unit of its own.
 */
function launchServer() {
	mkdirSync(home, { recursive: true });
	const logFile = `${home}/server.log`;
	const command = [process.execPath, fileURLToPath(new URL("server.ts", import.meta.url)), "serve"];
	// The agent's own environment holds session tokens that a long-lived server has no use for.
	const env = Object.fromEntries(
		["HOME", "PATH", "LANG", "TZ", "T3CODE_CLI_PATH", "T3CODE_HOME", "GH_CONFIG_DIR", "MONITOR_THREAD_HOME", "MONITOR_THREAD_PORT", "MONITOR_THREAD_TICK_MS"].flatMap(
			(name) => (process.env[name] === undefined ? [] : [[name, process.env[name]]]),
		),
	);
	if (process.platform === "linux") {
		const settings = Object.entries(env).map(([name, value]) => `--setenv=${name}=${value}`);
		const output = [`--property=StandardOutput=append:${logFile}`, `--property=StandardError=append:${logFile}`];
		const unit = ["--user", "--quiet", "--collect", "--description=monitor-thread page server", ...settings, ...output];
		if (spawnSync("systemd-run", [...unit, "--", ...command]).status === 0) return;
	}
	const log = openSync(logFile, "a");
	const [program = "", ...args] = command;
	spawn(program, args, { cwd: home, env, detached: true, stdio: ["ignore", log, log] }).unref();
}

/** Starts the server if it is down, and replaces one left running by an older copy of this skill. */
async function ensureServer() {
	const running = await runningVersion();
	if (running === version) return;
	if (running?.startsWith("monitor-thread ")) {
		await call("/quit");
		await sleep(300);
	} else if (running !== undefined)
		throw new Error(`Port ${port} belongs to another program. Set MONITOR_THREAD_PORT to a free port.`);

	launchServer();
	for (let tries = 0; tries < 50; tries++) {
		await sleep(100);
		if ((await runningVersion()) === version) return;
	}
	throw new Error(`The page server did not start. See ${home}/server.log`);
}

class UsageError extends Error {}

function readArguments() {
	const { positionals, values } = parseArgs({
		allowPositionals: true,
		options: { every: { type: "string" }, help: { type: "boolean", short: "h" } },
	});
	const [command, id] = positionals;
	if (values.help) return { command: "help" } as const;
	if (command === "list") return { command } as const;
	if (command !== "start" && command !== "pull" && command !== "update" && command !== "stop")
		throw new UsageError(`${command === undefined ? "A command is required" : `"${command}" is not a command`}. Use start, pull, update, stop or list.`);
	if (id === undefined) throw new UsageError(`${command} needs ${command === "start" ? "a thread id" : "a monitor id. Run list to see them"}.`);
	const every = values.every === undefined ? undefined : Number(values.every);
	if (every !== undefined && !(every >= 1)) throw new UsageError(`--every must be a number of minutes, 1 or more. Received "${values.every}".`);
	return { command, id, every } as const;
}

async function readUpdate(): Promise<unknown> {
	const input = process.stdin.isTTY ? "" : await text(process.stdin);
	try {
		return JSON.parse(input);
	} catch (error) {
		throw new UsageError(`update reads JSON from standard input. ${input.trim() === "" ? "Nothing arrived" : error instanceof Error ? error.message : error}.`);
	}
}

async function run(): Promise<string> {
	const request = readArguments();
	if (request.command === "help") return help;
	const update = request.command === "update" ? await readUpdate() : undefined;
	await ensureServer();
	if (request.command === "list") return call("/list");
	if (request.command === "start")
		return call("/start", { threadId: request.id, reportTo: process.env.T3CODE_THREAD_ID, every: request.every });
	return call(`/${request.id}/${request.command}`, update);
}

try {
	console.log(await run());
} catch (error) {
	const isUsage = error instanceof UsageError || (error instanceof TypeError && "code" in error);
	console.error(`Error: ${error instanceof Error ? error.message : error}${isUsage ? "\nRun node scripts/monitor.ts --help for usage." : ""}`);
	process.exitCode = isUsage ? 2 : 1;
}
