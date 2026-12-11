import { keccak256, encodePacked, hexToBytes } from "viem";

/**
 * Pure TypeScript/JS Winternitz One-Time Signature (WOTS+, w=16) + 16-leaf Merkle Tree Prover.
 * Byte-for-byte compatible with contracts/src/WOTSPQVerifier.sol on QDay Aevum (Shanghai EVM).
 */

export function chainHash(x, leafIdx, chainIdx) {
  return keccak256(encodePacked(["bytes32", "uint16", "uint16"], [x, leafIdx, chainIdx]));
}

export function advanceChain(start, steps, leafIdx, chainIdx) {
  let cur = start;
  for (let s = 0; s < steps; s++) {
    cur = chainHash(cur, leafIdx, chainIdx);
  }
  return cur;
}

export function deriveLeafSecret(masterSeed, leafIdx, chainIdx) {
  return keccak256(
    encodePacked(["bytes32", "uint256", "uint256"], [masterSeed, BigInt(leafIdx), BigInt(chainIdx)])
  );
}

export function buildWOTSMerkleTree(masterSeed) {
  const leaves = [];
  for (let l = 0; l < 16; l++) {
    const pks = [];
    for (let i = 0; i < 67; i++) {
      const sk = deriveLeafSecret(masterSeed, l, i);
      pks.push(advanceChain(sk, 15, l, i));
    }
    const types = Array(67).fill("bytes32");
    leaves.push(keccak256(encodePacked(types, pks)));
  }

  const lvl1 = [];
  for (let i = 0; i < 8; i++) {
    lvl1.push(keccak256(encodePacked(["bytes32", "bytes32"], [leaves[2 * i], leaves[2 * i + 1]])));
  }
  const lvl2 = [];
  for (let i = 0; i < 4; i++) {
    lvl2.push(keccak256(encodePacked(["bytes32", "bytes32"], [lvl1[2 * i], lvl1[2 * i + 1]])));
  }
  const lvl3 = [];
  for (let i = 0; i < 2; i++) {
    lvl3.push(keccak256(encodePacked(["bytes32", "bytes32"], [lvl2[2 * i], lvl2[2 * i + 1]])));
  }
  const root = keccak256(encodePacked(["bytes32", "bytes32"], [lvl3[0], lvl3[1]]));

  return { root, leaves, lvl1, lvl2, lvl3 };
}

export function getMerkleProof(tree, leafIdx) {
  return [
    tree.leaves[leafIdx ^ 1],
    tree.lvl1[(leafIdx >> 1) ^ 1],
    tree.lvl2[(leafIdx >> 2) ^ 1],
    tree.lvl3[(leafIdx >> 3) ^ 1],
  ];
}

export function signWOTS(masterSeed, leafIdx, msgHash) {
  const bytes = hexToBytes(msgHash);
  const sig = [];
  let checksum = 0;

  for (let i = 0; i < 64; i++) {
    const b = bytes[i >> 1];
    const nibble = (i & 1) === 0 ? b >> 4 : b & 0x0f;
    checksum += 15 - nibble;
    sig.push(advanceChain(deriveLeafSecret(masterSeed, leafIdx, i), nibble, leafIdx, i));
  }

  const cNibbles = [(checksum >> 8) & 0x0f, (checksum >> 4) & 0x0f, checksum & 0x0f];
  for (let j = 0; j < 3; j++) {
    const idx = 64 + j;
    sig.push(advanceChain(deriveLeafSecret(masterSeed, leafIdx, idx), cNibbles[j], leafIdx, idx));
  }
  return sig;
}

export function verifyWOTSLocal(root, leafIdx, msgHash, sig, proof) {
  const bytes = hexToBytes(msgHash);
  const pks = [];
  let checksum = 0;

  for (let i = 0; i < 64; i++) {
    const b = bytes[i >> 1];
    const nibble = (i & 1) === 0 ? b >> 4 : b & 0x0f;
    checksum += 15 - nibble;
    pks.push(advanceChain(sig[i], 15 - nibble, leafIdx, i));
  }
  const cNibbles = [(checksum >> 8) & 0x0f, (checksum >> 4) & 0x0f, checksum & 0x0f];
  for (let j = 0; j < 3; j++) {
    const idx = 64 + j;
    pks.push(advanceChain(sig[idx], 15 - cNibbles[j], leafIdx, idx));
  }

  let computed = keccak256(encodePacked(Array(67).fill("bytes32"), pks));
  let idx = leafIdx;
  for (let lvl = 0; lvl < 4; lvl++) {
    const sibling = proof[lvl];
    computed =
      (idx & 1) === 0
        ? keccak256(encodePacked(["bytes32", "bytes32"], [computed, sibling]))
        : keccak256(encodePacked(["bytes32", "bytes32"], [sibling, computed]));
    idx >>= 1;
  }
  return computed === root;
}
