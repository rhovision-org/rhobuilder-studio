#!/usr/bin/env node
// Keep Visual RhoBuilder tethered to rhobuilder.
//
// Visual RhoBuilder consumes a few files from rhovision-org/rhobuilder. Each one is listed in
// data/SOURCES.json under `vendored`, with the upstream path and the SHA-256 of
// the copy we ship, and `upstream.commit` is the rhobuilder commit we pinned.
//
//   status   what the pin is, how far upstream has moved, which files differ
//   check    the alignment gate (pre-push hook and CI). Fails when:
//              - a vendored file was edited by hand (local hash != recorded hash)
//              - the recorded copy is not what rhobuilder had at the pinned commit
//              - rhobuilder has since changed a file Visual RhoBuilder consumes (drift)
//            Upstream commits that touch nothing Visual RhoBuilder consumes are not drift.
//            With --allow-drift (`npm run check` and the pre-push hook), drift and an
//            unreachable rhobuilder are warnings; the other two still fail.
//   sync     copy the consumed files from rhobuilder (default: main) into data/
//            and re-pin. Touches only this working tree.
//
// This script only ever READS rhobuilder. It keeps a blob-less clone in
// .upstream/rhobuilder (gitignored) and never pushes anywhere.
//
// Options:
//   --ref <branch|sha>      upstream revision to compare/sync to (default: main)
//   --upstream-dir <path>   use an existing rhobuilder checkout instead of the
//                           cache (also RHOBUILDER_DIR); no fetch is done
//   --offline               check only: skip every upstream comparison
//   --allow-drift           check only: warn about drift instead of failing
//   --bump                  sync: re-pin even when no consumed file changed
//   --summary-file <path>   sync: write a Markdown summary (used for the PR body)
//   --root <path>           Visual RhoBuilder root (default: this repository; for tests)

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function parseArgs(argv) {
  const opts = { command: "status", ref: null, upstreamDir: process.env.RHOBUILDER_DIR || null, offline: false, allowDrift: false, bump: false, summaryFile: null, root: DEFAULT_ROOT };
  const rest = [...argv];
  if (rest[0] && !rest[0].startsWith("--")) opts.command = rest.shift();
  while (rest.length) {
    const flag = rest.shift();
    const value = () => {
      const v = rest.shift();
      if (v === undefined) throw new UsageError(`${flag} needs a value`);
      return v;
    };
    if (flag === "--ref") opts.ref = value();
    else if (flag === "--upstream-dir") opts.upstreamDir = value();
    else if (flag === "--offline") opts.offline = true;
    else if (flag === "--allow-drift") opts.allowDrift = true;
    else if (flag === "--bump") opts.bump = true;
    else if (flag === "--summary-file") opts.summaryFile = value();
    else if (flag === "--root") opts.root = path.resolve(value());
    else throw new UsageError(`unknown option ${flag}`);
  }
  if (!["status", "check", "sync"].includes(opts.command)) throw new UsageError(`unknown command ${opts.command}`);
  return opts;
}

class UsageError extends Error {}

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const short = (sha) => (sha ? sha.slice(0, 12) : "?");

function git(dir, args, { binary = false } = {}) {
  return execFileSync("git", ["-C", dir, ...args], {
    encoding: binary ? "buffer" : "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
  });
}

export function loadSources(root) {
  const file = path.join(root, "data/SOURCES.json");
  return { file, sources: JSON.parse(fs.readFileSync(file, "utf8")) };
}

// Open the upstream repository: a caller-supplied checkout, or our cache.
export function openUpstream(opts, sources) {
  if (opts.upstreamDir) {
    const dir = path.resolve(opts.upstreamDir);
    git(dir, ["rev-parse", "--git-dir"]);
    return { dir, cached: false, defaultRef: "HEAD" };
  }
  const url = sources.upstream.repository.replace(/\/?$/, ".git").replace(/\.git\.git$/, ".git");
  const dir = path.join(opts.root, ".upstream/rhobuilder");
  if (!fs.existsSync(path.join(dir, ".git")) && !fs.existsSync(path.join(dir, "HEAD"))) {
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    execFileSync("git", ["clone", "--quiet", "--filter=blob:none", "--no-checkout", url, dir], { stdio: ["ignore", "ignore", "pipe"] });
  } else {
    git(dir, ["fetch", "--quiet", "--prune", "origin", "+refs/heads/*:refs/remotes/origin/*"]);
  }
  return { dir, cached: true, defaultRef: "main" };
}

export function resolveRef(upstream, ref) {
  const want = ref || upstream.defaultRef;
  const candidates = upstream.cached ? [`origin/${want}`, want] : [want, `origin/${want}`];
  for (const candidate of candidates) {
    try {
      return git(upstream.dir, ["rev-parse", "--verify", "--quiet", `${candidate}^{commit}`]).trim();
    } catch {
      /* try the next spelling */
    }
  }
  throw new Error(`upstream ref ${want} not found in ${upstream.dir}`);
}

