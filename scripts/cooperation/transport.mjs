import { fork } from "node:child_process";
import { once } from "node:events";

export async function startOwner(network, file) {
  const child = fork(new URL("./owner.mjs", import.meta.url), [network, file], { stdio: ["ignore", "ignore", "inherit", "ipc"] });
  const exited = once(child, "exit");
  try {
    const descriptor = await Promise.race([
      once(child, "message", { signal: AbortSignal.timeout(10000) }).then(([value]) => value),
      exited.then(([code]) => { throw new Error("Owner exited during startup: " + code); }),
    ]);
    return { descriptor, async stop() { if (child.connected) child.disconnect(); await exited; } };
  } catch (error) { child.kill(); throw error; }
}

export function client(owners) {
  async function request(network, id, role, challenge, command) {
    const { url, capabilities } = owners[network];
    const target = new URL("/ride", url);
    target.searchParams.set("id", id);
    if (challenge) target.searchParams.set("challenge", challenge);
    const response = await fetch(target, {
      method: command ? "POST" : "GET",
      body: command ? JSON.stringify(command) : undefined,
      headers: { authorization: "Bearer " + capabilities[role] },
      signal: AbortSignal.timeout(3000), redirect: "error", cache: "no-store",
    });
    const data = await response.json();
    if (!response.ok) throw new Error(String(data));
    return data;
  }
  return {
    read: (network, id, challenge) => request(network, id, "reader", challenge),
    write: (principal, command) => request(command.intent.network, command.intent.interactionId, principal, null, command),
  };
}
