// One pinned ride. All domains, actors, deploys and finality witnesses are model data.
export function ridePlan(design) {
  const { networks, nonce, steps } = design.studio;
  const origin = networks.Playground;
  const interactionId = [origin.genesis, origin.shard, origin.contract, "Alice", nonce].join("|");
  let previous = null;
  const operations = steps.map(({ kind, actor, network, message }) => {
    const domain = networks[network];
    const operationId = interactionId + "/" + kind;
    const intent = {
      version: 1, interactionId, operationId, network, ...domain, kind, actor, message,
      referencedRecord: previous,
    };
    previous = { ...domain, interactionId, operationId };
    return intent;
  });
  return { interactionId, networks, operations };
}

// Structural comparison ignores JSON member order, never field omissions or additions.
function equal(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  return Array.isArray(a) === Array.isArray(b) && Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every(key => Object.hasOwn(b, key) && equal(a[key], b[key]));
}

function witness(receipt) {
  const { genesis, shard, contract, interactionId, operationId } = receipt.intent;
  return { genesis, shard, contract, interactionId, operationId, deployId: receipt.deployId,
    blockId: receipt.blockId, outcome: "model-finalized-success" };
}

function checkEntry(entry, expected) {
  const receipt = entry?.receipt;
  if (!receipt || !equal(receipt.intent, expected) ||
      !Number.isSafeInteger(receipt.attempt) || receipt.attempt < 1 ||
      receipt.deployId !== expected.operationId + "/attempt/" + receipt.attempt ||
      receipt.blockId !== expected.genesis + "/block/" + receipt.deployId ||
      entry.finality !== null && !equal(entry.finality, witness(receipt))) {
    throw new Error("Conflicting receipt or finality for " + expected.kind);
  }
}

// Called inside one owner's serialized storage transaction. Principal comes from the
// adapter, independently of the submitted intent. Foreign records are checked by readers.
export function updateOwner(plan, network, entries, principal, command) {
  const { intent, action, attempt } = command;
  const expected = plan.operations.find(op => op.operationId === intent?.operationId);
  if (!expected || expected.network !== network || !equal(expected, intent)) {
    throw new Error("Wrong operation or owner binding");
  }
  if (action !== "submit" && action !== "finalize") throw new Error("Unknown action");
  if (principal !== (action === "finalize" ? "model-owner" : expected.actor)) {
    throw new Error("Unauthorized model principal");
  }
  const old = entries[expected.operationId];
  if (old) checkEntry(old, expected);
  if (action === "finalize") {
    if (!old) throw new Error("Missing execution receipt");
    return { ...entries, [expected.operationId]: { ...old, finality: witness(old.receipt) } };
  }
  if (!Number.isSafeInteger(attempt) || attempt < 1) throw new Error("Invalid attempt");
  if (old) return entries;
  for (const prior of plan.operations.slice(0, plan.operations.indexOf(expected))) {
    if (prior.network !== network) continue;
    const entry = entries[prior.operationId];
    if (!entry?.finality) throw new Error("Missing finalized local predecessor");
    checkEntry(entry, prior);
  }
  const deployId = expected.operationId + "/attempt/" + attempt;
  const receipt = { intent: expected, attempt, deployId, blockId: expected.genesis + "/block/" + deployId };
  return { ...entries, [expected.operationId]: { receipt, finality: null } };
}

export function snapshot(plan, network, entries, challenge) {
  return { network, ...plan.networks[network], interactionId: plan.interactionId, challenge, entries };
}

// read(network, interactionId, challenge) must contact that owner afresh. A missing or
// incomplete answer is never permission to write. This function has no submit interface.
export async function reconcile(plan, read) {
  const records = [];
  const result = (status, detail, next = null) => ({ status, detail, next, records });
  const challenge = crypto.randomUUID();
  const names = Object.keys(plan.networks);
  const responses = await Promise.allSettled(names.map(async name => read(name, plan.interactionId, challenge)));
  const entries = new Map();
  for (const [i, response] of responses.entries()) {
    const name = names[i];
    if (response.status === "rejected") return result("unavailable", name + " could not supply a current receipt inventory.");
    const view = response.value;
    if (!view || view.challenge !== challenge) return result("stale", name + " returned a stale observation.");
    const { entries: rows, ...header } = view;
    const { entries: unused, ...binding } = snapshot(plan, name, {}, challenge);
    if (!equal(header, binding) || !rows || typeof rows !== "object" || Array.isArray(rows)) {
      return result("conflict", name + " returned an invalid owner or interaction binding.");
    }
    for (const [key, row] of Object.entries(rows)) {
      const expected = plan.operations.find(op => op.operationId === key && op.network === name);
      if (!expected) return result("conflict", "Unexpected record at " + name);
      entries.set(key, row);
    }
  }

  for (const [i, expected] of plan.operations.entries()) {
    const key = expected.operationId;
    const laterExists = plan.operations.slice(i + 1).some(op => entries.has(op.operationId));
    if (!entries.has(key)) {
      if (laterExists) return result("conflict", "Missing predecessor: " + expected.kind);
      return result("ready", "Both model owners answered.", expected);
    }
    const row = entries.get(key);
    if (row?.receipt === null) {
      if (laterExists || row.finality !== null) return result("conflict", "Evidence without receipt for " + expected.kind);
      return result("pending-receipt", "Awaiting receipt for " + expected.kind);
    }
    try { checkEntry(row, expected); }
    catch (error) { return result("conflict", error.message); }
    records.push(row);
    if (!row.finality) {
      if (laterExists) return result("conflict", "Later record before finalized " + expected.kind);
      return result("pending-finality", expected.network + " recorded " + expected.kind + "; model finality is pending.");
    }
  }
  return result("closed", "All six linked receipts have matching owner model finality.");
}