function readAt(upstream, commit, upstreamPath) {
  try {
    return git(upstream.dir, ["show", `${commit}:${upstreamPath}`], { binary: true });
  } catch {
    return null;
  }
}

// The whole comparison, as data. Every command is a view of this.
export function inspect(opts) {
  const { sources } = loadSources(opts.root);
  const files = Object.entries(sources.vendored).map(([name, entry]) => {
    const localPath = path.join(opts.root, "data", name);
    const local = fs.existsSync(localPath) ? sha256(fs.readFileSync(localPath)) : null;
    return { name, upstreamPath: entry.upstreamPath, recorded: entry.sha256, local };
  });
  const report = { pin: sources.upstream.commit, files, upstream: null };
  if (opts.offline) return report;

  const upstream = openUpstream(opts, sources);
  const head = resolveRef(upstream, opts.ref);
  let pinKnown = true;
  try {
    git(upstream.dir, ["cat-file", "-e", `${report.pin}^{commit}`]);
  } catch {
    pinKnown = false;
  }
  let behind = null;
  let ahead = null;
  if (pinKnown) {
    behind = Number(git(upstream.dir, ["rev-list", "--count", `${report.pin}..${head}`]).trim());
    ahead = Number(git(upstream.dir, ["rev-list", "--count", `${head}..${report.pin}`]).trim());
  }
  for (const file of files) {
    const atPin = pinKnown ? readAt(upstream, report.pin, file.upstreamPath) : null;
    const atHead = readAt(upstream, head, file.upstreamPath);
    file.atPin = atPin ? sha256(atPin) : null;
    file.atHead = atHead ? sha256(atHead) : null;
    file.headBytes = atHead;
  }
  report.upstream = { dir: upstream.dir, ref: opts.ref || upstream.defaultRef, head, pinKnown, behind, ahead };
  return report;
}

// rhobuilder has moved on from a file we consume: a message, or null.
export function drift(report) {
  const u = report.upstream;
  if (!u?.pinKnown) return null;
  const drifted = report.files.filter((f) => f.atHead !== f.recorded);
  if (!drifted.length) return null;
  const names = drifted.map((f) => (f.atHead ? f.upstreamPath : `${f.upstreamPath} (removed upstream)`)).join(", ");
  return `rhobuilder ${u.ref} (${short(u.head)}) has changed what Visual RhoBuilder consumes: ${names}. Run \`npm run upstream:sync\`, then \`npm run check\`, and commit the result (or merge the open upstream-sync PR).`;
}

// Everything that makes the strict check fail. With allowDrift, only what is
// wrong with our own copies.
export function problems(report, { allowDrift = false } = {}) {
  const out = [];
  for (const f of report.files) {
    if (f.local === null) out.push(`data/${f.name} is missing`);
    else if (f.local !== f.recorded) out.push(`data/${f.name} was edited by hand (its hash no longer matches data/SOURCES.json). Vendored files change only through \`npm run upstream:sync\`.`);
  }
  const u = report.upstream;
  if (!u) return out;
  if (!u.pinKnown) {
    out.push(`the pinned commit ${short(report.pin)} is not in rhobuilder (${u.ref}). Re-pin with \`npm run upstream:sync\`.`);
    return out;
  }
  for (const f of report.files) {
    if (f.atPin !== f.recorded) out.push(`data/${f.name} is not what rhobuilder had at the pinned commit ${short(report.pin)} (${f.upstreamPath}).`);
  }
  const drifted = allowDrift ? null : drift(report);
  if (drifted) out.push(drifted);
  return out;
}

function printStatus(report, log = console.log) {
  log(`pin       rhobuilder@${short(report.pin)} (data/SOURCES.json)`);
  const u = report.upstream;
  if (u) {
    const pos = !u.pinKnown ? "pin not found upstream" : u.behind === 0 && u.ahead === 0 ? "pin is the upstream head" : `${u.behind} commit(s) behind${u.ahead ? `, ${u.ahead} not on ${u.ref}` : ""}`;
    log(`upstream  ${u.ref} = ${short(u.head)}  (${pos})`);
  } else {
    log("upstream  not compared (--offline)");
  }
  for (const f of report.files) {
    const local = f.local === f.recorded ? "local ok" : f.local ? "LOCAL EDITED" : "LOCAL MISSING";
    const head = !u ? "" : f.atHead === f.recorded ? ", current upstream" : f.atHead ? ", CHANGED upstream" : ", REMOVED upstream";
    log(`  data/${f.name.padEnd(18)} ${local}${head}`);
  }
}

function commitsTouching(report, opts) {
  const u = report.upstream;
  if (!u?.pinKnown || u.behind === 0) return [];
  const paths = report.files.map((f) => f.upstreamPath);
  const out = git(u.dir, ["log", "--format=%h%x09%an%x09%s", `${report.pin}..${u.head}`, "--", ...paths]).trim();
  return out ? out.split("\n").map((line) => line.split("\t")) : [];
}

