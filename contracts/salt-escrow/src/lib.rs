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
    /// Client-generated idempotency reference (random 32 bytes chosen by
    /// the buyer before submitting). Lets the buyer recover this escrow
    /// after an ambiguous submission timeout instead of stranding a lock.
    pub client_ref: BytesN<32>,
}

#[contracttype]
pub enum DataKey {
    Token,
    NextId,
    Escrow(u64),
    /// client_ref -> escrow id, for idempotent create / recovery lookup.
    ClientRef(BytesN<32>),
}

// Keep escrow records alive well past any permitted deadline. Entries are
// extended to 518,400 ledgers (~30 days at ~5s/ledger), and create rejects
// deadlines more than MAX_DEADLINE_WINDOW_SECS (7 days) out, so a locked
// escrow can never outlive its storage TTL and need restoration before it
// can be read or settled.
const TTL_THRESHOLD: u32 = 100_000;
const TTL_EXTEND_TO: u32 = 518_400;
pub const MAX_DEADLINE_WINDOW_SECS: u64 = 7 * 24 * 60 * 60;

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
    ///
    /// `client_ref` is a random 32-byte idempotency key chosen by the buyer
    /// before submitting. Re-calling create with the same ref and identical
    /// terms returns the existing escrow without transferring again, so a
    /// buyer whose submission confirmation timed out can safely recover
    /// (or use `get_by_ref`) instead of double-locking or stranding funds.
    /// The same ref with different terms is rejected.
    pub fn create(
        env: Env,
        buyer: Address,
        vendor: Address,
        amount: i128,
        rule_hash: BytesN<32>,
        deadline: u64,
        client_ref: BytesN<32>,
    ) -> Result<Escrow, Error> {
        buyer.require_auth();
        let now = env.ledger().timestamp();
        if amount <= 0
            || deadline <= now
            || deadline > now + MAX_DEADLINE_WINDOW_SECS
            || buyer == vendor
        {
            return Err(Error::BadInput);
        }

        if let Some(existing) = Self::get_by_ref(env.clone(), client_ref.clone()) {
            if existing.buyer == buyer
                && existing.vendor == vendor
                && existing.amount == amount
                && existing.rule_hash == rule_hash
                && existing.deadline == deadline
            {
                return Ok(existing);
            }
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
            client_ref,
        };
        env.storage()
            .persistent()
            .set(&DataKey::ClientRef(escrow.client_ref.clone()), &id);
        env.storage().persistent().extend_ttl(
            &DataKey::ClientRef(escrow.client_ref.clone()),
            TTL_THRESHOLD,
            TTL_EXTEND_TO,
        );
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

    /// Recover an escrow by its client idempotency reference. Read-only.
    pub fn get_by_ref(env: Env, client_ref: BytesN<32>) -> Option<Escrow> {
        let id: u64 = env
            .storage()
            .persistent()
            .get(&DataKey::ClientRef(client_ref))?;
        Self::get(env, id)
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

    fn refn(env: &Env, n: u8) -> BytesN<32> {
        BytesN::from_array(env, &[n; 32])
    }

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

        let e1 = client.create(&buyer, &vendor, &500_000, &rule, &2_000, &refn(&env, 11));
        assert_eq!(e1.status, Status::Locked);
        let released = client.release(&e1.id, &proof);
        assert_eq!(released.status, Status::Released);
        assert_eq!(token::Client::new(&env, &token).balance(&vendor), 500_000);
        assert_eq!(
            client.try_release(&e1.id, &proof),
            Err(Ok(Error::NotLocked))
        );

        let e2 = client.create(&buyer, &vendor, &500_000, &rule, &2_000, &refn(&env, 12));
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
        let e = client.create(&buyer, &vendor, &100, &rule, &2_000, &refn(&env, 13));
        env.ledger().set_timestamp(2_500);
        assert_eq!(client.try_release(&e.id, &proof), Err(Ok(Error::Expired)));
        let refunded = client.refund(&e.id, &1);
        assert_eq!(refunded.status, Status::Refunded);
    }
    #[test]
    fn invalid_inputs_rejected() {
        let (env, client, _token, buyer, vendor) = setup();
        let rule = BytesN::from_array(&env, &[1u8; 32]);
        // zero / negative amount
        assert_eq!(
            client.try_create(&buyer, &vendor, &0, &rule, &2_000, &refn(&env, 21)),
            Err(Ok(Error::BadInput))
        );
        assert_eq!(
            client.try_create(&buyer, &vendor, &-5, &rule, &2_000, &refn(&env, 22)),
            Err(Ok(Error::BadInput))
        );
        // past / present deadline (now = 1_000)
        assert_eq!(
            client.try_create(&buyer, &vendor, &100, &rule, &1_000, &refn(&env, 23)),
            Err(Ok(Error::BadInput))
        );
        assert_eq!(
            client.try_create(&buyer, &vendor, &100, &rule, &999, &refn(&env, 24)),
            Err(Ok(Error::BadInput))
        );
        // buyer == vendor
        assert_eq!(
            client.try_create(&buyer, &buyer, &100, &rule, &2_000, &refn(&env, 25)),
            Err(Ok(Error::BadInput))
        );
        // bad refund reason
        let e = client.create(&buyer, &vendor, &100, &rule, &2_000, &refn(&env, 26));
        assert_eq!(client.try_refund(&e.id, &3), Err(Ok(Error::BadInput)));
    }

    #[test]
    fn deadline_bounded_well_inside_storage_ttl() {
        let (env, client, _token, buyer, vendor) = setup();
        let rule = BytesN::from_array(&env, &[1u8; 32]);
        let now = 1_000u64;
        // Exactly at the 7-day bound: accepted.
        let e = client.create(
            &buyer,
            &vendor,
            &100,
            &rule,
            &(now + MAX_DEADLINE_WINDOW_SECS),
            &refn(&env, 31),
        );
        assert_eq!(e.status, Status::Locked);
        // One second beyond: rejected, so no escrow can outlive its TTL.
        assert_eq!(
            client.try_create(
                &buyer,
                &vendor,
                &100,
                &rule,
                &(now + MAX_DEADLINE_WINDOW_SECS + 1),
                &refn(&env, 32),
            ),
            Err(Ok(Error::BadInput))
        );
    }

    #[test]
    fn create_is_idempotent_by_client_ref() {
        let (env, client, token, buyer, vendor) = setup();
        let rule = BytesN::from_array(&env, &[1u8; 32]);
        let r = refn(&env, 41);
        let e1 = client.create(&buyer, &vendor, &500_000, &rule, &2_000, &r);
        let buyer_after_first = token::Client::new(&env, &token).balance(&buyer);
        // Ambiguous-submission retry: same ref + same terms returns the
        // same escrow and does NOT transfer again.
        let e2 = client.create(&buyer, &vendor, &500_000, &rule, &2_000, &r);
        assert_eq!(e2.id, e1.id);
        assert_eq!(
            token::Client::new(&env, &token).balance(&buyer),
            buyer_after_first
        );
        // Recovery lookup by ref.
        assert_eq!(client.get_by_ref(&r).unwrap().id, e1.id);
        assert_eq!(client.get_by_ref(&refn(&env, 42)), None);
        // Same ref, different terms: rejected.
        assert_eq!(
            client.try_create(&buyer, &vendor, &400_000, &rule, &2_000, &r),
            Err(Ok(Error::BadInput))
        );
    }

    #[test]
    fn only_buyer_can_release_or_refund_before_deadline() {
        let (env, client, _token, buyer, vendor) = setup();
        let rule = BytesN::from_array(&env, &[1u8; 32]);
        let proof = BytesN::from_array(&env, &[2u8; 32]);
        let e = client.create(&buyer, &vendor, &100, &rule, &2_000, &refn(&env, 51));
        // No authorizations at all: release and early refund must fail
        // (both require the buyer's auth), escrow stays locked.
        env.set_auths(&[]);
        assert!(client.try_release(&e.id, &proof).is_err());
        assert!(client.try_refund(&e.id, &0).is_err());
        assert_eq!(client.get(&e.id).unwrap().status, Status::Locked);
        // After the deadline anyone may refund, even with no auths, so
        // funds can never be stranded.
        env.ledger().set_timestamp(2_500);
        let refunded = client.refund(&e.id, &1);
        assert_eq!(refunded.status, Status::Refunded);
        // Double settle still rejected.
        env.mock_all_auths();
        assert_eq!(client.try_refund(&e.id, &1), Err(Ok(Error::NotLocked)));
        assert_eq!(
            client.try_release(&e.id, &proof),
            Err(Ok(Error::NotLocked))
        );
    }
}
