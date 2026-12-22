#![no_std]
//! SALT — Secure Agent Lock Trust: pay-on-proof escrow for AI agents.
//!
//! An agent (buyer) locks XLM in this contract before calling a paid API.
//! If the vendor delivers what was promised, the buyer releases the locked
//! amount to the vendor, recording the SHA-256 proof hash of the response.
//! If delivery fails or times out, the buyer refunds. After the deadline
//! anyone may refund, so funds can never be stranded in the contract.
//! An escrow settles exactly once: locked -> released | refunded.

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, token, Address, BytesN, Env,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NotFound = 1,
    NotLocked = 2,
    Expired = 3,
    BadInput = 4,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Status {
    Locked,
    Released,
    Refunded,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Escrow {
    pub id: u64,
    pub buyer: Address,
    pub vendor: Address,
    /// Amount in stroops (the asset's smallest unit).
    pub amount: i128,
    /// SHA-256 of the agreed delivery rule.
    pub rule_hash: BytesN<32>,
    /// Unix seconds; the vendor must deliver before this.
    pub deadline: u64,
    pub created_at: u64,
    pub settled_at: Option<u64>,
    pub status: Status,
    /// SHA-256 of the vendor's raw response, set on release.
    pub proof_hash: Option<BytesN<32>>,
    /// 0 = rule_failed, 1 = timeout, 2 = unreachable. Set on refund.
    pub refund_reason: Option<u32>,
}

#[contracttype]
pub enum DataKey {
    Token,
    NextId,
    Escrow(u64),
}

// Keep escrow records alive well past any demo deadline (~30 days of ledgers).
const TTL_THRESHOLD: u32 = 100_000;
const TTL_EXTEND_TO: u32 = 518_400;

#[contract]
pub struct SaltEscrow;

#[contractimpl]
impl SaltEscrow {
    /// `token` is the Stellar Asset Contract for the escrowed asset
    /// (native XLM on testnet for SALT).
    pub fn __constructor(env: Env, token: Address) {
        env.storage().instance().set(&DataKey::Token, &token);
        env.storage().instance().set(&DataKey::NextId, &1u64);
    }

    pub fn token(env: Env) -> Address {
        env.storage().instance().get(&DataKey::Token).unwrap()
    }

    /// Lock `amount` stroops from buyer into the contract. Buyer authorizes.
    pub fn create(
        env: Env,
        buyer: Address,
        vendor: Address,
        amount: i128,
        rule_hash: BytesN<32>,
        deadline: u64,
    ) -> Result<Escrow, Error> {
        buyer.require_auth();
        let now = env.ledger().timestamp();
        if amount <= 0 || deadline <= now || buyer == vendor {
            return Err(Error::BadInput);
        }

        let token = Self::token(env.clone());
        token::Client::new(&env, &token).transfer(
            &buyer,
            &env.current_contract_address(),
            &amount,
        );

        let id: u64 = env.storage().instance().get(&DataKey::NextId).unwrap();
        env.storage().instance().set(&DataKey::NextId, &(id + 1));

        let escrow = Escrow {
            id,
            buyer,
            vendor,
            amount,
            rule_hash,
            deadline,
            created_at: now,
            settled_at: None,
            status: Status::Locked,
            proof_hash: None,
            refund_reason: None,
        };
        Self::save(&env, &escrow);
        Ok(escrow)
    }

    /// Pay the vendor. Only the buyer, only while locked, only before the
    /// deadline. Records the proof hash of the delivered response.
    pub fn release(env: Env, id: u64, proof_hash: BytesN<32>) -> Result<Escrow, Error> {
        let mut escrow = Self::load(&env, id)?;
        escrow.buyer.require_auth();
        if escrow.status != Status::Locked {
            return Err(Error::NotLocked);
        }
        let now = env.ledger().timestamp();
        if now >= escrow.deadline {
            return Err(Error::Expired);
        }

        let token = Self::token(env.clone());
        token::Client::new(&env, &token).transfer(
            &env.current_contract_address(),
            &escrow.vendor,
            &escrow.amount,
        );

        escrow.status = Status::Released;
        escrow.proof_hash = Some(proof_hash);
        escrow.settled_at = Some(now);
        Self::save(&env, &escrow);
        Ok(escrow)
    }

    /// Return the locked amount to the buyer. The buyer may refund at any
    /// time while locked; after the deadline anyone may call this so the
    /// funds cannot be stranded. `reason`: 0 rule_failed, 1 timeout,
    /// 2 unreachable.
    pub fn refund(env: Env, id: u64, reason: u32) -> Result<Escrow, Error> {
        if reason > 2 {
            return Err(Error::BadInput);
        }
        let mut escrow = Self::load(&env, id)?;
        if escrow.status != Status::Locked {
            return Err(Error::NotLocked);
        }
        let now = env.ledger().timestamp();
        if now < escrow.deadline {
            // Before expiry only the buyer can pull the money back.
            escrow.buyer.require_auth();
        }

        let token = Self::token(env.clone());
        token::Client::new(&env, &token).transfer(
            &env.current_contract_address(),
            &escrow.buyer,
            &escrow.amount,
        );

        escrow.status = Status::Refunded;
        escrow.refund_reason = Some(reason);
        escrow.settled_at = Some(now);
        Self::save(&env, &escrow);
        Ok(escrow)
    }

    /// Read an escrow. Read-only; needs no authorization.
    pub fn get(env: Env, id: u64) -> Option<Escrow> {
        env.storage().persistent().get(&DataKey::Escrow(id))
    }

    fn load(env: &Env, id: u64) -> Result<Escrow, Error> {
        env.storage()
            .persistent()
            .get(&DataKey::Escrow(id))
            .ok_or(Error::NotFound)
    }

    fn save(env: &Env, escrow: &Escrow) {
        let key = DataKey::Escrow(escrow.id);
        env.storage().persistent().set(&key, escrow);
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::testutils::{Address as _, Ledger};
    use soroban_sdk::token::StellarAssetClient;

    fn setup() -> (Env, SaltEscrowClient<'static>, Address, Address, Address) {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(1_000);
        let admin = Address::generate(&env);
        let token_id = env.register_stellar_asset_contract_v2(admin.clone());
        let token = token_id.address();
        let contract_id = env.register(SaltEscrow, (token.clone(),));
        let client = SaltEscrowClient::new(&env, &contract_id);
        let buyer = Address::generate(&env);
        let vendor = Address::generate(&env);
        StellarAssetClient::new(&env, &token).mint(&buyer, &10_000_000);
        (env, client, token, buyer, vendor)
    }

    #[test]
    fn release_and_refund_paths_settle_once() {
        let (env, client, token, buyer, vendor) = setup();
        let rule = BytesN::from_array(&env, &[1u8; 32]);
        let proof = BytesN::from_array(&env, &[2u8; 32]);

        let e1 = client.create(&buyer, &vendor, &500_000, &rule, &2_000);
        assert_eq!(e1.status, Status::Locked);
        let released = client.release(&e1.id, &proof);
        assert_eq!(released.status, Status::Released);
        assert_eq!(token::Client::new(&env, &token).balance(&vendor), 500_000);
        assert_eq!(
            client.try_release(&e1.id, &proof),
            Err(Ok(Error::NotLocked))
        );

        let e2 = client.create(&buyer, &vendor, &500_000, &rule, &2_000);
        let refunded = client.refund(&e2.id, &0);
        assert_eq!(refunded.status, Status::Refunded);
        assert_eq!(token::Client::new(&env, &token).balance(&buyer), 9_500_000);
        assert_eq!(client.try_refund(&e2.id, &1), Err(Ok(Error::NotLocked)));
        assert_eq!(client.get(&999), None);
    }

    #[test]
    fn expired_release_rejected_and_anyone_can_refund() {
        let (env, client, _token, buyer, vendor) = setup();
        let rule = BytesN::from_array(&env, &[1u8; 32]);
        let proof = BytesN::from_array(&env, &[2u8; 32]);
        let e = client.create(&buyer, &vendor, &100, &rule, &2_000);
        env.ledger().set_timestamp(2_500);
        assert_eq!(client.try_release(&e.id, &proof), Err(Ok(Error::Expired)));
        let refunded = client.refund(&e.id, &1);
        assert_eq!(refunded.status, Status::Refunded);
    }
}
