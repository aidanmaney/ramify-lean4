#!/usr/bin/env node
// PUBLISH — Lean proofs → a static Ramify site, and single-file exports.
//
//   node scripts/publish.mjs [options] <file.lean>...
//
// Lean runs ONCE, here, on the author's machine: `ppharness --widget-data`
// elaborates each file and emits every proof with the data only the widget
// used to carry (diagnostics, tactic tokens, the declaration header, and the
// tagged goals and token hovers BAKED to plain popups). This script turns
// each file's records into one versioned payload and writes a site that any
// static host (GitHub Pages) serves as is:
//
//   <out>/index.html          a card per published file (thumbs.mjs draws the pictures)
//   <out>/cards.json          what each card shows: file, featured proof, the hero
//   <out>/view.html           the viewer: view.html#file=<name>&proof=<decl>
//   <out>/viewer-<hash>.js    the viewer bundle, shared and cache-safe
//   <out>/data/<name>.json    one payload per source file (format version 1)
//   <out>/export/<name>.html  the same file as ONE self-contained page
//
// Options
//   --out DIR         where the site goes (default: ../site, the repo's site/)
//   --single FILE     also write the FIRST file's single-file export to FILE
//   --no-exports      skip <out>/export/
//   --no-traces       skip B4's automation traces (one extra elaboration/file)
//   --no-lint         skip D4's Mathlib linters
//   --list FILE       publish the sources FILE names, one per line, in that
//                     order (paths relative to FILE; `#` comments) — the
//                     site's own list is demos/site.txt; a line may name
//                     the proof its card opens (`Cantor.lean cantor`) and,
//                     after ` = `, the card's title where the file's own is
//                     long (`Euclid.lean infinitude_of_primes = Infinitely
//                     many primes`); `@hero <name>` is the file the index
//                     opens with, and what follows a line `@unlisted` is
//                     published without a card (its old links keep working)
//   --cache DIR       keep each file's ppharness output in DIR/<name>.ndjson and
//                     reuse it while it is newer than the source (iteration)
//   --ndjson F=SRC    use an existing ppharness --widget-data output F for the
//                     source SRC instead of running Lean (tests, CI)
//   --playground LIST also bake the playground's theorems (demos/playground.txt)
//                     with `playgroundbake` into <out>/playground/<name>.json,
//                     write <out>/playground.html and put a Playground card at
//                     the top of the index; fails over PLAYGROUND_BUDGET (2 MB
//                     gzipped). With no source files, ONLY the playground is
//                     (re)written. `--cache DIR` keeps the bakes too.
//   --live-base URL   where the playground's live tier is served (the folder
//                     scripts/wasm/package-live.mjs writes), as a meta tag in
//                     playground.html; default `live/` (serve-playground.mjs)
//
// Lean must be built: `cd lean && lake build ppharness` (this script runs it,
// too). A file that `import Mathlib`s needs Mathlib's oleans (`lake exe cache
// get`), exactly as gen.sh does.
import { execFileSync } from "node:child_process";
import zlib from "node:zlib";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const web = path.resolve(here, "..");
const repo = path.resolve(web, "..");
const leanDir = path.join(repo, "lean");

export const PAYLOAD_VERSION = 1;

// ---------------------------------------------------------------- arguments

function parseArgs(argv) {
  const o = {
    out: path.join(repo, "site"),
    single: null,
    exports: true,
    traces: true,
    lint: true,
    cache: null,
    ndjson: new Map(),
    files: [],
    /** Index-page group headings, keyed by the index of the first file. */
    groups: new Map(),
    /** Sources published without a card (after `@unlisted`), by path. */
    unlisted: new Set(),
    /** The proof a file's card opens and pictures, by source path. */
    featured: new Map(),
    titles: new Map(),
    starts: new Map(),
    /** The file (by published name) whose viewer the index opens with. */
    hero: null,
    /** The playground's theorem list (`--playground`), else null. */
    playground: null,
    /** Where the playground's live tier lives (`--live-base`, a URL or a path
     relative to the page): written into playground.html as a meta tag. */
    liveBase: "live/",
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === "--out") o.out = path.resolve(val());
    else if (a === "--single") o.single = path.resolve(val());
    else if (a === "--no-exports") o.exports = false;
    else if (a === "--no-traces") o.traces = false;
    else if (a === "--no-lint") o.lint = false;
    else if (a === "--cache") o.cache = path.resolve(val());
    else if (a === "--playground") o.playground = path.resolve(val());
    else if (a === "--live-base") o.liveBase = val();
    else if (a === "--list") {
      // One source per line, relative to the list; `#` starts a comment.
      const list = path.resolve(val());
      let unlisted = false;
      for (const line of fs.readFileSync(list, "utf8").split("\n")) {
        // `## Heading` starts a group on the index page.
        const g = /^##\s+(.+)$/.exec(line.trim());
        if (g) {
          o.groups.set(o.files.length, g[1].trim());
          continue;
        }
        // `@hero <name>` picks the index's opening picture.
        const h = /^@hero\s+(\S+)/.exec(line.trim());
        if (h) {
          o.hero = h[1];
          continue;
        }
        // `@unlisted`: the rest is published, with no card on the index and
        // no row in the playground's picker.
        if (line.trim() === "@unlisted") {
          unlisted = true;
          continue;
        }
        // `<file.lean> [proof] [= Title]`: the proof names the file's card,
        // the title stands in for the file's own on the card and in the
        // playground's picker (a ` # comment` ends the line).
        const [spec, ...titled] = line.replace(/(^|\s)#.*/, "").split(" = ");
        // `comments=in-place`: how that proof opens in the viewer where the
        // link does not say (the reader can still change it)
        const words = spec.trim().split(/\s+/);
        const opts = new Map(words.filter((w) => w.includes("=")).map((w) => w.split("=")));
        const [f, proof] = words.filter((w) => !w.includes("="));
        if (!f) continue;
        const abs = path.resolve(path.dirname(list), f);
        o.files.push(abs);
        if (unlisted) o.unlisted.add(abs);
        if (proof) o.featured.set(abs, proof);
        if (opts.has("comments")) o.starts.set(abs, { comments: opts.get("comments") });
        const title = titled.join(" = ").trim();
        if (title) o.titles.set(abs, title);
      }
    }
    else if (a === "--ndjson") {
      const [f, src] = val().split("=");
      if (!src) throw new Error("--ndjson takes OUTPUT=SOURCE");
      o.ndjson.set(path.resolve(src), path.resolve(f));
      o.files.push(path.resolve(src));
    } else if (a.startsWith("--")) throw new Error(`unknown option ${a}`);
    else o.files.push(path.resolve(a));
  }
  if (o.files.length === 0 && !o.playground)
    throw new Error("usage: publish.mjs [options] <file.lean>...");
  return o;
}

