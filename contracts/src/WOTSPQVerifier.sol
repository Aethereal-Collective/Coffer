// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title WOTSPQVerifier
/// @notice Pure-Solidity (Shanghai EVM) Winternitz One-Time Signature (WOTS+, w=16) + 16-leaf Merkle Tree
///         Post-Quantum Signature Verifier. Zero ECDSA reliance; quantum-resistant hash-based cryptography.
/// @dev Parameters:
///      - Hash function: keccak256 (256-bit security; 128-bit post-quantum Grover security)
///      - Winternitz parameter w = 16 (4-bit nibbles, 15 hash steps per chain)
///      - Message chains: 64 (256 / 4)
///      - Checksum chains: 3 (max checksum = 64 * 15 = 960 < 16^3 = 4096)
///      - Total chains L = 67
///      - Merkle tree depth = 4 (16 one-time signatures per pqMerkleRoot)
library WOTSPQVerifier {
    uint256 internal constant W_MAX = 15;
    uint256 internal constant MSG_CHAINS = 64;
    uint256 internal constant CSUM_CHAINS = 3;
    uint256 internal constant TOTAL_CHAINS = 67;
    uint256 internal constant TREE_DEPTH = 4;

    /// @notice Domain-separated chain step hash H(x, leafIdx, chainIdx).
    function chainHash(bytes32 x, uint256 leafIdx, uint256 chainIdx) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked(x, uint16(leafIdx), uint16(chainIdx)));
    }

    /// @notice Advances a chain value `steps` times.
    function advanceChain(
        bytes32 start,
        uint256 steps,
        uint256 leafIdx,
        uint256 chainIdx
    ) internal pure returns (bytes32 cur) {
        cur = start;
        for (uint256 s = 0; s < steps; ++s) {
            cur = chainHash(cur, leafIdx, chainIdx);
        }
    }

    /// @notice Verifies a WOTS+ signature + depth-4 Merkle proof against `pqMerkleRoot`.
    /// @param pqMerkleRoot 32-byte Merkle root of 16 WOTS+ one-time public keys.
    /// @param leafIdx Leaf index (0..15).
    /// @param msgHash 32-byte message digest being authenticated.
    /// @param sig 67 chain elements of the WOTS+ signature.
    /// @param merkleProof 4 sibling hashes from leaf to root.
    function verify(
        bytes32 pqMerkleRoot,
        uint256 leafIdx,
        bytes32 msgHash,
        bytes32[67] calldata sig,
        bytes32[4] calldata merkleProof
    ) internal pure returns (bool) {
        if (pqMerkleRoot == bytes32(0) || leafIdx >= (1 << TREE_DEPTH)) {
            return false;
        }

        bytes32[67] memory pubKeys;
        uint256 checksum = 0;

        // 1. Recover 64 message public key chain endpoints
        for (uint256 i = 0; i < MSG_CHAINS; ++i) {
            uint8 b = uint8(msgHash[i >> 1]);
            uint256 nibble = (i & 1) == 0 ? (b >> 4) : (b & 0x0F);
            checksum += (W_MAX - nibble);
            pubKeys[i] = advanceChain(sig[i], W_MAX - nibble, leafIdx, i);
        }

        // 2. Recover 3 checksum public key chain endpoints
        uint256[3] memory cNibbles = [
            (checksum >> 8) & 0x0F,
            (checksum >> 4) & 0x0F,
            checksum & 0x0F
        ];
        for (uint256 j = 0; j < CSUM_CHAINS; ++j) {
            uint256 chainIdx = MSG_CHAINS + j;
            pubKeys[chainIdx] = advanceChain(sig[chainIdx], W_MAX - cNibbles[j], leafIdx, chainIdx);
        }

        // 3. Hash all 67 recovered chain endpoints into leaf hash
        bytes32 computed = keccak256(abi.encodePacked(pubKeys));

        // 4. Verify depth-4 Merkle proof against pqMerkleRoot
        uint256 idx = leafIdx;
        for (uint256 level = 0; level < TREE_DEPTH; ++level) {
            bytes32 sibling = merkleProof[level];
            if ((idx & 1) == 0) {
                computed = keccak256(abi.encodePacked(computed, sibling));
            } else {
                computed = keccak256(abi.encodePacked(sibling, computed));
            }
            idx >>= 1;
        }

        return computed == pqMerkleRoot;
    }
}
