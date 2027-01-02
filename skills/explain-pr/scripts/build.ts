#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const maxBytes = 3_500_000;

const help = `Usage: node scripts/build.ts <body.html> --title <text> --out <dir>

Wrap an HTML fragment in a page for GitHub PR artifacts. Requires agent-browser.
  --title   Document title
  --out     Output directory for page.html and screenshots. Replaces prior build output.
  --help    Show this help

Inspect light.png, dark.png and phone.png. Option images change one control at a time.
Expanded images show the supporting evidence.
Exit codes: 0 passed, 1 build or page error, 2 invalid arguments.`;

function parseOptions() {
	try {
		return parseArgs({
			allowPositionals: true,
			options: { title: { type: "string" }, out: { type: "string" }, help: { type: "boolean" } },
		});
	} catch (error) {
		console.error(error instanceof Error ? error.message : error);
		console.error(help);
		process.exit(2);
	}
}

const { values, positionals } = parseOptions();
if (values.help) {
	console.log(help);
	process.exit(0);
}
const [source] = positionals;
if (!source || positionals.length !== 1 || !values.title || !values.out) {
	console.error(help);
	process.exit(2);
}

const escapeHtml = (text: string) =>
	text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");

const css = readFileSync(new URL("../assets/page.css", import.meta.url), "utf8");
const body = readFileSync(source, "utf8");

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
<main>
${body.trim()}
</main>
</body>
</html>
`;

const faults: Array<string> = [];
const bytes = Buffer.byteLength(page);
if (bytes > maxBytes) faults.push(`The page is ${bytes} bytes. Uploads become unreliable near 4 MB.`);

const out = resolve(values.out);
mkdirSync(out, { recursive: true });
// Screenshots from an earlier build could show states this page no longer has.
for (const name of readdirSync(out)) {
	if (/^(?:light|dark|phone)(?:-expanded|-option-\d+)?(?:-\d+)?\.png$/.test(name)) rmSync(join(out, name));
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
		if (element.localName === "script") found.push("<script> does not run in the viewer. Use static HTML.");
		if (element.localName === "style" && remoteStyle.test(element.textContent ?? "")) found.push("<style> loads a file, which the viewer blocks.");
		for (const { name, value } of element.attributes) {
			if (name.startsWith("on")) found.push(`${tag} has ${name}. Use <details>.`);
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
		found.push(`The page scrolls sideways at ${window.innerWidth}px.`);
	}
	for (const element of document.querySelectorAll("main, main *")) {
		if (!visible(element)) continue;
		const style = getComputedStyle(element);
		if (element instanceof HTMLElement && Number.parseFloat(style.fontSize) < 12 &&
			[...element.childNodes].some(node => node.nodeType === Node.TEXT_NODE && node.textContent?.trim())) {
			found.push(`Text ${label(element)} is smaller than 12px.`);
		}
		if (element.clientHeight > 1 && element.scrollHeight > element.clientHeight + 1 &&
			["hidden", "clip"].includes(style.overflowY) && element.textContent?.trim()) {
			found.push(`<${element.localName}> ${label(element)} clips content vertically.`);
		}
		if (element.clientWidth <= 1 || element.scrollWidth <= element.clientWidth + 1) continue;
		const overflow = style.overflowX;
		if (overflow === "auto" || overflow === "scroll" || (overflow !== "visible" && element.textContent?.trim())) {
			found.push(`<${element.localName}> ${label(element)} hides content at ${window.innerWidth}px. Wrap or shorten it.`);
		}
	}

	for (const svg of document.querySelectorAll<SVGSVGElement>("main svg")) {
		if (!visible(svg)) continue;
		const frame = svg.getBoundingClientRect();
		const texts = [...svg.querySelectorAll("text")].filter(visible);
		if (!svg.matches('[aria-hidden="true"], [aria-label], [aria-labelledby]') && !svg.querySelector("title")) {
			found.push("Give the SVG an accessible name or mark it decorative.");
		}
		const nodes = [...svg.querySelectorAll(".node")].filter(visible).flatMap((node) => {
			const shape = node.querySelector(":scope > rect, :scope > circle, :scope > path.shape");
			return shape === null ? [] : [{ node, box: shape.getBoundingClientRect() }];
		});

		for (const text of texts) {
			const box = text.getBoundingClientRect();
			const matrix = text.getScreenCTM();
			if (matrix === null) continue;
			const size = Number.parseFloat(getComputedStyle(text).fontSize) * Math.hypot(matrix.c, matrix.d);
			if (size < 12) found.push(`Text ${label(text)} renders at ${size.toFixed(1)}px. Enlarge it or simplify the drawing.`);
			if (box.left < frame.left - 1 || box.right > frame.right + 1 || box.top < frame.top - 1 || box.bottom > frame.bottom + 1) {
				found.push(`Text ${label(text)} runs outside its drawing.`);
			}
			const own = nodes.find(({ node }) => node.contains(text));
			if (own !== undefined && (box.left < own.box.left + 3 || box.right > own.box.right - 3 || box.top < own.box.top || box.bottom > own.box.bottom)) {
				found.push(`Text ${label(text)} does not fit its node.`);
			}
			if (own === undefined) {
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

		for (const edge of [...svg.querySelectorAll<SVGGeometryElement>("path.edge, line.edge, polyline.edge")].filter(visible)) {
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
				if (text.closest(".node")) continue;
				const box = text.getBoundingClientRect();
				for (let at = 0; at <= length; at += 1) {
					const point = edge.getPointAtLength(at).matrixTransform(matrix);
					if (point.x > box.left && point.x < box.right && point.y > box.top + 3 && point.y < box.bottom - 3) {
						found.push(`Edge "${edge.getAttribute("d") ?? edge.localName}" runs through text ${label(text)}.`);
						break;
					}
				}
			}
			for (const node of crossed) found.push(`Edge "${edge.getAttribute("d") ?? edge.localName}" runs through node ${label(node)}.`);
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

const issues = new Map<string, string[]>();
const captureViews = (suffix = "") => {
	for (const [name, width, height] of [["light", "1000", "680"], ["dark", "1000", "680"], ["phone", "390", "844"]] as const) {
		browser("set", "viewport", width, height);
		browser("set", "media", name === "dark" ? "dark" : "light", "reduced-motion");
		for (const fault of report(inspect)) {
			const views = issues.get(fault) ?? [];
			views.push(name + suffix);
			issues.set(fault, views);
		}
		browser("screenshot", "--full", join(out, name + suffix + ".png"));
	}
};

try {
	browser("open", pathToFileURL(file).href);
	faults.push(...report(findBlocked));
	captureViews();

	const controls = `document.querySelectorAll('main input[type="radio"], main input[type="checkbox"]')`;
	const count = Number(evaluate(`${controls}.length`));
	const expandable = evaluate('document.querySelector("details:not([open])") !== null');
	if (expandable) {
		evaluate('document.querySelectorAll("details").forEach(d => { d.open = true; }) ?? 0');
		captureViews("-expanded");
	}
	for (let index = 0; index < count; index++) {
		const input = `${controls}[${index}]`;
		if (evaluate(`${input}.matches(':disabled, [type="radio"]:checked')`)) continue;
		evaluate(`${input}.click() ?? 0`);
		captureViews(`-option-${index + 1}`);
		evaluate(`${controls}.forEach(input => { input.checked = input.defaultChecked; }) ?? 0`);
	}
} finally {
	browser("close");
}

console.log(`${file} (${Math.round(bytes / 1024)} KB). Inspect the PNGs in ${out}.`);
for (const [fault, views] of issues) faults.push(`${views.join(", ")}: ${fault}`);
if (faults.length > 0) {
	console.error(`\n${faults.length} to fix:`);
	for (const fault of faults) console.error(`- ${fault}`);
	process.exit(1);
}
console.log('No viewer or layout faults detected. Follow "Check understanding" in SKILL.md before publishing.');
