import test from "node:test";
import assert from "node:assert/strict";
import { keccak256, toHex } from "viem";
import { buildWOTSMerkleTree, getMerkleProof, signWOTS, verifyWOTSLocal } from "../src/wots-pq.mjs";

const seed = keccak256(toHex("silenttender-pq-js-test-seed"));
const tree = buildWOTSMerkleTree(seed);

test("WOTS+ Merkle tree builds 16 deterministic leaves and 32-byte root", () => {
  assert.equal(tree.leaves.length, 16);
  assert.match(tree.root, /^0x[0-9a-f]{64}$/);
});

test("WOTS+ signs and verifies valid digest across multiple leaf indices", () => {
  for (const leafIdx of [0, 3, 7, 12, 15]) {
    const digest = keccak256(toHex(`SILENTTENDER_QDAY_DRILL_${leafIdx}`));
    const sig = signWOTS(seed, leafIdx, digest);
    const proof = getMerkleProof(tree, leafIdx);
    assert.equal(sig.length, 67);
    assert.equal(proof.length, 4);
    assert.equal(verifyWOTSLocal(tree.root, leafIdx, digest, sig, proof), true);
  }
});

test("WOTS+ rejects tampered signature element (forgery defense)", () => {
  const leafIdx = 5;
  const digest = keccak256(toHex("SILENTTENDER_FORGERY_TEST"));
  const sig = signWOTS(seed, leafIdx, digest);
  const proof = getMerkleProof(tree, leafIdx);

  const forged = [...sig];
  forged[10] = keccak256(toHex("attacker-guess"));
  assert.equal(verifyWOTSLocal(tree.root, leafIdx, digest, forged, proof), false);
});

test("WOTS+ rejects wrong Merkle proof or wrong message digest", () => {
  const leafIdx = 2;
  const digest = keccak256(toHex("REAL_DIGEST"));
  const sig = signWOTS(seed, leafIdx, digest);
  const wrongProof = getMerkleProof(tree, 9);
  assert.equal(verifyWOTSLocal(tree.root, leafIdx, digest, sig, wrongProof), false);

  const goodProof = getMerkleProof(tree, leafIdx);
  const wrongDigest = keccak256(toHex("TAMPERED_DIGEST"));
  assert.equal(verifyWOTSLocal(tree.root, leafIdx, wrongDigest, sig, goodProof), false);
});
