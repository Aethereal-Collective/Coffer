// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {ItUSD8} from "../src/interfaces/ItUSD8.sol";
import {VendorRegistry} from "../src/VendorRegistry.sol";
import {SilentTender} from "../src/SilentTender.sol";

/// @title AevumForkTest
/// @notice Fork test against the REAL deployed tUSD8 (0x4565...3483) on QDay Aevum Testnet (Chain ID 44005).
///         Run with: forge test --match-path test/AevumFork.t.sol --fork-url https://rpc-test.qday.info -vv
contract AevumForkTest is Test {
    address constant REAL_TUSD8 = 0x456569838f1d43009A91ebA4263147Afd7233483;
    bytes32 constant RECEIVE_WITH_AUTHORIZATION_TYPEHASH = keccak256(
        "ReceiveWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)"
    );

    ItUSD8 public tusd8;
    VendorRegistry public registry;
    SilentTender public tender;

    uint256 internal buyerPk = 0xBEEF01;
    address internal buyer;
    address internal vendor1 = makeAddr("forkVendor1");
    address internal vendor2 = makeAddr("forkVendor2");
    address internal feeRecipient = makeAddr("forkFeeRecipient");

    function setUp() public {
        // Only run when actually forked to QDay Aevum (44005)
        if (block.chainid != 44005) return;

        buyer = vm.addr(buyerPk);
        tusd8 = ItUSD8(REAL_TUSD8);
        registry = new VendorRegistry(address(this));
        tender = new SilentTender(REAL_TUSD8, address(registry), feeRecipient);
        registry.setSettlementContract(address(tender));

        // Fund buyer and vendors with real tUSD8 on the fork
        deal(REAL_TUSD8, buyer, 100e6);
        deal(REAL_TUSD8, vendor1, 10e6);
        deal(REAL_TUSD8, vendor2, 10e6);

        vm.prank(vendor1);
        registry.registerVendor("fork-alpha", "https://alpha.example/agent.json");
        vm.prank(vendor2);
        registry.registerVendor("fork-beta", "https://beta.example/agent.json");
        registry.setVendorVerified(vendor1, true);
        registry.setVendorVerified(vendor2, true);
    }

    function test_Fork_RealTUSD8_EIP3009_FullLifecycle() public {
        if (block.chainid != 44005) return;

        assertEq(tusd8.decimals(), 6);

        // 1. Buyer creates RFP (2.00 tUSD8 max budget, 0.20 tUSD8 bond — fits single Discord faucet claim)
        vm.prank(buyer);
        uint256 rfpId = tender.createRFP(
            buyer,
            "Aevum Fork Security Audit",
            keccak256("spec-fork"),
            2_000_000,
            200_000,
            300,
            300,
            1 days,
            1 hours,
            true
        );

        // 2. Commit sealed bids
        bytes32 s1 = keccak256("fs1");
        bytes32 c1 = tender.computeCommitHash(rfpId, vendor1, 1_500_000, keccak256("p1"), s1);
        vm.startPrank(vendor1);
        tusd8.approve(address(tender), 200_000);
        tender.commitBid(rfpId, c1);
        vm.stopPrank();

        bytes32 s2 = keccak256("fs2");
        bytes32 c2 = tender.computeCommitHash(rfpId, vendor2, 1_200_000, keccak256("p2"), s2);
        vm.startPrank(vendor2);
        tusd8.approve(address(tender), 200_000);
        tender.commitBid(rfpId, c2);
        vm.stopPrank();

        // 3. Reveal phase
        skip(301);
        vm.prank(vendor1);
        tender.revealBid(rfpId, 1_500_000, keccak256("p1"), s1);
        vm.prank(vendor2);
        tender.revealBid(rfpId, 1_200_000, keccak256("p2"), s2);

        // 4. Award & Settle via REAL tUSD8 EIP-3009 receiveWithAuthorization
        skip(301);
        bytes32 nonce = keccak256("aevum-fork-eip3009-nonce-1");
        uint256 validBefore = block.timestamp + 1 hours;
        bytes32 structHash = keccak256(
            abi.encode(
                RECEIVE_WITH_AUTHORIZATION_TYPEHASH,
                buyer,
                address(tender),
                1_200_000,
                0,
                validBefore,
                nonce
            )
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", tusd8.DOMAIN_SEPARATOR(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(buyerPk, digest);

        uint256 buyerBefore = tusd8.balanceOf(buyer);
        vm.prank(buyer);
        tender.awardAndSettleWithAuthorization(rfpId, 0, validBefore, nonce, v, r, s);
        assertEq(tusd8.balanceOf(buyer), buyerBefore - 1_200_000);

        // 5. Delivery & Payout
        vm.prank(vendor2);
        tender.submitDelivery(rfpId, keccak256("ipfs://fork-delivery"));

        uint256 v2Before = tusd8.balanceOf(vendor2);
        vm.prank(buyer);
        tender.confirmDelivery(rfpId);

        uint256 expectedFee = (1_200_000 * 50) / 10_000; // 0.5%
        assertEq(tusd8.balanceOf(vendor2), v2Before + (1_200_000 - expectedFee));
    }
}
