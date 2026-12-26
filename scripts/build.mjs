#!/usr/bin/env node
// Build a self-contained static demo artifact.
//
// The app has no bundler and no third-party runtime dependencies. This script
// validates the JSON inputs, copies only the files the browser needs, and writes
// a small build manifest so the deployed revision is identifiable.

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, "dist");
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));

const COPY = ["index.html", "cooperation.html", "design.html", "styles.css", "src", "data", "docs/demo.png",
  "engine/engine.wasm", "engine/LICENSE", "logic-form.css", "app-view.css", "help.css", "runner/pkg", "runner/LICENSE"];
const required = [
  "data/primitives.json",
  "data/booking.json",
  "data/faulty-booking.json",
  "data/safe-booking.json",
  "data/ticket-sale.json",
  "data/SOURCES.json",
  "src/app.js",
  "src/process.js",
  "index.html",
  "design.html",
  "engine/engine.wasm",
  "runner/pkg/runner_bg.wasm",
  "styles.css",
];

function fail(message) {
  console.error(`build: ${message}`);
  process.exit(1);
}

for (const rel of required) {
  if (!fs.existsSync(path.join(ROOT, rel))) fail(`missing ${rel}`);
}

const primitives = JSON.parse(fs.readFileSync(path.join(ROOT, "data/primitives.json"), "utf8"));
const faulty = JSON.parse(fs.readFileSync(path.join(ROOT, "data/faulty-booking.json"), "utf8"));
const safe = JSON.parse(fs.readFileSync(path.join(ROOT, "data/safe-booking.json"), "utf8"));
if (primitives.primitives?.length !== 16) fail("expected 16 registry primitives");
if (faulty.studio?.id !== "faulty-booking" || safe.studio?.id !== "safe-booking") {
  fail("expected the faulty and safe booking fixtures");
}
for (const design of [faulty, safe]) {
  const vertices = new Set(design.graph.vertices.map((vertex) => vertex.id));
  for (const edge of design.graph.edges) {
    if (!vertices.has(edge.from) || !vertices.has(edge.to)) fail(`dead edge ${edge.id}`);
  }
}

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });
for (const rel of COPY) {
  const source = path.join(ROOT, rel);
  if (!fs.existsSync(source)) fail(`missing copy source ${rel}`);
  fs.cpSync(source, path.join(DIST, rel), { recursive: true });
}

let commit = process.env.GITHUB_SHA || null;
if (!commit) {
  try {
    commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  } catch {
    commit = "unknown";
  }
}
const files = [];
function walk(dir, prefix = "") {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = path.join(prefix, entry.name);
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, rel);
    else {
      const bytes = fs.readFileSync(full);
      files.push({ path: rel.split(path.sep).join("/"), bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") });
    }
  }
}
walk(DIST);
files.sort((a, b) => a.path.localeCompare(b.path));
const manifest = {
  name: pkg.name,
  version: pkg.version,
  commit,
  builtAt: new Date().toISOString(),
  entry: "index.html",
  files,
};
fs.writeFileSync(path.join(DIST, "build.json"), JSON.stringify(manifest, null, 2) + "\n");

const total = files.reduce((sum, file) => sum + file.bytes, 0);
console.log(`built ${pkg.name}@${pkg.version} at ${commit.slice(0, 12)}`);
console.log(`dist: ${files.length} files, ${(total / 1024).toFixed(1)} KiB`);
