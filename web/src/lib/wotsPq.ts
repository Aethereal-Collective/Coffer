import { keccak256, encodePacked, hexToBytes } from "viem";

/**
 * Browser-side Winternitz One-Time Signature (WOTS+, w=16) + 16-leaf Merkle Tree Prover.
 * Byte-for-byte identical to contracts/src/WOTSPQVerifier.sol on QDay Aevum (Chain ID 44005).
 */

function chainHash(x: `0x${string}`, leafIdx: number, chainIdx: number): `0x${string}` {
  return keccak256(encodePacked(["bytes32", "uint16", "uint16"], [x, leafIdx, chainIdx]));
}

function advanceChain(start: `0x${string}`, steps: number, leafIdx: number, chainIdx: number): `0x${string}` {
  let cur = start;
  for (let s = 0; s < steps; s++) {
    cur = chainHash(cur, leafIdx, chainIdx);
  }
  return cur;
}

function deriveSecret(masterSeed: `0x${string}`, leafIdx: number, chainIdx: number): `0x${string}` {
  return keccak256(
    encodePacked(["bytes32", "uint256", "uint256"], [masterSeed, BigInt(leafIdx), BigInt(chainIdx)])
  );
}

export interface WOTSTree {
  root: `0x${string}`;
  leaves: `0x${string}`[];
  lvl1: `0x${string}`[];
  lvl2: `0x${string}`[];
  lvl3: `0x${string}`[];
}

export function buildWOTSMerkleTree(masterSeed: `0x${string}`): WOTSTree {
  const leaves: `0x${string}`[] = [];
  const types67 = Array(67).fill("bytes32") as ("bytes32")[];

  for (let l = 0; l < 16; l++) {
    const pks: `0x${string}`[] = [];
    for (let i = 0; i < 67; i++) {
      pks.push(advanceChain(deriveSecret(masterSeed, l, i), 15, l, i));
    }
    leaves.push(keccak256(encodePacked(types67, pks)));
  }

  const lvl1: `0x${string}`[] = [];
  for (let i = 0; i < 8; i++) {
    lvl1.push(keccak256(encodePacked(["bytes32", "bytes32"], [leaves[2 * i], leaves[2 * i + 1]])));
  }
  const lvl2: `0x${string}`[] = [];
  for (let i = 0; i < 4; i++) {
    lvl2.push(keccak256(encodePacked(["bytes32", "bytes32"], [lvl1[2 * i], lvl1[2 * i + 1]])));
  }
  const lvl3: `0x${string}`[] = [];
  for (let i = 0; i < 2; i++) {
    lvl3.push(keccak256(encodePacked(["bytes32", "bytes32"], [lvl2[2 * i], lvl2[2 * i + 1]])));
  }
  const root = keccak256(encodePacked(["bytes32", "bytes32"], [lvl3[0], lvl3[1]]));

  return { root, leaves, lvl1, lvl2, lvl3 };
}

export function getMerkleProof(tree: WOTSTree, leafIdx: number): `0x${string}`[] {
  return [
    tree.leaves[leafIdx ^ 1],
    tree.lvl1[(leafIdx >> 1) ^ 1],
    tree.lvl2[(leafIdx >> 2) ^ 1],
    tree.lvl3[(leafIdx >> 3) ^ 1],
  ];
}

export function signWOTS(masterSeed: `0x${string}`, leafIdx: number, msgHash: `0x${string}`): `0x${string}`[] {
  const bytes = hexToBytes(msgHash);
  const sig: `0x${string}`[] = [];
  let checksum = 0;

  for (let i = 0; i < 64; i++) {
    const b = bytes[i >> 1];
    const nibble = (i & 1) === 0 ? b >> 4 : b & 0x0f;
    checksum += 15 - nibble;
    sig.push(advanceChain(deriveSecret(masterSeed, leafIdx, i), nibble, leafIdx, i));
  }

  const cNibbles = [(checksum >> 8) & 0x0f, (checksum >> 4) & 0x0f, checksum & 0x0f];
  for (let j = 0; j < 3; j++) {
    const idx = 64 + j;
    sig.push(advanceChain(deriveSecret(masterSeed, leafIdx, idx), cNibbles[j], leafIdx, idx));
  }
  return sig;
}

export function verifyWOTS(
  root: `0x${string}`,
  leafIdx: number,
  msgHash: `0x${string}`,
  sig: `0x${string}`[],
  proof: `0x${string}`[]
): boolean {
  const bytes = hexToBytes(msgHash);
  const pks: `0x${string}`[] = [];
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

  let computed = keccak256(encodePacked(Array(67).fill("bytes32") as ("bytes32")[], pks));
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
