// Submit a simulated Soroban transaction and wait for it to succeed.
//
// Why the fee-bump path exists: on Stellar testnet the rent for creating
// contract-code / persistent entries can push the resource fee past the
// transaction fee field's uint32 limit (~429 XLM). CAP-0066's answer is a
// fee-bump transaction: the inner transaction carries an arbitrary fee and
// the fee bump (int64 fee) covers the declared resource fee. Friendbot
// testnet XLM has no value, so paying testnet rent this way is fine; the
// adapter refuses non-testnet passphrases before reaching here.
import { Transaction, TransactionBuilder, rpc, scValToNative } from "@stellar/stellar-sdk";

const UINT32_MAX = 4294967295n;

/**
 * @param {object} opts
 * @param {rpc.Server} opts.server
 * @param {import("@stellar/stellar-sdk").Keypair} opts.signer
 * @param {string} opts.passphrase
 * @param {import("@stellar/stellar-sdk").Transaction} opts.tx simulated tx
 * @param {object} opts.sim successful simulation result
 * @returns {Promise<{hash: string, value: any}>} hash of the submitted
 *   transaction (the fee bump when one was needed) and its return value.
 */
export async function submitSoroban({ server, signer, passphrase, tx, sim }) {
  const resourceFee = BigInt(sim.minResourceFee ?? "0");
  let prepared;
  if (resourceFee + 100000n <= UINT32_MAX) {
    prepared = rpc.assembleTransaction(tx, sim).build();
    prepared.sign(signer);
  } else {
    // Build the inner transaction with a placeholder resource fee so the
    // SDK's uint32 check passes, then restore the real declared resource
    // fee in the envelope before signing.
    const builder = rpc.assembleTransaction(tx, sim);
    builder.sorobanData.resourceFee = 0n;
    const inner = builder.build();
    const envelope = inner.toEnvelope();
    envelope.value.tx.fee = 100;
    envelope.value.tx.ext.value.resourceFee = resourceFee;
    const innerTx = new Transaction(envelope, passphrase);
    innerTx.sign(signer);
    prepared = TransactionBuilder.buildFeeBumpTransaction(
      signer,
      "100000",
      innerTx,
      passphrase,
    );
    prepared.sign(signer);
  }

  // The hash is known before submission, so even a network failure while
  // sending is recoverable: the caller can look the transaction / escrow
  // up instead of assuming nothing was locked.
  const preparedHash = prepared.hash().toString("hex");
  let sent;
  try {
    sent = await server.sendTransaction(prepared);
  } catch (error) {
    throw ambiguousError(
      `Stellar send outcome unknown (${error.message}); transaction ${preparedHash} may have landed.`,
      preparedHash,
    );
  }
  if (sent.status === "ERROR") {
    throw new Error(`Stellar send failed: ${JSON.stringify(sent.errorResult ?? sent)}`);
  }
  const hash = sent.hash;
  for (let attempt = 0; attempt < 60; attempt++) {
    const result = await server.getTransaction(hash);
    if (result.status === "SUCCESS") {
      return { hash, value: result.returnValue ? scValToNative(result.returnValue) : null };
    }
    if (result.status === "FAILED") {
      throw new Error(`Stellar transaction ${hash} failed on-chain.`);
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw ambiguousError(
    `Timed out waiting for Stellar transaction ${hash}; it may still land.`,
    hash,
  );
}

/**
 * An error whose on-chain outcome is unknown: the transaction may have
 * landed even though confirmation failed. Callers must recover by lookup
 * (e.g. get_by_ref for escrow creation), never by blind retry.
 */
export function ambiguousError(message, hash) {
  const error = new Error(message);
  error.ambiguous = true;
  error.hash = hash ?? null;
  return error;
}
