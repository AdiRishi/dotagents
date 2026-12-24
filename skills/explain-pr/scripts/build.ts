#!/usr/bin/env node
// Usage: node build.ts <body.html> --title <text> --out <dir>
//
// Wraps a page body in assets/page.css, refuses anything GitHub's artifact viewer blocks,
// opens every state in a browser, and reports drawing faults. Writes page.html and
// one screenshot per state to <dir>. Needs Node 22.18 or later and agent-browser.
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const maxBytes = 3_500_000;

const { values, positionals } = parseArgs({
	allowPositionals: true,
	options: { title: { type: "string" }, out: { type: "string" } },
});
const [source] = positionals;
if (source === undefined || values.title === undefined || values.out === undefined) {
	console.error("Usage: node build.ts <body.html> --title <text> --out <dir>");
	process.exit(2);
}

const escapeHtml = (text: string) =>
	text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");

const css = readFileSync(new URL("../assets/page.css", import.meta.url), "utf8");
const body = readFileSync(source, "utf8");

const tip = (id: string, colour: string) =>
	`<marker id="${id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" style="fill:${colour}"/></marker>`;
const tips = [
	tip("tip", "var(--soft)"),
	...["a", "b", "c", "d", "e"].map((pen) => tip(`tip-${pen}`, `var(--pen-${pen})`)),
].join("");

// The viewer's reported policy, so a blocked resource fails here too.
const policy = "default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:";