export function sync(opts, log = console.log) {
  const report = inspect({ ...opts, offline: false });
  const { file: sourcesFile, sources } = loadSources(opts.root);
  const local = report.files.filter((f) => f.local !== f.recorded);
  if (local.length) throw new Error(`refusing to sync over hand-edited files: ${local.map((f) => `data/${f.name}`).join(", ")}. Restore them with \`git checkout -- data/\` first.`);
  const missing = report.files.filter((f) => !f.headBytes);
  if (missing.length) throw new Error(`rhobuilder ${report.upstream.ref} no longer has ${missing.map((f) => f.upstreamPath).join(", ")}; this needs a human decision.`);

  const changed = report.files.filter((f) => f.atHead !== f.recorded);
  const u = report.upstream;
  if (!changed.length && !opts.bump) {
    log(`aligned: every consumed file matches rhobuilder ${u.ref} (${short(u.head)}); pin left at ${short(report.pin)}${u.behind ? ` (${u.behind} upstream commit(s) touch nothing Visual RhoBuilder consumes; --bump re-pins anyway)` : ""}.`);
    return { changed: [], pinned: false, report };
  }
  const commits = commitsTouching(report, opts);
  for (const f of changed) {
    fs.writeFileSync(path.join(opts.root, "data", f.name), f.headBytes);
    sources.vendored[f.name].sha256 = f.atHead;
  }
  sources.upstream.commit = u.head;
  sources.upstream.retrievedAt = new Date().toISOString().slice(0, 10);
  fs.writeFileSync(sourcesFile, JSON.stringify(sources, null, 2) + "\n");

  log(`synced to rhobuilder ${u.ref} = ${short(u.head)} (was ${short(report.pin)})`);
  for (const f of changed) log(`  updated data/${f.name} <- ${f.upstreamPath}`);
  if (!changed.length) log("  no consumed file changed; pin bumped only");

  if (opts.summaryFile) {
    const repo = sources.upstream.repository.replace(/\.git$/, "");
    const lines = [
      `Re-pins Visual RhoBuilder to [rhobuilder@${short(u.head)}](${repo}/commit/${u.head}) (was [${short(report.pin)}](${repo}/commit/${report.pin}), ${u.behind ?? "?"} upstream commit(s)).`,
      "",
      "### Consumed files that changed",
      "",
      ...(changed.length ? changed.map((f) => `- \`data/${f.name}\` ← \`${f.upstreamPath}\``) : ["- none (pin bump only)"]),
      "",
      "### Upstream commits touching them",
      "",
      ...(commits.length ? commits.map(([h, who, s]) => `- [\`${h}\`](${repo}/commit/${h}) ${s} — ${who}`) : ["- none"]),
      "",
      "Copied byte-for-byte; nothing in rhobuilder was modified.",
    ];
    if (changed.some((f) => f.name === "booking.json")) {
      lines.push("", "`booking.json` changed: check whether `data/faulty-booking.json` and `data/safe-booking.json` (derived from it) should follow.");
    }
    fs.writeFileSync(opts.summaryFile, lines.join("\n") + "\n");
  }
  return { changed: changed.map((f) => f.name), pinned: true, report };
}

export function main(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (error) {
    console.error(`upstream: ${error.message}`);
    return 2;
  }
  try {
    if (opts.command === "sync") {
      sync(opts);
      return 0;
    }
    let report;
    let unreachable = false;
    try {
      report = inspect(opts);
    } catch (error) {
      if (opts.command !== "check" || !opts.allowDrift || opts.offline) throw error;
      report = inspect({ ...opts, offline: true });
      unreachable = true;
      console.error(`upstream: ${String(error.stderr || error.message).trim()}`);
    }
    printStatus(report);
    if (opts.command === "status") return 0;
    const found = problems(report, opts);
    if (found.length) {
      console.error("\nupstream check FAILED — Visual RhoBuilder is not aligned with rhobuilder:");
      for (const p of found) console.error(`  - ${p}`);
      return 1;
    }
    if (unreachable) {
      console.error("\nupstream check WARNING: could not reach rhobuilder; only the local copies were checked. CI compares them with rhobuilder.");
      return 0;
    }
    const drifted = opts.allowDrift ? drift(report) : null;
    if (drifted) {
      console.error(`\nupstream check WARNING (this does not stop a push): ${drifted}`);
      return 0;
    }
    console.log(opts.offline ? "\nupstream check: local copies intact (upstream not compared, --offline)." : "\nupstream check: aligned with rhobuilder.");
    return 0;
  } catch (error) {
    const msg = String(error.stderr || error.message).trim();
    console.error(`upstream: ${msg}`);
    if (opts.command === "status") {
      console.error("upstream: status unavailable (no network?); continuing.");
      return 0;
    }
    if (opts.command === "check" && !opts.offline) console.error("upstream: could not reach rhobuilder. CI runs this check too; to check the local copies only, use `npm run upstream:check -- --offline`.");
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