// ------------------------------------------------------------------- Lean

let built = false;
function runHarness(file, o) {
  if (!built) {
    console.log("building ppharness…");
    execFileSync("lake", ["build", "ppharness"], { cwd: leanDir, stdio: "inherit" });
    built = true;
  }
  const args = [file, "--widget-data"];
  if (o.traces) args.push("--traces");
  if (o.lint) args.push("--lint");
  console.log(`elaborating ${path.relative(repo, file)}…`);
  return execFileSync(
    "lake",
    ["env", path.join(leanDir, ".lake/build/bin/ppharness"), ...args],
    { cwd: leanDir, maxBuffer: 1 << 30, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  );
}

function harnessOutput(file, name, o) {
  const given = o.ndjson.get(file);
  if (given) return fs.readFileSync(given, "utf8");
  if (o.cache) {
    const c = path.join(o.cache, `${name}.ndjson`);
    if (fs.existsSync(c) && fs.statSync(c).mtimeMs > fs.statSync(file).mtimeMs)
      return fs.readFileSync(c, "utf8");
    const out = runHarness(file, o);
    fs.mkdirSync(o.cache, { recursive: true });
    fs.writeFileSync(c, out);
    return out;
  }
  return runHarness(file, o);
}

// ---------------------------------------------------------------- payload

/** Every `{h}` tag in a baked tagged text, visited. */
function eachTag(tt, f) {
  if (!tt || typeof tt !== "object") return;
  if (Array.isArray(tt.append)) for (const t of tt.append) eachTag(t, f);
  else if (Array.isArray(tt.tag)) {
    f(tt.tag[0]);
    eachTag(tt.tag[1], f);
  }
}

/** One file's records → its payload. Each record carries its own `hovers`
 table; they are interned into ONE per file (a docstring three proofs hover
 is stored once) and every tag's `h` is renumbered into it. */
export function buildPayload(ndjson, displayPath, source) {
  const table = [];
  const index = new Map();
  const intern = (p) => {
    const key = JSON.stringify(p);
    let k = index.get(key);
    if (k === undefined) {
      k = table.length;
      table.push(p);
      index.set(key, k);
    }
    return k;
  };
  const proofs = [];
  for (const line of ndjson.split("\n")) {
    if (!line.trim()) continue;
    const { data } = JSON.parse(line);
    const proof = data.proof;
    const local = proof.hovers ?? [];
    delete proof.hovers;
    const remap = (tag) => {
      if (tag && typeof tag.h === "number") tag.h = intern(local[tag.h] ?? {});
    };
    for (const g of proof.taggedGoals ?? []) {
      eachTag(g.goal.type, remap);
      for (const h of g.goal.hyps ?? []) {
        eachTag(h.type, remap);
        eachTag(h.val, remap);
      }
    }
    for (const t of proof.tokenInfos ?? []) eachTag(t.code, remap);
    proofs.push({ name: data.name ?? null, index: data.index, proof });
  }
  return { version: PAYLOAD_VERSION, file: displayPath, source, hovers: table, proofs };
}

// ------------------------------------------------------------------ pages

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** JSON or JS that sits inside a <script> element: `</script` and `<!--`
 must not appear in it. In JSON every `<` can be `<`; in the bundle the
 sequence is only ever inside a string or regex, where `<\/` reads the same. */
const jsonInScript = (j) => JSON.stringify(j).replace(/</g, "\\u003c");
const jsInScript = (js) => js.replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--");

// Paint before the bundle runs: the remembered pick (or the system's) decides
// the background, so a dark reader does not see a white flash. The bundle's
// own theme module takes over from there (same storage key).
const THEME_BOOT = `<script>try{var t=localStorage.getItem("ramify-viewer-theme");if(t)document.documentElement.dataset.theme=t}catch(e){}</script>`;
const BOOT_CSS = `
:root { color-scheme: light dark; --page-bg: #ffffff; --page-fg: #1f2328; }
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) { --page-bg: #1b1d22; --page-fg: #d5d8dd; }
}
:root[data-theme="dark"] { --page-bg: #1b1d22; --page-fg: #d5d8dd; }
html, body { background: var(--page-bg); color: var(--page-fg); }`;

function viewerPage({ title, script, payload, description = "A Lean proof drawn as a tree with Ramify.", head = "" }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
${head}${payload ? "" : '<link rel="icon" type="image/svg+xml" href="favicon.svg">\n'}${THEME_BOOT}
<style>${BOOT_CSS}</style>
</head>
<body>
<div id="root"></div>
${payload ? `<script type="application/json" id="ramify-payload">${jsonInScript(payload)}</script>\n` : ""}${script}
</body>
</html>
`;
}

/** A file's own introduction: the `# Title` and first paragraph of its
 leading `/-! … -/` module doc, if it has one. */
export function fileDoc(source) {
  // Leading whitespace, imports and ordinary `/- … -/` comments (a copyright
  // header) may come first; the module doc is the first `/-! … -/`.
  const m = /^(?:\s|import[^\n]*\n|\/-(?!!)[\s\S]*?-\/)*\/-!([\s\S]*?)-\//.exec(source);
  if (!m) return null;
  const body = m[1].trim();
  const t = /^#\s+(.+)$/m.exec(body);
  if (!t) return null;
  const rest = body.slice(t.index + t[0].length).trim();
  const blurb = rest.split(/\n\s*\n/)[0].replace(/\s+/g, " ").trim();
  return { title: t[1].trim(), blurb };
}

/** The little Markdown a blurb uses: `code`, **bold** and [links](https://…),
 escaped first. */
const inlineMd = (s) =>
  esc(s)
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>')
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");

/** The slug of the proof a file's card opens: the one the list named, else
 the file's longest (its main theorem, as a rule). */
function featuredProof(payload, named, display) {
  const slug = (p) => p.name ?? `@${p.index}`;
  if (named) {
    if (payload.proofs.some((p) => slug(p) === named)) return named;
    console.warn(`${display}: no proof named ${named} — the card opens the longest`);
  }
  const steps = (p) => p.proof.steps?.length ?? 0;
  return slug(payload.proofs.reduce((a, b) => (steps(b) > steps(a) ? b : a)));
}

const viewHref = (file, proof) =>
  `view.html#file=${encodeURIComponent(file)}&amp;proof=${encodeURIComponent(proof)}`;

function indexPage(entries, hero, pg = null) {
  const pic = (base, alt) =>
    `<img class="lt" src="thumbs/${base}-light.webp" alt="${esc(alt)}" loading="lazy" onerror="this.parentNode.classList.add('none')"><img class="dk" src="thumbs/${base}-dark.webp" alt="" loading="lazy">`;
  const card = (e) => {
    const doc = fileDoc(e.payload.source);
    const title = e.title ?? (doc ? doc.title : e.payload.file);
    const tip = doc?.blurb ? doc.blurb.replace(/[`*]|\]\([^)]*\)|\[/g, "") : e.payload.file;
    const dl = e.exportBytes
      ? `<a class="dl" href="export/${encodeURIComponent(e.name)}.html" download title="One-file copy (${kb(e.exportBytes)})" aria-label="Download ${esc(title)} as one file">${DOWNLOAD_SVG}</a>`
      : "";
    return `<div class="card">
<a class="go" href="${viewHref(e.name, e.featured)}" title="${esc(tip)}"><span class="thumb">${pic(e.name, `The proof tree of ${e.featured}`)}</span>
<span class="cap"><span class="t">${inlineMd(title)}</span></span></a>${dl}
</div>`;
  };
  const groups = [];
  for (const e of entries) {
    if (e.group || groups.length === 0) groups.push({ head: e.group ?? null, items: [] });
    groups.at(-1).items.push(e);
  }
  // The playground is the hero where there is one, as a PICTURE: the page on
  // the list's first theorem (Cantor) with its proof finished, drawn by
  // thumbs.mjs. Nothing on the index is live or takes input; the picture is a
  // link into the full playground, which opens on that finished proof. THE PAGE'S WHOLE PROSE is the headline, the two
  // pictures' buttons and the cards' titles. The VS Code picture comes
  // second and goes to the release; the published proofs last, each card
  // opening the viewer.
  const vscode = `<a class="hero" href="${RELEASE_URL}">${pic("hero", `${hero.featured} as a Ramify tree in VS Code`)}<span class="open">Install for VS Code</span></a>`;
  // THE PLAYGROUND IS THE ONE OFFER (owner, 2026-12-23: "only let the
  // playground be the main offer on the website"): VS Code stays a link in
  // the header and the footer, and its picture is drawn only on a site with
  // no playground.
  const top = pg
    ? `<a class="hero" href="playground.html">${pic("playground", "The playground: a finished proof and its tree")}<span class="open">Open the playground</span></a>`
    : vscode;
  // THE GALLERY IS SHORT AND ALL SHOWN (owner, 2026-12-22: "less is more …
  // I'd rather cut proofs than show off un-elucidating stuff"), best known and
  // most accessible first. What was cut is `@unlisted` in the list.
  const body = `<div class="gallery">
${groups
  .map((g, i) => `${g.head || (i === 0 && pg) ? `<h2>${inlineMd(g.head ?? "Read a proof")}</h2>\n` : ""}<div class="grid${pg ? " small" : ""}">\n${g.items.map(card).join("\n")}\n</div>`)
  .join("\n")}
</div>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Ramify: a tree-based editor for Lean 4 proofs</title>
<meta name="description" content="Lean 4 proofs drawn as interactive trees with Ramify.">
<link rel="icon" type="image/svg+xml" href="favicon.svg">
${THEME_BOOT}
<style>${BOOT_CSS}
/* The owner's own style (his slides, 2026-12-22): Averia Serif Libre, big
   centred titles in one blue, grey text on white, room, and nothing drawn
   round anything. --title is for LARGE text only (3.6:1 on white); --link is
   the same hue darkened to 4.5:1 for text at reading size. */
@font-face { font-family: "Averia Serif Libre"; src: url(fonts/averia-serif-libre-latin-300-normal.woff2) format("woff2"); font-weight: 300; font-style: normal; font-display: swap; }
:root { --page-fg: #595959; --line: #d9d9d9; --card-shadow: 0 1px 2px rgba(0,0,0,.10), 0 6px 16px rgba(0,0,0,.10); --card-lift: 0 2px 4px rgba(0,0,0,.12), 0 14px 28px rgba(0,0,0,.16); --dim: #6b6b6b; --title: #4285f4; --link: #2a6fe8; --code: #188038; }
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) { --page-fg: #c4c6cb; --line: #3b3f47; --card-shadow: 0 1px 2px rgba(0,0,0,.5), 0 6px 16px rgba(0,0,0,.45); --card-lift: 0 2px 4px rgba(0,0,0,.55), 0 14px 28px rgba(0,0,0,.6); --dim: #a0a4ab; --title: #6ea1f7; --link: #8ab4f8; --code: #6cc487; }
  :root:not([data-theme="light"]) .lt { display: none; }
  :root:not([data-theme="light"]) .dk { display: block; }
}
:root[data-theme="dark"] { --page-fg: #c4c6cb; --line: #3b3f47; --card-shadow: 0 1px 2px rgba(0,0,0,.5), 0 6px 16px rgba(0,0,0,.45); --card-lift: 0 2px 4px rgba(0,0,0,.55), 0 14px 28px rgba(0,0,0,.6); --dim: #a0a4ab; --title: #6ea1f7; --link: #8ab4f8; --code: #6cc487; }
:root[data-theme="dark"] .lt { display: none; }
:root[data-theme="dark"] .dk { display: block; }
body { margin: 0; font: 300 17px/1.6 "Averia Serif Libre", Georgia, "Times New Roman", serif; }
a { color: var(--link); text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 3px; }
.top { display: flex; justify-content: flex-end; align-items: center; gap: 18px; max-width: 1040px; margin: 0 auto; padding: 14px 16px 0; }
#theme { background: none; border: 0; color: var(--dim); width: 30px; height: 30px; cursor: pointer; display: grid; place-items: center; }
main { max-width: 1040px; margin: 0 auto; padding: 0 16px 80px; }
h1 { font-size: clamp(44px, 8vw, 76px); line-height: 1.1; font-weight: 300; color: var(--title); text-align: center; margin: clamp(0px, 1.5vh, 24px) 0 0; }
.sub { font-size: clamp(18px, 3vw, 26px); line-height: 1.35; text-align: center; text-wrap: balance; margin: 4px 0 clamp(20px, 3vh, 36px); }
.hero { display: block; text-align: center; }
/* the picture gives way to the window's height, so the title above it and the link under it are on the first screen with it */
.hero img { display: block; width: min(100%, max(560px, (100svh - 268px) * 1.72)); margin: 0 auto; height: auto; box-sizing: border-box; border: 1px solid var(--line); border-radius: 12px; box-shadow: var(--card-shadow); }
.hero .dk, .thumb .dk { display: none; }
.hero .open { display: inline-block; margin-top: 14px; font-size: 20px; }
.hero + .hero { margin-top: 88px; }
.hero + .gallery { margin-top: 96px; }
.hero + .gallery > h2:first-child { margin-top: 0; }
h2 { font-size: clamp(22px, 3.2vw, 30px); font-weight: 300; color: var(--title); text-align: center; margin: 88px 0 28px; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 36px 28px; }
.grid.small { grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); }
.grid.small .thumb { height: 150px; }
.card { position: relative; }
.thumb { border: 1px solid var(--line); border-radius: 12px; box-sizing: border-box; background: var(--page-bg); box-shadow: var(--card-shadow); }
.go .thumb { transition: transform .2s, box-shadow .2s; }
.go:hover .thumb, .go:focus-visible .thumb { transform: translateY(-3px); box-shadow: var(--card-lift); }
.go { display: block; text-decoration: none; }
.thumb { display: block; height: 220px; overflow: hidden; }
.thumb img { width: 100%; height: 100%; object-fit: cover; object-position: 50% 0; transition: object-position 4s ease-in-out; }
.go:hover .thumb img, .go:focus-visible .thumb img { object-position: 50% 100%; transition-duration: 6s; }
.thumb.none img, .hero.none img { display: none !important; }
.hero.none { min-height: 160px; }
.cap { display: block; text-align: center; padding: 10px 4px 0; }
.t { text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 3px; }
.t code { font: 14px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: var(--code); }
.dl { position: absolute; top: 4px; right: 4px; width: 28px; height: 28px; display: grid; place-items: center; background: var(--page-bg); color: var(--dim); opacity: 0; transition: opacity .15s; }
.card:hover .dl, .dl:focus-visible { opacity: 1; }
.dl:hover { color: var(--link); }
footer { max-width: 1040px; margin: 0 auto; padding: 0 16px 48px; color: var(--dim); font-size: 15px; text-align: center; }
footer a { color: inherit; }
@media (prefers-reduced-motion: reduce) { .thumb img, .go .thumb { transition: none !important; } .go:hover .thumb img { object-position: 50% 0; } }
@media (hover: none) { .dl { opacity: 1; } }
</style>
</head>
<body>
<header class="top">
<a href="${RELEASE_URL}">Install for VS Code</a>
<button id="theme" type="button" aria-label="Switch theme" title="Switch theme"><svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="5.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M7 1.5a5.5 5.5 0 0 1 0 11z" fill="currentColor"/></svg></button>
</header>
<main>
<h1>Ramify</h1>
<p class="sub">A tree-based editor for Lean 4 proofs</p>
${top}
${body}
</main>
<footer><a href="${RELEASE_URL}">Install for VS Code</a> · <a href="${INSTALL_URL}">Install guide</a> · <a href="${REPO_URL}">Source</a></footer>
<script>
document.getElementById("theme").onclick = function () {
  var r = document.documentElement, dark = r.dataset.theme ? r.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  r.dataset.theme = dark ? "light" : "dark";
  try { localStorage.setItem("ramify-viewer-theme", r.dataset.theme); } catch (e) {}
};
</script>
</body>
</html>
`;
}

const REPO_URL = "https://github.com/aidanmaney/ramify-lean4";
const RELEASE_URL = `${REPO_URL}/releases/latest`;
const INSTALL_URL = `${REPO_URL}/blob/main/INSTALL.md`;
const DOWNLOAD_SVG = `<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 2v7M4 6.5 7 9.5l3-3M2.5 12h9"/></svg>`;

const kb = (n) => `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;

// ------------------------------------------------------------------ bundle

/** One entry, code-split: `{entry, files: name → text}`, names content-hashed
 (`<prefix>-<hash>.js`, chunks `<prefix>-chunk-<hash>.js`). */
async function bundleSplit(entry, prefix) {
  const req = createRequire(path.join(web, "package.json"));
  const { build } = await import(pathToFileURL(req.resolve("esbuild")).href);
  const res = await build({
    entryPoints: [path.join(web, entry)],
    bundle: true,
    splitting: true,
    format: "esm",
    outdir: path.join(web, ".split-out"),
    entryNames: `${prefix}-[hash]`,
    chunkNames: `${prefix}-chunk-[hash]`,
    jsx: "automatic",
    minify: true,
    write: false,
    metafile: true,
    target: "es2022",
    define: { "process.env.NODE_ENV": '"production"' },
    logLevel: "warning",
  });
  const files = new Map(res.outputFiles.map((f) => [path.basename(f.path), f.text]));
  const [entryOut, meta] = Object.entries(res.metafile.outputs).find(([, v]) => v.entryPoint);
  // what the page loads up front: the entry and the chunks it imports statically
  const eager = new Set([path.basename(entryOut), ...meta.imports.filter((i) => i.kind === "import-statement").map((i) => path.basename(i.path))]);
  return { entry: path.basename(entryOut), files, eager };
}

async function bundleViewer(entry = "src/viewerMain.tsx") {
  const req = createRequire(path.join(web, "package.json"));
  const { build } = await import(pathToFileURL(req.resolve("esbuild")).href);
  const res = await build({
    entryPoints: [path.join(web, entry)],
    bundle: true,
    format: "esm",
    jsx: "automatic",
    minify: true,
    write: false,
    target: "es2022",
    define: { "process.env.NODE_ENV": '"production"' },
    logLevel: "warning",
  });
  return res.outputFiles[0].text;
}

// -------------------------------------------------------------- playground

/** The bake format this script writes; `web/src/playgroundAnswer.ts` reads
 exactly this (`PLAYGROUND_VERSION`) — bump both together. */
export const PLAYGROUND_VERSION = 1;
/** The playground's data, gzipped, may not exceed this. */
export const PLAYGROUND_BUDGET = 2 * 1024 * 1024;

let bakerBuilt = false;
function runBaker(file, out) {
  if (!bakerBuilt) {
    console.log("building playgroundbake…");
    execFileSync("lake", ["build", "playgroundbake"], { cwd: leanDir, stdio: "inherit" });
    bakerBuilt = true;
  }
  console.log(`baking ${path.relative(repo, file)}…`);
  execFileSync("lake", ["env", path.join(leanDir, ".lake/build/bin/playgroundbake"), out, file], {
    cwd: leanDir,
    stdio: ["ignore", "inherit", "inherit"],
  });
}

/** One theorem's bake: from the cache while it is newer than the source and
 the baker, else from `playgroundbake`. */
function bakeOf(file, name, o) {
  const bin = path.join(leanDir, ".lake/build/bin/playgroundbake");
  if (o.cache) {
    const c = path.join(o.cache, `playground-${name}.json`);
    const fresh =
      fs.existsSync(c) &&
      fs.statSync(c).mtimeMs > fs.statSync(file).mtimeMs &&
      (!fs.existsSync(bin) || fs.statSync(c).mtimeMs > fs.statSync(bin).mtimeMs);
    if (!fresh) {
      fs.mkdirSync(o.cache, { recursive: true });
      runBaker(file, c);
    }
    return JSON.parse(fs.readFileSync(c, "utf8"));
  }
  const tmp = path.join(fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "ramify-pg-")), "bake.json");
  runBaker(file, tmp);
  return JSON.parse(fs.readFileSync(tmp, "utf8"));
}

/** The theorem's OWN solution, typed line by line as the file writes it
 (`·` dropped, each line on the first open goal — Lean's main goal), must
 close the proof in the page's own client (`playgroundAnswer.ts`, through the
 probes' bundle): a bake that cannot replay its worked proof is a broken demo.
 Returns null, or what went wrong. */
async function replaySolution(lib, bake, source) {
  const at = source.indexOf(":= by");
  // one entry per tactic: a line indented past the previous tactic's own
  // column continues it (`have h : t :=` with its term on the next line)
  const items = [];
  for (const raw of source.slice(at + 5).split("\n")) {
    const code = raw.replace(/--.*$/, "");
    if (!code.trim()) continue;
    const indent = code.search(/\S/);
    const bullet = /^\s*·\s*/.exec(code);
    const text = code.slice(bullet ? bullet[0].length : 0).trim();
    const prev = items[items.length - 1];
    if (prev && !bullet && indent > prev.col) prev.text += ` ${text}`;
    else items.push({ col: bullet ? bullet[0].length : indent, text });
  }
  const lines = items.map((i) => i.text).filter(Boolean);
  const t = lib.loadTable(lib.checkBake(bake));
  const answer = lib.makeAnswer([lib.bakedEngine(t)]);
  const attempts = [];
  let built = lib.buildProof(t, attempts, bake.theorem);
  for (const line of lines) {
    const g = built.open[0];
    if (!g) return `no goal left for \`${line}\``;
    const r = await lib.play(t, answer, g.state, g.aliases, line);
    if (r.kind !== "ok") return `\`${line}\` is ${r.kind}${r.error ? `: ${r.error.split("\n")[0]}` : ""}`;
    attempts.push({ occ: g.occ, play: r });
    built = lib.buildProof(t, attempts, bake.theorem);
  }
  return built.closed ? null : `${built.open.length} goal(s) left open`;
}

/** The solution as the EDITOR reads it (playgroundText.ts): the file's own
 proof body, indentation, bullets and all, under the page's header line,
 replayed through the baked table alone. Null when it closes, else why. */
async function replaySolutionText(lib, bake, source) {
  const header = `theorem ${bake.theorem} : ${bake.statement} := by`;
  const doc = lib.startDoc(header, source, "solved");
  const t = lib.loadTable(lib.checkBake(bake));
  const answer = lib.makeAnswer([lib.bakedEngine(t)]);
  const run = await lib.replayText(t, answer, doc, new Map());
  const built = lib.buildProof(t, run.attempts, bake.theorem);
  if (built.closed) return null;
  const notes = run.editorDiagnostics.filter((d) => d.severity <= 2).map((d) => `line ${d.range.start.line}: ${d.message.split("\n")[0]}`);
  return `${built.open.length} goal(s) left open${notes.length ? ` (${notes.join("; ")})` : ""}`;
}

/** `--playground LIST`: every theorem's bake → `<out>/playground/`, its index,
 the page and its bundle. Returns what the index card needs. */
async function publishPlayground(o) {
  // One file per line; `## Heading` starts a group in the page's picker.
  const files = [];
  const groupOf = new Map();
  let group = null;
  for (const line of fs.readFileSync(o.playground, "utf8").split("\n")) {
    const g = /^##\s+(.+)$/.exec(line.trim());
    if (g) {
      group = g[1].trim();
      continue;
    }
    const f = line.replace(/#.*/, "").trim();
    if (!f) continue;
    const abs = path.resolve(path.dirname(o.playground), f);
    files.push(abs);
    if (group) groupOf.set(abs, group);
  }
  const dir = path.join(o.out, "playground");
  fs.mkdirSync(dir, { recursive: true });
  const gz = (b) => zlib.gzipSync(b, { level: 9 }).length;
  const { ensureLib } = await import(pathToFileURL(path.join(web, "probe/bundle.mjs")).href);
  const lib = await import(pathToFileURL(await ensureLib()).href);
  const theorems = [];
  const sources = new Map();
  const rows = [];
  let dataGz = 0;
  for (const file of files) {
    const name = path.basename(file, ".lean");
    const bake = bakeOf(file, name, o);
    if (bake.playgroundVersion !== PLAYGROUND_VERSION)
      throw new Error(`${name}: bake format ${bake.playgroundVersion}, this script writes ${PLAYGROUND_VERSION}`);
    const source = fs.readFileSync(file, "utf8");
    sources.set(name, source);
    const broken =
      (await replaySolution(lib, bake, source)) ??
      (await replaySolutionText(lib, bake, source).then((why) => why && `as text in the editor: ${why}`));
    if (broken) throw new Error(`${name}: its own solution does not replay in the page — ${broken}`);
    const doc = fileDoc(source);
    const title = doc?.title ?? bake.theorem;
    const blurb = doc?.blurb ?? "";
    // `source`: the file's text, which the opt-in live Lean elaborates (helper
    // `def`s and the theorem) before it answers a tactic the bake lacks
    const json = JSON.stringify({ ...bake, title, blurb, file: path.relative(repo, file).split(path.sep).join("/"), source });
    fs.writeFileSync(path.join(dir, `${name}.json`), json);
    const z = gz(json);
    dataGz += z;
    const group = groupOf.get(file);
    theorems.push({ name, theorem: bake.theorem, title, blurb, statement: bake.statement, ...(group ? { group } : {}) });
    const ok = bake.steps.filter((r) => Array.isArray(r[2])).length;
    rows.push(
      `  ${`playground/${name}.json`.padEnd(32)} ${String(bake.goals.length).padStart(4)} states  ${String(bake.steps.length).padStart(5)} steps (${ok} ok)  ${kb(Buffer.byteLength(json)).padStart(8)}  gz ${kb(z)}`,
    );
  }
  const index = JSON.stringify({ version: PLAYGROUND_VERSION, theorems });
  fs.writeFileSync(path.join(dir, "index.json"), index);
  dataGz += gz(index);
  // A stale bake of a theorem the list dropped goes.
  const keep = new Set([...theorems.map((t) => `${t.name}.json`), "index.json"]);
  for (const f of fs.readdirSync(dir)) if (!keep.has(f)) fs.rmSync(path.join(dir, f));

  // SPLIT: what the page loads lazily (vim mode) is its own chunk sharing the
  // page's CodeMirror (two copies of @codemirror/state do not interoperate)
  const parts = await bundleSplit("src/playgroundMain.tsx", "playground");
  const jsName = parts.entry;
  const js = parts.files.get(jsName);
  for (const f of fs.readdirSync(o.out))
    if (/^playground-(chunk-)?[0-9A-Za-z]+\.js$/.test(f) && !parts.files.has(f)) fs.rmSync(path.join(o.out, f));
  for (const [name, text] of parts.files) fs.writeFileSync(path.join(o.out, name), text);
  fs.copyFileSync(path.join(web, "public/favicon.svg"), path.join(o.out, "favicon.svg"));
  // live Lean's isolation (COOP/COEP from a service worker, for a host that
  // sends no headers) sits BESIDE the page, so its scope covers it
  fs.copyFileSync(path.join(web, "public/coi-sw.js"), path.join(o.out, "coi-sw.js"));
  // ... and for a host that DOES send headers (Cloudflare Pages, Netlify read
  // `_headers`; GitHub Pages ignores it), the same three the service worker
  // adds, so the page starts isolated and live Lean needs no reload. The
  // embedded copy (`?embed`) is the same file: a frame inside an unisolated
  // page is never isolated, which is why embed mode offers no live tier.
  fs.writeFileSync(
    path.join(o.out, "_headers"),
    `/playground.html\n  Cross-Origin-Opener-Policy: same-origin\n  Cross-Origin-Embedder-Policy: require-corp\n  Cross-Origin-Resource-Policy: same-origin\n`,
  );
  fs.writeFileSync(
    path.join(o.out, "playground.html"),
    viewerPage({
      title: "Ramify playground",
      head: `<meta name="ramify-live-base" content="${esc(o.liveBase)}">\n`,
      script: `<script type="module" src="${jsName}"></script>`,
      description: "Type Lean tactics and watch the proof tree grow — every answer computed by Lean in advance.",
    }),
  );
  const jsGz = [...parts.eager].reduce((n, f) => n + gz(parts.files.get(f)), 0);
  console.log(`\nplayground: ${theorems.length} theorems`);
  for (const r of rows) console.log(r);
  console.log(`  data, gzipped: ${kb(dataGz)} (budget ${kb(PLAYGROUND_BUDGET)});  ${jsName} + ${parts.eager.size - 1} shared chunk(s), gz ${kb(jsGz)};  total gz ${kb(dataGz + jsGz)}`);
  for (const [name, text] of parts.files)
    if (!parts.eager.has(name)) console.log(`  ${name} (loaded on demand: vim mode) gz ${kb(gz(text))}`);
  if (dataGz > PLAYGROUND_BUDGET)
    throw new Error(`the playground's data is ${kb(dataGz)} gzipped, over the ${kb(PLAYGROUND_BUDGET)} budget — lower a theorem's @depth or drop @try lines`);
  return { count: theorems.length, dataGz, theorems, sources, first: theorems[0]?.name ?? null };
}

// -------------------------------------------------------------------- main

export async function publish(o) {
  const pg = o.playground ? await publishPlayground(o) : null;
  // `--playground` alone: the playground is rewritten, nothing else is.
  if (o.files.length === 0) return [];
  const js = await bundleViewer();
  const hash = crypto.createHash("sha256").update(js).digest("hex").slice(0, 10);
  const jsName = `viewer-${hash}.js`;

  fs.mkdirSync(path.join(o.out, "data"), { recursive: true });
  // A previous bundle is stale the moment this one is written.
  for (const f of fs.readdirSync(o.out))
    if (/^viewer-[0-9a-f]+\.js$/.test(f) && f !== jsName) fs.rmSync(path.join(o.out, f));
  fs.writeFileSync(path.join(o.out, jsName), js);
  fs.copyFileSync(path.join(web, "public/favicon.svg"), path.join(o.out, "favicon.svg"));
  fs.writeFileSync(
    path.join(o.out, "view.html"),
    viewerPage({ title: "Ramify", script: `<script type="module" src="${jsName}"></script>` }),
  );
  // GitHub Pages runs Jekyll unless told not to; nothing here wants it.
  fs.writeFileSync(path.join(o.out, ".nojekyll"), "");

  const names = new Set();
  const entries = [];
  // A heading whose first file publishes nothing still shows, on the next one.
  let pendingGroup = null;
  for (const [fi, file] of o.files.entries()) {
    if (o.groups.has(fi)) pendingGroup = o.groups.get(fi);
    let name = path.basename(file, ".lean");
    if (names.has(name)) name = `${path.basename(path.dirname(file))}-${name}`;
    names.add(name);
    const rel = path.relative(repo, file);
    const display = rel.startsWith("..") ? path.basename(file) : rel.split(path.sep).join("/");
    const source = fs.readFileSync(file, "utf8");
    const payload = buildPayload(harnessOutput(file, name, o), display, source);
    if (payload.proofs.length === 0) {
      console.warn(`${display}: no proofs harvested — skipped`);
      continue;
    }
    const start = o.starts.get(file);
    if (start) {
      const featured = o.featured.get(file);
      const r = payload.proofs.find((x) => x.name === featured) ?? payload.proofs[0];
      r.start = start;
    }
    const json = JSON.stringify(payload);
    fs.writeFileSync(path.join(o.out, "data", `${name}.json`), json);
    const entry = { name, payload, jsonBytes: Buffer.byteLength(json), exportBytes: 0 };
    const single = viewerPage({
      title: `${payload.file} — Ramify`,
      script: `<script type="module">${jsInScript(js)}</script>`,
      payload,
    });
    if (o.exports) {
      fs.mkdirSync(path.join(o.out, "export"), { recursive: true });
      fs.writeFileSync(path.join(o.out, "export", `${name}.html`), single);
      entry.exportBytes = Buffer.byteLength(single);
    }
    if (o.single && entries.length === 0) {
      fs.mkdirSync(path.dirname(o.single), { recursive: true });
      fs.writeFileSync(o.single, single);
      entry.exportBytes = Buffer.byteLength(single);
    }
    if (pendingGroup) entry.group = pendingGroup;
    pendingGroup = null;
    entry.featured = featuredProof(payload, o.featured.get(file), display);
    if (o.titles.get(file)) entry.title = o.titles.get(file);
    if (o.unlisted.has(file)) entry.unlisted = true;
    entries.push(entry);
  }
  const hero = entries.find((e) => e.name === o.hero) ?? entries[0];
  if (o.hero && hero.name !== o.hero) console.warn(`@hero ${o.hero}: no such file — using ${hero.name}`);
  // The published proofs are the playground's other way in: its picker lists
  // them under their index groups, read-only (they open the static viewer in
  // the playground's frame). Written here, after the files are published, so
  // `--playground` alone leaves them out.
  if (pg) {
    const { ensureLib } = await import(pathToFileURL(path.join(web, "probe/bundle.mjs")).href);
    const lib = await import(pathToFileURL(await ensureLib()).href);
    let g = null;
    const read = entries.map((e) => {
      g = e.group ?? g;
      const doc = fileDoc(e.payload.source);
      const title = (e.title ?? (doc ? doc.title : e.payload.file)).replace(/[`*]/g, "");
      // the playground's copy, linked ONLY where it is this proof word for
      // word (a shared name is not enough: pageLinks.ts `sameProof`)
      const twin = pg.sources.get(e.name);
      const play = twin !== undefined && pg.theorems.some((t) => t.name === e.name && t.theorem === e.featured) && lib.sameProof(e.payload.source, twin) ? e.name : undefined;
      if (twin !== undefined && !play) console.warn(`${e.name}: the playground has a theorem of this name, but not this proof — the pages are not linked`);
      return { name: e.name, proof: e.featured, title, ...(g && !e.unlisted ? { group: g } : {}), ...(e.unlisted ? { unlisted: true } : {}), ...(play ? { play } : {}) };
    });
    fs.writeFileSync(
      path.join(o.out, "playground", "index.json"),
      JSON.stringify({ version: PLAYGROUND_VERSION, theorems: pg.theorems, read }),
    );
  }
  // the index's face, self-hosted with its licence (SIL OFL 1.1) beside it
  fs.cpSync(path.join(web, "public/fonts"), path.join(o.out, "fonts"), { recursive: true });
  fs.writeFileSync(path.join(o.out, "index.html"), indexPage(entries.filter((e) => !e.unlisted), hero, pg));
  fs.writeFileSync(
    path.join(o.out, "cards.json"),
    JSON.stringify({
      hero: { file: hero.name, proof: hero.featured },
      cards: entries.filter((e) => !e.unlisted).map((e) => ({ file: e.name, proof: e.featured })),
      ...(pg?.first ? { playground: { theorem: pg.first } } : {}),
    }),
  );

  console.log(`\nwrote ${path.relative(process.cwd(), o.out) || "."}/`);
  console.log(`  ${jsName}  ${kb(Buffer.byteLength(js))}`);
  for (const e of entries)
    console.log(
      `  data/${e.name}.json  ${kb(e.jsonBytes)}  (${e.payload.proofs.length} proofs, ${e.payload.hovers.length} hovers)` +
        (e.exportBytes ? `   export ${kb(e.exportBytes)}` : ""),
    );
  return entries;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await publish(parseArgs(process.argv.slice(2)));
  } catch (e) {
    console.error(`publish: ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  }
}
