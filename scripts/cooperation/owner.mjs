// Disposable loopback model owner. Only the parent harness receives the temporary capabilities.
import http from "node:http";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { ridePlan, snapshot, updateOwner } from "../../src/cooperation.js";

const design = JSON.parse(readFileSync(new URL("../../data/cooperation/design.json", import.meta.url)));
const plan = ridePlan(design);
const [network, file] = process.argv.slice(2);
if (!process.send || !Object.hasOwn(plan.networks, network)) throw new Error("Launch through the isolated harness.");
const db = new DatabaseSync(file);
db.exec("CREATE TABLE IF NOT EXISTS ledger (singleton INTEGER PRIMARY KEY CHECK(singleton=1), domain TEXT, entries TEXT)");
const domain = JSON.stringify(plan.networks[network]);
db.prepare("INSERT OR IGNORE INTO ledger VALUES (1, ?, '{}')").run(domain);
if (db.prepare("SELECT domain FROM ledger").get().domain !== domain) throw new Error("Ledger belongs to another owner");
const load = () => JSON.parse(db.prepare("SELECT entries FROM ledger").get().entries);
const capabilities = Object.fromEntries(["reader", "Alice", "Bob", "model-owner"].map(role => [role, randomUUID()]));
const server = http.createServer(async (req, res) => {
  const principal = Object.keys(capabilities).find(role => req.headers.authorization === "Bearer " + capabilities[role]);
  const send = (code, value) => res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(value));
  if (!principal || req.headers.origin) return send(403, "Denied");
  const url = new URL(req.url, "http://localhost");
  if (url.pathname !== "/ride" || url.searchParams.get("id") !== plan.interactionId) return send(404, "Unknown interaction");
  try {
    if (req.method === "GET") return send(200, snapshot(plan, network, load(), url.searchParams.get("challenge")));
    if (req.method !== "POST") return send(405, "Unknown method");
    const chunks = [];
    let length = 0;
    for await (const chunk of req) {
      length += chunk.length;
      if (length > 8192) return send(413, "Request too large");
      chunks.push(chunk);
    }
    const command = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    db.exec("BEGIN IMMEDIATE");
    let entries;
    try {
      entries = updateOwner(plan, network, load(), principal, command);
      db.prepare("UPDATE ledger SET entries=? WHERE singleton=1").run(JSON.stringify(entries));
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    if (command.dropReply) return res.destroy(); // Fault injection strictly after durable commit.
    send(200, entries[command.intent.operationId]);
  } catch (error) { send(409, error.message); }
});
server.requestTimeout = 5000;
server.listen(0, "127.0.0.1", () => process.send({ url: "http://127.0.0.1:" + server.address().port, capabilities }));
process.on("disconnect", () => { server.closeAllConnections(); server.close(() => db.close()); });
