import { ridePlan, reconcile, snapshot, updateOwner } from "./cooperation.js";

const el = id => document.getElementById(id);
const buttons = ["advance", "fault", "read", "reset"];
const databases = {};
let plan;
let view;

function openOwner(network) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("rhobuilder-studio-model-v1-" + network, 1);
    req.onupgradeneeded = () => req.result.createObjectStore("rides");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// Read, validate and replace a single owner's inventory in one IndexedDB transaction.
// Two tabs submitting the same operation serialize at the owner.
function inventory(network, id, change) {
  return new Promise((resolve, reject) => {
    const tx = databases[network].transaction("rides", change ? "readwrite" : "readonly");
    const store = tx.objectStore("rides");
    const req = store.get(id);
    let value, failure;
    req.onsuccess = () => {
      try {
        value = req.result ?? {};
        if (change) {
          value = change(value);
          store.put(value, id);
        }
      } catch (error) { failure = error; tx.abort(); }
    };
    tx.oncomplete = () => resolve(value);
    tx.onabort = () => reject(failure || tx.error || new Error("Owner transaction aborted"));
  });
}

const read = (network, id, challenge) => inventory(network, id).then(entries => snapshot(plan, network, entries, challenge));
const inspect = () => reconcile(plan, read);
function write(intent, action) {
  const role = action === "submit" ? intent.actor : "model-owner";
  return inventory(intent.network, plan.interactionId, entries =>
    updateOwner(plan, intent.network, entries, role, { action, intent, attempt: 1 }));
}

function render(value) {
  view = value;
  const { status, next, records, detail } = view;
  const pending = status === "pending-finality";
  const label = next ? next.actor + " · record " + next.kind + " on " + next.network : null;
  const titles = { closed: "Cooperatively closed in the model", disconnected: "Submitted · reply lost",
    "pending-finality": "Executed · awaiting model finality", "pending-receipt": "Awaiting receipt",
    conflict: "Conflicting owner evidence", unavailable: "Owner unavailable", stale: "Stale observation" };
  el("status").textContent = label || titles[status];
  el("detail").textContent = detail;
  el("advance").textContent = label || (pending ? "Advance model finality" : "Record next step");
  el("advance").disabled = !next && !pending;
  el("fault").disabled = next?.kind !== "need";
  el("read").disabled = false;
  el("reset").disabled = !plan;
  el("records").replaceChildren(...records.map(({ receipt, finality }) => {
    const li = document.createElement("li");
    const { actor, network, kind, message } = receipt.intent;
    li.textContent = [actor, kind, network].join(" · ") + " — " + message +
      (finality ? " (model-finalized)" : " (executed)");
    return li;
  }));
  el("evidence").textContent = JSON.stringify({ mode: "model trace", ...value }, null, 2);
}

async function act(button) {
  const current = await inspect();
  if (button === "read") return render(current);
  if (button === "reset") {
    for (const network of Object.keys(plan.networks)) await inventory(network, plan.interactionId, () => ({}));
  } else if (button === "advance") {
    // Respect the action displayed before refreshing; another tab may already have taken it.
    if (view?.next && view.next.operationId === current.next?.operationId) await write(current.next, "submit");
    if (view?.status === "pending-finality" && current.status === view.status &&
        current.records.at(-1).receipt.deployId === view.records.at(-1).receipt.deployId) {
      await write(current.records.at(-1).receipt.intent, "finalize");
    }
  } else if (button === "fault" && current.next?.kind === "need") {
    for (const intent of plan.operations) {
      if ((await inspect()).next?.operationId !== intent.operationId) break;
      await write(intent, "submit");
      if (intent.kind === "confirmation") {
        render({ status: "disconnected", next: null, records: [],
          detail: "Bob has no reply. Reload or read owner receipts with a fresh client before taking any action." });
        return;
      }
      await write(intent, "finalize");
    }
  }
  render(await inspect());
}

async function guard(fn) {
  buttons.forEach(id => { el(id).disabled = true; });
  try { await fn(); }
  catch (error) {
    render({ status: "unavailable", detail: error.message, records: [], next: null });
    if (!plan || Object.keys(databases).length !== 2) buttons.forEach(id => { el(id).disabled = true; });
  }
}
buttons.forEach(id => el(id).addEventListener("click", () => guard(() => act(id))));
await guard(async () => {
  const response = await fetch("./data/cooperation/design.json");
  if (!response.ok) throw new Error("Design unavailable. Reload to retry.");
  plan = ridePlan(await response.json());
  for (const name of Object.keys(plan.networks)) databases[name] = await openOwner(name);
  render(await inspect());
});
