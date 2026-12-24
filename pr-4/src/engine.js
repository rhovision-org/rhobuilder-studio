// rhobuilder's own design check and contract generator, compiled to WebAssembly
// (engine/). This file only moves text in and out; it decides nothing.

export async function loadEngine(bytes) {
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const { memory, alloc, release, check } = instance.exports;

  function put(text) {
    const data = new TextEncoder().encode(text);
    const ptr = alloc(data.length) >>> 0;
    new Uint8Array(memory.buffer, ptr, data.length).set(data);
    return [ptr, data.length];
  }

  // Same inputs as `rhobuilder design check`: a design and a registry, as JSON text.
  return function runCheck(designText, registryText) {
    const design = put(designText);
    const registry = put(registryText);
    const packed = BigInt.asUintN(64, check(...design, ...registry));
    const ptr = Number(packed >> 32n);
    const length = Number(packed & 0xffffffffn);
    const report = JSON.parse(new TextDecoder().decode(new Uint8Array(memory.buffer, ptr, length)));
    release(...design);
    release(...registry);
    release(ptr, length);
    return report;
  };
}
