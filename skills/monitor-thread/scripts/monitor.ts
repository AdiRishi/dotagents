#!/usr/bin/env node
// Usage:
//   node monitor.ts start <thread id> [--every <minutes>]   begin or resume, and print everything so far
//   node monitor.ts pull <monitor>                          print what is new since the last update
//   node monitor.ts update <monitor> < update.json          change the page, and mark the last pull as covered
//   node monitor.ts stop <monitor>                          stop the updates, and keep the page
//   node monitor.ts list
//
// A monitor's id is printed by start. Needs Node 22.18 or later and the t3 CLI. Uses gh when the thread has
// pull requests on GitHub.
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, openSync } from "node:fs";
import { text } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { home, port, version } from "./server.ts";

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
		["HOME", "PATH", "LANG", "TZ", "T3CODE_CLI_PATH", "T3CODE_HOME", "GH_CONFIG_DIR", "MONITOR_THREAD_HOME", "MONITOR_THREAD_PORT"].flatMap(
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

const { positionals, values } = parseArgs({ allowPositionals: true, options: { every: { type: "string" } } });
const [command, id] = positionals;

try {
	if (command === "list") {
		await ensureServer();
		console.log(await call("/list"));
	} else if (id === undefined || !["start", "pull", "update", "stop"].includes(command ?? "")) {
		console.error("Usage: node monitor.ts start <thread id> [--every <minutes>] | pull | update | stop <monitor> | list");
		process.exitCode = 2;
	} else {
		await ensureServer();
		if (command === "start") {
			const every = values.every === undefined ? undefined : Number(values.every);
			console.log(await call("/start", { threadId: id, reportTo: process.env.T3CODE_THREAD_ID, every }));
		} else if (command === "update") console.log(await call(`/${id}/update`, JSON.parse(await text(process.stdin))));
		else console.log(await call(`/${id}/${command}`));
	}
} catch (error) {
	console.error(error instanceof Error ? error.message : error);
	process.exitCode = 1;
}
