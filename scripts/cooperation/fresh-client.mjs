// Receives only read capabilities. No database path, deploy ID or old client state.
import { readFileSync } from "node:fs";
import { ridePlan, reconcile } from "../../src/cooperation.js";
import { client } from "./transport.mjs";

const plan = ridePlan(JSON.parse(readFileSync(new URL("../../data/cooperation/design.json", import.meta.url))));
process.once("message", async ({ owners, interactionId }) => {
  if (interactionId !== plan.interactionId) throw new Error("Unknown ride");
  const result = await reconcile(plan, client(owners).read);
  process.send(result, () => process.disconnect());
});
