//! rholo's Rholang interpreter in the browser, for trying a contract out.
//!
//! Nothing about the language is decided here: a term is parsed and reduced by
//! the pinned rholo commit, over an empty in-memory tuple space. There is no
//! network, no block, no fee and no signature. A "person" is a name turned into
//! a stand-in public key that nobody holds a private key for.
//!
//! `address_of` and `sign_deploy` are for the test network: they do what the
//! node does, with the node's own code. They send nothing; src/network.js does.

use std::collections::BTreeMap;
use std::sync::Arc;

use rchain_crypto::hash::blake2b256_hash::Blake2b256Hash;
use rchain_crypto::hash::blake2b512_random::Blake2b512Random;
use rchain_crypto::signatures::secp256k1::Secp256k1;
use rchain_models::ast::{Expr, Par};
use rchain_models::casper::protocol::casper_message::{
    deploy_signing_preimage, ChainDomain, DeployData, DeployDomain,
};
use rchain_models::normalizer_env::{DEPLOYER_ID_URI, DEPLOY_ID_URI};
use rchain_models::rholang::RhoType::{RhoDeployId, RhoDeployerId};
use rchain_models::runtime::{BindPattern, ListParWithRandom, TaggedContinuation};
use rchain_models::sorted::SortedProc;
use rchain_rholang::runtime::RhoRuntime;
use rchain_rholang::scheduler::EffectMode;
use rchain_rholang::storage::RhoMatch;
use rchain_rholang::util::rev_address::RevAddress;
use rchain_rspace::factory::create_history_repository;
use rchain_rspace::hot_store::InMemHotStore;
use rchain_rspace::rspace::{JoinCleanupMode, RSpace};
use rchain_shared::base16;
use rchain_shared::store_manager::InMemoryStoreManager;
use serde_json::{json, Value};
use wasm_bindgen::prelude::*;

fn hash(text: &str) -> Vec<u8> {
    Blake2b256Hash::create(text.as_bytes()).as_bytes().to_vec()
}

fn key_of(person: &str) -> Vec<u8> {
    let mut key = vec![4];
    key.extend(hash(&format!("x:{person}")));
    key.extend(hash(&format!("y:{person}")));
    key
}

/// Ground data as JSON. Sets, maps and tuples keep their kind; anything that is
/// not plain data (a name, a process) is only marked as such.
fn to_json(par: &Par) -> Value {
    let list = |items: &[Par]| items.iter().map(to_json).collect::<Vec<_>>();
    match par.exprs.as_slice() {
        [] if *par == Par::default() => Value::Null,
        [Expr::GBool(value)] => json!(value),
        [Expr::GInt(value)] => json!({"int": value.to_string()}),
        [Expr::GBigInt(value)] => json!({"int": value.to_string()}),
        [Expr::GString(value)] | [Expr::GUri(value)] => json!(value),
        [Expr::EList(value)] => json!({"list": list(&value.ps)}),
        [Expr::ETuple(value)] => json!({"tuple": list(&value.ps)}),
        [Expr::ESet(value)] => json!({"set": list(&value.ps)}),
        [Expr::EMap(value)] => {
            json!({"map": value.kvs.iter().map(|(k, v)| json!([to_json(k), to_json(v)])).collect::<Vec<_>>()})
        }
        _ => json!({"other": true}),
    }
}

fn key_from(secret: &str) -> Result<(Vec<u8>, Vec<u8>), String> {
    let secret = base16::decode(secret)
        .filter(|bytes| bytes.len() == 32 && Secp256k1::sec_key_verify(bytes))
        .ok_or("this is not a key")?;
    let public = Secp256k1::to_public_bytes(&secret).map_err(|error| error.to_string())?;
    Ok((secret, public))
}

/// The address the holder of this secret key (64 hex digits) has.
#[wasm_bindgen]
pub fn address_of(secret: &str) -> Result<String, String> {
    let (_, public) = key_from(secret)?;
    RevAddress::from_deployer_id(&public).map(|address| address.to_base58()).ok_or_else(|| "this key has no address".into())
}

