// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {MockTUSD8} from "./mocks/MockTUSD8.sol";
import {VendorRegistry} from "../src/VendorRegistry.sol";
import {SilentTender} from "../src/SilentTender.sol";
import {WOTSPQVerifier} from "../src/WOTSPQVerifier.sol";

/// @title WOTSPQTest
/// @notice Full test suite for on-chain WOTS+ (w=16) + 16-leaf Merkle Tree Post-Quantum Cryptography
///         integrated into SilentTender (Q-Day Attack Drills, Forgery Rejection, Replay Prevention, Award Sealing).
contract WOTSPQTest is Test {
    MockTUSD8 public tusd8;
    VendorRegistry public registry;
    SilentTender public tender;

    address internal buyer = makeAddr("pqBuyer");
    address internal agent = makeAddr("pqAgent");
    address internal vendor = makeAddr("pqVendor");
    address internal feeRecipient = makeAddr("pqFee");

    bytes32 internal masterSeed = keccak256("silenttender-pq-master-seed-2026");
    bytes32[16] internal leaves;
    bytes32 internal merkleRoot;

    function setUp() public {
        vm.warp(1_700_000_000);
        tusd8 = new MockTUSD8();
        registry = new VendorRegistry(address(this));
        tender = new SilentTender(address(tusd8), address(registry), feeRecipient);
        registry.setSettlementContract(address(tender));

        tusd8.mint(buyer, 500e6);
        tusd8.mint(vendor, 50e6);
        vm.prank(vendor);
        registry.registerVendor("pq-vendor", "https://pq.example/agent.json");
        registry.setVendorVerified(vendor, true);

        // Build 16-leaf WOTS+ Merkle Tree off-chain in test setup
        for (uint256 l = 0; l < 16; ++l) {
            leaves[l] = _computeLeafHash(l);
        }
        merkleRoot = _computeRoot();
    }

    function _sk(uint256 leafIdx, uint256 chainIdx) internal view returns (bytes32) {
        return keccak256(abi.encodePacked(masterSeed, leafIdx, chainIdx));
    }

    function _computeLeafHash(uint256 leafIdx) internal view returns (bytes32) {
        bytes32[67] memory pks;
        for (uint256 i = 0; i < 67; ++i) {
            pks[i] = WOTSPQVerifier.advanceChain(_sk(leafIdx, i), 15, leafIdx, i);
        }
        return keccak256(abi.encodePacked(pks));
    }

    function _computeRoot() internal view returns (bytes32) {
        bytes32[8] memory lvl1;
        for (uint256 i = 0; i < 8; ++i) {
            lvl1[i] = keccak256(abi.encodePacked(leaves[2 * i], leaves[2 * i + 1]));
        }
        bytes32[4] memory lvl2;
        for (uint256 i = 0; i < 4; ++i) {
            lvl2[i] = keccak256(abi.encodePacked(lvl1[2 * i], lvl1[2 * i + 1]));
        }
        bytes32[2] memory lvl3;
        for (uint256 i = 0; i < 2; ++i) {
            lvl3[i] = keccak256(abi.encodePacked(lvl2[2 * i], lvl2[2 * i + 1]));
        }
        return keccak256(abi.encodePacked(lvl3[0], lvl3[1]));
    }

    function _merkleProof(uint256 leafIdx) internal view returns (bytes32[4] memory proof) {
        bytes32[8] memory lvl1;
        for (uint256 i = 0; i < 8; ++i) {
            lvl1[i] = keccak256(abi.encodePacked(leaves[2 * i], leaves[2 * i + 1]));
        }
        bytes32[4] memory lvl2;
        for (uint256 i = 0; i < 4; ++i) {
            lvl2[i] = keccak256(abi.encodePacked(lvl1[2 * i], lvl1[2 * i + 1]));
        }
        bytes32[2] memory lvl3;
        for (uint256 i = 0; i < 2; ++i) {
            lvl3[i] = keccak256(abi.encodePacked(lvl2[2 * i], lvl2[2 * i + 1]));
        }

        proof[0] = leaves[leafIdx ^ 1];
        proof[1] = lvl1[(leafIdx >> 1) ^ 1];
        proof[2] = lvl2[(leafIdx >> 2) ^ 1];
        proof[3] = lvl3[(leafIdx >> 3) ^ 1];
    }

    function _signWOTS(uint256 leafIdx, bytes32 msgHash) internal view returns (bytes32[67] memory sig) {
        uint256 checksum = 0;
        for (uint256 i = 0; i < 64; ++i) {
            uint8 b = uint8(msgHash[i >> 1]);
            uint256 nibble = (i & 1) == 0 ? (b >> 4) : (b & 0x0F);
            checksum += (15 - nibble);
            sig[i] = WOTSPQVerifier.advanceChain(_sk(leafIdx, i), nibble, leafIdx, i);
        }
        uint256[3] memory cNibbles = [(checksum >> 8) & 0x0F, (checksum >> 4) & 0x0F, checksum & 0x0F];
        for (uint256 j = 0; j < 3; ++j) {
            uint256 idx = 64 + j;
            sig[idx] = WOTSPQVerifier.advanceChain(_sk(leafIdx, idx), cNibbles[j], leafIdx, idx);
        }
    }

    function _setupMandateWithPQ() internal {
        vm.startPrank(buyer);
        tender.configureMandate(
            agent, 50e6, 100e6, 500e6, uint64(block.timestamp + 7 days), true, bytes32(0)
        );
        tender.setMandatePQRoot(agent, merkleRoot);
        vm.stopPrank();
    }

    // -------------------------------------------------------------------------
    // Tests
    // -------------------------------------------------------------------------

    function test_WOTS_QDayDrill_EmergencyFreezeWithoutECDSA() public {
        _setupMandateWithPQ();

        uint256 leafIdx = 3;
        bytes32 digest = keccak256(
            abi.encodePacked("SILENTTENDER_WOTS_FREEZE_V1", block.chainid, address(tender), buyer, agent, leafIdx)
        );
        bytes32[67] memory sig = _signWOTS(leafIdx, digest);
        bytes32[4] memory proof = _merkleProof(leafIdx);

        // Anyone (watchtower/relayer) can submit the valid WOTS+ PQ signature without ECDSA owner key
        vm.prank(makeAddr("pqWatchtower"));
        tender.emergencyFreezeWithWOTS(buyer, agent, leafIdx, sig, proof);

        // Compromised agent is immediately frozen
        vm.prank(agent);
        vm.expectRevert(SilentTender.MandateFrozen.selector);
        tender.createRFP(buyer, "Post-QDay", keccak256("s"), 10e6, 0, 100, 100, 1 days, 1 hours, true);
    }

    function test_WOTS_ForgedSignatureReverts() public {
        _setupMandateWithPQ();

        uint256 leafIdx = 5;
        bytes32 digest = keccak256(
            abi.encodePacked("SILENTTENDER_WOTS_FREEZE_V1", block.chainid, address(tender), buyer, agent, leafIdx)
        );
        bytes32[67] memory sig = _signWOTS(leafIdx, digest);
        bytes32[4] memory proof = _merkleProof(leafIdx);

        // Tamper 1 bit in chain element 12
        sig[12] = bytes32(uint256(sig[12]) ^ 1);

        vm.expectRevert(SilentTender.InvalidPQSignature.selector);
        tender.emergencyFreezeWithWOTS(buyer, agent, leafIdx, sig, proof);
    }

    function test_WOTS_WrongMerkleProofReverts() public {
        _setupMandateWithPQ();

        uint256 leafIdx = 2;
        bytes32 digest = keccak256(
            abi.encodePacked("SILENTTENDER_WOTS_FREEZE_V1", block.chainid, address(tender), buyer, agent, leafIdx)
        );
        bytes32[67] memory sig = _signWOTS(leafIdx, digest);
        bytes32[4] memory badProof = _merkleProof(7);

        vm.expectRevert(SilentTender.InvalidPQSignature.selector);
        tender.emergencyFreezeWithWOTS(buyer, agent, leafIdx, sig, badProof);
    }

    function test_WOTS_OneTimeLeafReplayReverts() public {
        _setupMandateWithPQ();

        uint256 leafIdx = 0;
        bytes32 digest = keccak256(
            abi.encodePacked("SILENTTENDER_WOTS_FREEZE_V1", block.chainid, address(tender), buyer, agent, leafIdx)
        );
        bytes32[67] memory sig = _signWOTS(leafIdx, digest);
        bytes32[4] memory proof = _merkleProof(leafIdx);

        tender.emergencyFreezeWithWOTS(buyer, agent, leafIdx, sig, proof);

        // Replaying the exact same WOTS+ one-time leaf MUST revert
        vm.expectRevert(abi.encodeWithSelector(SilentTender.PQLeafAlreadyUsed.selector, leafIdx));
        tender.emergencyFreezeWithWOTS(buyer, agent, leafIdx, sig, proof);
    }

    function test_WOTS_SealAwardOnChainPostQuantum() public {
        _setupMandateWithPQ();

        vm.prank(agent);
        uint256 rfpId = tender.createRFP(
            buyer, "PQ Sealed Audit", keccak256("s"), 40e6, 0, 100, 100, 1 days, 1 hours, true
        );
        bytes32 salt = keccak256("pq-salt");
        bytes32 cHash = tender.computeCommitHash(rfpId, vendor, 28e6, keccak256("p"), salt);
        vm.prank(vendor);
        tender.commitBid(rfpId, cHash);

        skip(101);
        vm.prank(vendor);
        tender.revealBid(rfpId, 28e6, keccak256("p"), salt);

        uint256 leafIdx = 9;
        bytes32 digest = keccak256(
            abi.encodePacked("SILENTTENDER_WOTS_AWARD_V1", block.chainid, address(tender), rfpId, vendor, uint256(28e6), leafIdx)
        );
        bytes32[67] memory sig = _signWOTS(leafIdx, digest);
        bytes32[4] memory proof = _merkleProof(leafIdx);

        tender.sealAwardWithWOTS(rfpId, leafIdx, sig, proof);
        assertTrue(tender.rfpPQSealed(rfpId));
    }

    function testFuzz_WOTS_ValidSignatureForAnyLeaf(uint8 rawLeaf) public {
        _setupMandateWithPQ();
        uint256 leafIdx = uint256(rawLeaf) % 16;

        bytes32 digest = keccak256(
            abi.encodePacked("SILENTTENDER_WOTS_FREEZE_V1", block.chainid, address(tender), buyer, agent, leafIdx)
        );
        bytes32[67] memory sig = _signWOTS(leafIdx, digest);
        bytes32[4] memory proof = _merkleProof(leafIdx);

        tender.emergencyFreezeWithWOTS(buyer, agent, leafIdx, sig, proof);
    }

    /// @notice Reconfiguring a mandate must preserve consumed PQ leaves so a one-time signature
    ///         can never be replayed after an unfreeze / cap update.
    function test_WOTS_ReconfigurePreservesUsedLeaves() public {
        _setupMandateWithPQ();

        uint256 leafIdx = 0;
        bytes32 digest = keccak256(
            abi.encodePacked("SILENTTENDER_WOTS_FREEZE_V1", block.chainid, address(tender), buyer, agent, leafIdx)
        );
        bytes32[67] memory sig = _signWOTS(leafIdx, digest);
        bytes32[4] memory proof = _merkleProof(leafIdx);

        tender.emergencyFreezeWithWOTS(buyer, agent, leafIdx, sig, proof);

        // Owner re-enables the mandate by reconfiguring caps (what the UI does on "Resume").
        vm.prank(buyer);
        tender.configureMandate(
            agent, 50e6, 100e6, 500e6, uint64(block.timestamp + 7 days), true, keccak256("freeze")
        );

        // The consumed leaf bitmap survived, so the old signature is still unusable.
        vm.expectRevert(abi.encodeWithSelector(SilentTender.PQLeafAlreadyUsed.selector, leafIdx));
        tender.emergencyFreezeWithWOTS(buyer, agent, leafIdx, sig, proof);
    }
}