const page = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<title>${escapeHtml(values.title)}</title>
<style>
${css}</style>
</head>
<body>
<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>${tips}</defs></svg>
<main>
${body.trim()}
</main>
</body>
</html>
`;

const markup = body.replace(/<!--[\s\S]*?-->/g, "");
const words = markup
	.replace(/<(svg|pre|table|style)\b[\s\S]*?<\/\1>|<[^>]+>/g, " ")
	.split(/\s+/)
	.filter(Boolean).length;
const faults: Array<string> = [];
const bytes = Buffer.byteLength(page);
if (bytes > maxBytes) faults.push(`The page is ${bytes} bytes. Uploads become unreliable near 4 MB.`);

const out = resolve(values.out);
mkdirSync(out, { recursive: true });
// Screenshots from an earlier build could show states this page no longer has.
for (const name of readdirSync(out)) {
	if (/^(?:light|dark|phone|focus|scene)-[\d-]+\.png$/.test(name)) rmSync(join(out, name));
}
const file = join(out, "page.html");
writeFileSync(file, page);

const session = `explain-pr-${process.pid}`;
const browser = (...args: ReadonlyArray<string>) =>
	execFileSync("agent-browser", ["--session", session, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

interface Box {
	readonly left: number;
	readonly right: number;
	readonly top: number;
	readonly bottom: number;
}

// This and inspect run in the page, so they can use nothing from this module.
const findBlocked = (): ReadonlyArray<string> => {
	const found: Array<string> = [];
	const remoteStyle = /@import|url\((?!\s*["']?(?:data:|#))/i;
	const embedded = /^\s*(?:data:|#)/i;
	for (const element of document.querySelectorAll("main *")) {
		const tag = `<${element.localName}>`;
		if (element.localName === "script") found.push("<script> does not run in the viewer. Use a scene.");
		if (element.localName === "style" && remoteStyle.test(element.textContent ?? "")) found.push("<style> loads a file, which the viewer blocks.");
		for (const { name, value } of element.attributes) {
			if (name.startsWith("on")) found.push(`${tag} has ${name}. Use a scene or <details>.`);
			else if (name === "style" && remoteStyle.test(value)) found.push(`${tag} loads a file from its style, which the viewer blocks.`);
			else if (name === "href" && element.localName === "a") found.push(`${tag} "${value}" does not open from the viewer. Write the path as text.`);
			else if (name === "srcset") found.push(`${tag} has srcset. Use one src with a data: URI.`);
			else if (/^(?:src|href|xlink:href|poster)$/.test(name) && !embedded.test(value)) {
				found.push(`${tag} loads "${value}", which the viewer blocks. Inline it as a data: URI.`);
			}
		}
	}
	return [...new Set(found)];
};

const inspect = (): ReadonlyArray<string> => {
	const found: Array<string> = [];
	const label = (element: Element) => `"${(element.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 50)}"`;
	const meet = (a: Box, b: Box, slack: number) =>
		a.left < b.right - slack && b.left < a.right - slack && a.top < b.bottom - slack && b.top < a.bottom - slack;
	const visible = (element: Element) => element.getClientRects().length > 0;

	if (document.documentElement.scrollWidth > window.innerWidth + 1) {
		const widest = [...document.querySelectorAll("main *")].find(
			(element) => element.getBoundingClientRect().right > window.innerWidth + 1 && element.closest(".draw, .wide, pre") === null,
		);
		found.push(`The page scrolls sideways at ${window.innerWidth}px${widest ? ` because of <${widest.tagName.toLowerCase()}> ${label(widest)}` : ""}.`);
	}

	for (const svg of document.querySelectorAll<SVGSVGElement>(".draw > svg")) {
		if (!visible(svg)) continue;
		const scale = svg.getBoundingClientRect().width / svg.viewBox.baseVal.width;
		const frame = svg.getBoundingClientRect();
		const texts = [...svg.querySelectorAll("text")].filter(visible);
		const nodes = [...svg.querySelectorAll(".node")].filter(visible).flatMap((node) => {
			const shape = node.querySelector(":scope > rect, :scope > circle, :scope > path.shape");
			return shape === null ? [] : [{ node, box: shape.getBoundingClientRect() }];
		});

		for (const text of texts) {
			const box = text.getBoundingClientRect();
			const size = Number.parseFloat(getComputedStyle(text).fontSize) * scale;
			if (size < 10.5) found.push(`Text ${label(text)} renders at ${size.toFixed(1)}px. Use a smaller viewBox.`);
			if (box.left < frame.left - 1 || box.right > frame.right + 1 || box.top < frame.top - 1 || box.bottom > frame.bottom + 1) {
				found.push(`Text ${label(text)} runs outside its drawing.`);
			}
			const own = nodes.find(({ node }) => node.contains(text));
			if (own !== undefined && (box.left < own.box.left + 3 || box.right > own.box.right - 3 || box.top < own.box.top || box.bottom > own.box.bottom)) {
				found.push(`Text ${label(text)} does not fit its node.`);
			}
			if (own === undefined && text.closest(".dot, .tag") === null) {
				const under = nodes.find(({ box: other }) => meet(box, other, 2));
				if (under !== undefined) found.push(`Note ${label(text)} overlaps node ${label(under.node)}.`);
			}
		}

		texts.forEach((a, index) => {
			for (const b of texts.slice(index + 1)) {
				if (meet(a.getBoundingClientRect(), b.getBoundingClientRect(), 3)) found.push(`Text ${label(a)} overlaps text ${label(b)}.`);
			}
		});

		nodes.forEach((a, index) => {
			for (const b of nodes.slice(index + 1)) {
				if (a.node.contains(b.node) || b.node.contains(a.node)) continue;
				if (meet(a.box, b.box, 1)) found.push(`Node ${label(a.node)} overlaps node ${label(b.node)}.`);
			}
		});

		for (const edge of [...svg.querySelectorAll<SVGPathElement>("path.edge")].filter(visible)) {
			const matrix = edge.getScreenCTM();
			if (matrix === null) continue;
			const length = edge.getTotalLength();
			const crossed = new Set<Element>();
			for (let at = 0; at <= length; at += 3) {
				const point = edge.getPointAtLength(at).matrixTransform(matrix);
				for (const { node, box } of nodes) {
					if (point.x > box.left + 4 && point.x < box.right - 4 && point.y > box.top + 4 && point.y < box.bottom - 4) crossed.add(node);
				}
			}
			for (const text of texts) {
				const box = text.getBoundingClientRect();
				let covered = 0;
				for (let at = 0; at <= length; at += 1) {
					const point = edge.getPointAtLength(at).matrixTransform(matrix);
					if (point.x > box.left && point.x < box.right && point.y > box.top + 3 && point.y < box.bottom - 3) covered += scale;
				}
				const hidesEdge = text.matches(".note") && (edge.compareDocumentPosition(text) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
				if (covered > box.height * 1.6 || (covered > 0 && !hidesEdge && text.closest(".node, .dot") === null)) {
					found.push(`Edge "${edge.getAttribute("d")}" runs through text ${label(text)}.`);
				}
			}
			for (const node of crossed) found.push(`Edge "${edge.getAttribute("d")}" runs through node ${label(node)}.`);
		}
	}
	return [...new Set(found)];
};

const evaluate = (code: string): unknown => {
	const printed: unknown = JSON.parse(browser("eval", `JSON.stringify(${code})`));
	return typeof printed === "string" ? JSON.parse(printed) : printed;
};
const report = (check: () => ReadonlyArray<string>) => {
	const found = evaluate(`(${check.toString()})()`);
	return Array.isArray(found) ? found.map(String) : [];
};

const shots: Array<string> = [];
const shoot = (name: string, selector?: string) => {
	const path = join(out, `${name}.png`);
	browser("screenshot", ...(selector === undefined ? [] : [selector]), path);
	shots.push(path);
};
// One tall image is scaled down until its text is unreadable, so a page becomes slices.
const shootPage = (name: string, width: number) => {
	const height = 1500;
	browser("set", "viewport", String(width), String(height));
	const total = Number(evaluate("document.documentElement.scrollHeight"));
	for (let top = 0, slice = 1; top < total; top += height, slice += 1) {
		if (total - top < height) browser("set", "viewport", String(width), String(total - top));
		evaluate(`window.scrollTo(0, ${top}) ?? 0`);
		shoot(`${name}-${slice}`);
	}
	evaluate("window.scrollTo(0, 0) ?? 0");
};
const at = (state: string, found: ReadonlyArray<string>) => faults.push(...found.map((fault) => `${state}: ${fault}`));

try {
	browser("open", pathToFileURL(file).href);
	browser("set", "viewport", "1100", "900");
	browser("set", "media", "light", "reduced-motion");
	evaluate(`document.querySelectorAll("details").forEach((details) => { details.open = true; }) ?? 0`);
	faults.push(...report(findBlocked));
	at("wide", report(inspect));
	shootPage("light", 1100);

	const scenes = Number(evaluate(`document.querySelectorAll(".scene").length`));
	for (let scene = 0; scene < scenes; scene += 1) {
		const states = evaluate(
			`(() => { const scene = document.querySelectorAll(".scene")[${scene}]; scene.id = "explain-scene-${scene + 1}"; return [...scene.querySelectorAll(".pick input")].map((input) => [input.checked, input.closest("label").textContent.trim()]); })()`,
		);
		if (!Array.isArray(states)) continue;
		for (const [index, [, name]] of states.entries()) {
			evaluate(`document.querySelectorAll(".scene")[${scene}].querySelectorAll(".pick input")[${index}].click() ?? 0`);
			at(`scene ${scene + 1}, "${name}"`, report(inspect));
			shoot(`scene-${scene + 1}-${index + 1}`, `#explain-scene-${scene + 1}`);
		}
		const initial = states.findIndex(([checked]) => checked);
		if (initial === -1 && states.length > 0) faults.push(`scene ${scene + 1}: No state is checked, so every state shows at once.`);
		else if (initial >= 0) evaluate(`document.querySelectorAll(".scene")[${scene}].querySelectorAll(".pick input")[${initial}].click() ?? 0`);
	}

	const focuses = Number(evaluate(`document.querySelectorAll(".key input[class]").length`));
	const before = ".scene:has(.key) .pick .s1";
	const startsBefore = focuses > 0 && evaluate(`document.querySelector("${before}")?.checked ?? false`) === true;
	if (startsBefore) evaluate(`document.querySelector(".scene:has(.key) .pick .s2")?.click() ?? 0`);
	for (let focus = 0; focus < focuses; focus += 1) {
		evaluate(`document.querySelectorAll(".key input[class]")[${focus}].click() ?? 0`);
		shoot(`focus-${focus + 1}`, ".scene:has(.key) .draw");
	}
	evaluate(`document.querySelector(".key .all input")?.click() ?? 0`);
	if (startsBefore) evaluate(`document.querySelector("${before}").click() ?? 0`);

	browser("set", "media", "dark", "reduced-motion");
	shootPage("dark", 1100);
	browser("set", "media", "light", "reduced-motion");
	shootPage("phone", 390);
	at("phone", report(inspect));
} finally {
	browser("close");
}

console.log(`${file} (${Math.round(bytes / 1024)} KB, ${words} words of prose)`);
for (const shot of shots) console.log(shot);
if (faults.length > 0) {
	console.error(`\n${faults.length} to fix:`);
	for (const fault of faults) console.error(`- ${fault}`);
	process.exit(1);
}
console.log("\nNo faults found. Read every screenshot before you publish.");