/// Sign a deploy for one chain, named by the hash of its first block, so that
/// the signature is worth nothing on any other. Returns the body of
/// `POST /api/deploy` as JSON. Numbers are `f64` because that is what a page has.
#[wasm_bindgen]
#[allow(clippy::too_many_arguments)]
pub fn sign_deploy(
    secret: &str, term: String, shard: String, genesis: &str,
    timestamp: f64, phlo_limit: f64, phlo_price: f64, after_block: f64,
) -> Result<String, String> {
    let (secret, public) = key_from(secret)?;
    let chain = ChainDomain::from_hex(genesis).map_err(|error| error.to_string())?;
    let data = DeployData {
        term,
        timestamp: timestamp as i64,
        phlo_price: phlo_price as i64,
        phlo_limit: phlo_limit as i64,
        valid_after_block_number: after_block as i64,
        shard_id: shard,
        attachments: Vec::new(),
    };
    let digest = Blake2b256Hash::create(&deploy_signing_preimage(&data, DeployDomain::Chain(chain)));
    let signature = Secp256k1::sign_bytes(digest.as_bytes(), &secret).map_err(|error| error.to_string())?;
    Ok(json!({
        "data": data,
        "deployer": base16::encode(&public),
        "signature": base16::encode(&signature),
        "sigAlgorithm": "secp256k1",
    })
    .to_string())
}

/// One private in-memory world. Each `deploy` runs to the end before the next.
#[wasm_bindgen]
pub struct Runner {
    runtime: RhoRuntime,
    count: std::cell::Cell<u64>,
}

#[wasm_bindgen]
impl Runner {
    pub async fn create() -> Result<Runner, String> {
        let manager = InMemoryStoreManager::default();
        let history = create_history_repository::<SortedProc, BindPattern, ListParWithRandom, TaggedContinuation>(
            &manager, "rspace",
        )
        .await
        .map_err(|error| format!("{error:?}"))?;
        let reader = history.get_history_reader(history.root()).await;
        let hot = Arc::new(InMemHotStore::new(reader.base()));
        let (space, _) =
            RSpace::create_with_replay(history.clone(), hot, Arc::new(RhoMatch), JoinCleanupMode::PreserveWaiting);
        let runtime = RhoRuntime::create_with_effect_mode(
            space, history, SortedProc::default(), false, EffectMode::Sequential,
        )
        .await
        .map_err(|error| error.to_string())?;
        Ok(Runner { runtime, count: std::cell::Cell::new(0) })
    }

    /// The address a contract sees when this person calls it.
    pub fn address(&self, person: &str) -> Option<String> {
        RevAddress::from_deployer_id(&key_of(person)).map(|address| address.to_base58())
    }

    /// The block a contract sees from now on (`rho:block:data`). Time does not
    /// pass by itself here, so whoever holds the world says how late it is.
    pub fn set_block(&self, number: u32) {
        let mut data = self.runtime.block_data();
        data.block_number = i64::from(number).try_into().unwrap_or(data.block_number);
        self.runtime.set_block_data(data);
    }

    /// Run a term as this person. Returns JSON: `{"replies": [...]}` with what it
    /// sent on its deploy id, or `{"error": "..."}`, after which nothing it did remains.
    pub async fn deploy(&self, term: String, person: String) -> String {
        let count = self.count.get() + 1;
        self.count.set(count);
        let id = hash(&format!("deploy:{count}"));
        let env = BTreeMap::from([
            (DEPLOY_ID_URI.to_string(), RhoDeployId::apply(id.clone())),
            (DEPLOYER_ID_URI.to_string(), RhoDeployerId::apply(key_of(&person))),
        ]);
        let before = self.runtime.create_soft_checkpoint().await;
        let result = self.runtime.evaluate_with_env(&term, &env, &Blake2b512Random::from_init(&id)).await;
        let error = match result {
            Ok(result) if result.succeeded() => None,
            Ok(result) => Some(result.errors.iter().map(ToString::to_string).collect::<Vec<_>>().join("; ")),
            Err(error) => Some(error.to_string()),
        };
        if let Some(error) = error {
            return match self.runtime.revert_to_soft_checkpoint(before).await {
                Ok(()) => json!({"error": error}),
                Err(revert) => json!({"error": format!("{error}; could not undo: {revert:?}")}),
            }
            .to_string();
        }
        match self.runtime.get_data_par(&SortedProc::new(RhoDeployId::apply(id))).await {
            Ok(replies) => json!({"replies": replies.iter().map(to_json).collect::<Vec<_>>()}).to_string(),
            Err(error) => json!({"error": format!("{error:?}")}).to_string(),
        }
    }
}
