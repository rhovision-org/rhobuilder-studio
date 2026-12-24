//! rhobuilder in the browser: `design check` and the generated contracts.
//!
//! Nothing is decided here. The validation, the reuse gate and the contract
//! patterns are called from the pinned rhobuilder commit, in the same order as
//! `rhobuilder design check` and `rhobuilder new`.

use std::collections::BTreeMap;

use rhobuilder_core::contracts::{self, PrimitiveInfo};
use rhobuilder_registry::{reuse, Registry};
use serde_json::{json, Value};

/// Check a design and, if it passes, generate its contracts.
pub fn run(design: &str, registry: &str) -> Value {
    let design = match rhobuilder_core::design::parse(design) {
        Ok(design) => design,
        Err(error) => return json!({"error": error.to_string()}),
    };
    let registry: Registry = match serde_json::from_str(registry) {
        Ok(registry) => registry,
        Err(error) => return json!({"error": format!("invalid registry: {error}")}),
    };
    let validation = design.validate();
    let gate = reuse::check(&design, &registry);
    let ok = validation.ok && gate.ok;

    let mut files = BTreeMap::new();
    let mut contracts_error = None;
    if ok {
        // As in the CLI: r-gen roots resolve with two arguments, the others with three.
        let primitives: BTreeMap<String, PrimitiveInfo> = registry
            .primitives
            .iter()
            .filter_map(|primitive| {
                let component = primitive.component.clone()?;
                let info = PrimitiveInfo {
                    component,
                    owner: primitive.owner.clone(),
                    resolve_arity: if primitive.owner == "r-gen" { 2 } else { 3 },
                    pinned_commit: primitive.pinned_commit.clone(),
                    origin_sha256: None,
                };
                Some((primitive.id.clone(), info))
            })
            .collect();
        match contracts::generate(&design, &primitives) {
            Ok(generated) => {
                for (path, bytes) in generated.files {
                    files.insert(path, String::from_utf8_lossy(&bytes).into_owned());
                }
            }
            Err(error) => contracts_error = Some(error.to_string()),
        }
    }
    json!({
        "ok": ok,
        "validation": validation,
        "reuse": {"ok": gate.ok, "verdict": gate.verdict, "checks": gate.checks, "conflicts": gate.conflicts},
        "files": files,
        "contractsError": contracts_error,
    })
}

/// Reserve `len` bytes for the caller to write into.
#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    Box::into_raw(vec![0u8; len].into_boxed_slice()).cast()
}

/// Release a buffer from `alloc` or `check`.
///
/// # Safety
/// `ptr` and `len` must describe one live buffer returned by this module.
#[no_mangle]
pub unsafe extern "C" fn release(ptr: *mut u8, len: usize) {
    drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)));
}

/// Run on two UTF-8 buffers. Returns `ptr << 32 | len` of a JSON buffer.
///
/// # Safety
/// Both pairs must describe live buffers from `alloc`.
#[no_mangle]
pub unsafe extern "C" fn check(design: *const u8, design_len: usize, registry: *const u8, registry_len: usize) -> u64 {
    let design = String::from_utf8_lossy(std::slice::from_raw_parts(design, design_len));
    let registry = String::from_utf8_lossy(std::slice::from_raw_parts(registry, registry_len));
    let out = run(&design, &registry).to_string().into_bytes().into_boxed_slice();
    let len = out.len();
    let ptr = Box::into_raw(out).cast::<u8>();
    ((ptr as u64) << 32) | len as u64
}
