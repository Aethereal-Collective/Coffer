// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {StdInvariant} from "forge-std/StdInvariant.sol";
import {MockTUSD8} from "./mocks/MockTUSD8.sol";
import {VendorRegistry} from "../src/VendorRegistry.sol";
import {SilentTender} from "../src/SilentTender.sol";

/// @notice Stateful fuzz handler exercising randomized SilentTender lifecycles.
contract SilentTenderHandler is Test {
    MockTUSD8 public tusd8;
    VendorRegistry public registry;
    SilentTender public tender;

    address public buyer;
    address[] public vendors;
    uint256[] public activeRfpIds;

    struct SavedCommit {
        uint256 amount;
        bytes32 propHash;
        bytes32 salt;
        bool committed;
        bool revealed;
    }

    mapping(uint256 => mapping(address => SavedCommit)) public commits;

    uint256 public ghostCalls;

    constructor(MockTUSD8 _tusd8, VendorRegistry _registry, SilentTender _tender, address _buyer, address[] memory _vendors) {
        tusd8 = _tusd8;
        registry = _registry;
        tender = _tender;
        buyer = _buyer;
        vendors = _vendors;
    }

    function createRFP(uint256 maxBudgetRaw, uint256 bondRaw) external {
        uint256 maxBudget = bound(maxBudgetRaw, 10e6, 200e6);
        uint256 bond = bound(bondRaw, 0, 5e6);

        vm.prank(buyer);
        uint256 rfpId = tender.createRFP(
            buyer,
            "Fuzzed RFP",
            keccak256(abi.encodePacked("spec", ghostCalls++)),
            maxBudget,
            bond,
            300,
            300,
            3600,
            3600,
            true
        );
        activeRfpIds.push(rfpId);
    }

    function commitBid(uint256 rfpSeed, uint256 vendorSeed, uint256 bidRaw) external {
        if (activeRfpIds.length == 0) return;
        uint256 rfpId = activeRfpIds[rfpSeed % activeRfpIds.length];
        address vendor = vendors[vendorSeed % vendors.length];

        SilentTender.RFP memory rfp = tender.getRFP(rfpId);
        if (rfp.status != SilentTender.RFPStatus.Open || block.timestamp >= rfp.commitDeadline) return;
        if (commits[rfpId][vendor].committed) return;

        // Allow both valid bids (<= maxBudget) and rogue over-budget bids (> maxBudget)
        uint256 bidAmount = bound(bidRaw, 1e6, rfp.maxBudget * 2);
        bytes32 propHash = keccak256(abi.encodePacked("prop", rfpId, vendor));
        bytes32 salt = keccak256(abi.encodePacked("salt", rfpId, vendor, ghostCalls++));
        bytes32 commitHash = tender.computeCommitHash(rfpId, vendor, bidAmount, propHash, salt);

        vm.startPrank(vendor);
        if (rfp.bidBond > 0) {
            tusd8.approve(address(tender), rfp.bidBond);
        }
        tender.commitBid(rfpId, commitHash);
        vm.stopPrank();

        commits[rfpId][vendor] = SavedCommit({
            amount: bidAmount,
            propHash: propHash,
            salt: salt,
            committed: true,
            revealed: false
        });
    }

    function warpAndReveal(uint256 rfpSeed, uint256 vendorSeed) external {
        if (activeRfpIds.length == 0) return;
        uint256 rfpId = activeRfpIds[rfpSeed % activeRfpIds.length];
        address vendor = vendors[vendorSeed % vendors.length];

        SilentTender.RFP memory rfp = tender.getRFP(rfpId);
        SavedCommit storage c = commits[rfpId][vendor];
        if (!c.committed || c.revealed || rfp.status != SilentTender.RFPStatus.Open) return;

        if (block.timestamp < rfp.commitDeadline) {
            vm.warp(uint256(rfp.commitDeadline) + 1);
        }
        if (block.timestamp >= rfp.revealDeadline) return;

        vm.prank(vendor);
        tender.revealBid(rfpId, c.amount, c.propHash, c.salt);
        c.revealed = true;
    }

    function awardAndComplete(uint256 rfpSeed) external {
        if (activeRfpIds.length == 0) return;
        uint256 rfpId = activeRfpIds[rfpSeed % activeRfpIds.length];
        SilentTender.RFP memory rfp = tender.getRFP(rfpId);

        if (rfp.status != SilentTender.RFPStatus.Open || rfp.winningVendor == address(0)) return;
        if (block.timestamp < rfp.revealDeadline) {
            vm.warp(uint256(rfp.revealDeadline) + 1);
        }

        vm.startPrank(buyer);
        tusd8.approve(address(tender), rfp.winningBid);
        tender.awardAndSettle(rfpId);
        vm.stopPrank();

        vm.prank(rfp.winningVendor);
        tender.submitDelivery(rfpId, keccak256(abi.encodePacked("delivered", rfpId)));

        vm.prank(buyer);
        tender.confirmDelivery(rfpId);
    }

    function withdrawAllCredits() external {
        for (uint256 i = 0; i < vendors.length; ++i) {
            if (tender.claimableCredits(vendors[i]) > 0) {
                vm.prank(vendors[i]);
                tender.withdrawCredits();
            }
        }
        if (tender.claimableCredits(buyer) > 0) {
            vm.prank(buyer);
            tender.withdrawCredits();
        }
    }

    function getRfpCount() external view returns (uint256) {
        return activeRfpIds.length;
    }
}

/// @title SilentTenderInvariantTest
/// @notice Proves protocol solvency and budget-cap safety across randomized multi-step sequences.
contract SilentTenderInvariantTest is StdInvariant, Test {
    MockTUSD8 public tusd8;
    VendorRegistry public registry;
    SilentTender public tender;
    SilentTenderHandler public handler;

    address public buyer = makeAddr("invBuyer");
    address public feeRecipient = makeAddr("invFeeRecipient");
    address[] public vendors;

    function setUp() public {
        vm.warp(1_700_000_000);
        tusd8 = new MockTUSD8();
        registry = new VendorRegistry(address(this));
        tender = new SilentTender(address(tusd8), address(registry), feeRecipient);
        registry.setSettlementContract(address(tender));

        tusd8.mint(buyer, 1_000_000e6);

        string[3] memory handles = ["inv-vendor-a", "inv-vendor-b", "inv-vendor-c"];
        for (uint256 i = 0; i < 3; ++i) {
            address v = makeAddr(handles[i]);
            vendors.push(v);
            tusd8.mint(v, 100_000e6);
            vm.prank(v);
            registry.registerVendor(handles[i], "https://agent.example");
            registry.setVendorVerified(v, true);
        }

        handler = new SilentTenderHandler(tusd8, registry, tender, buyer, vendors);
        targetContract(address(handler));
    }

    /// @notice Winning bid can NEVER exceed maxBudget regardless of any rogue/injected bids.
    function invariant_WinnerNeverExceedsMaxBudget() public view {
        uint256 total = tender.nextRfpId();
        for (uint256 id = 1; id < total; ++id) {
            SilentTender.RFP memory rfp = tender.getRFP(id);
            if (rfp.winningVendor != address(0)) {
                assertLe(rfp.winningBid, rfp.maxBudget, "Winning bid exceeded maxBudget");
                assertGt(rfp.winningBid, 0, "Winning bid must be positive");
            }
        }
    }

    /// @notice Contract tUSD8 balance must always cover all claimable credits + active escrows.
    function invariant_ContractBalanceCoversAllCreditsAndEscrows() public view {
        uint256 totalClaimable = tender.claimableCredits(buyer) + tender.claimableCredits(feeRecipient);
        for (uint256 i = 0; i < vendors.length; ++i) {
            totalClaimable += tender.claimableCredits(vendors[i]);
        }

        uint256 activeEscrows = 0;
        uint256 total = tender.nextRfpId();
        for (uint256 id = 1; id < total; ++id) {
            SilentTender.RFP memory rfp = tender.getRFP(id);
            if (rfp.status == SilentTender.RFPStatus.Awarded || rfp.status == SilentTender.RFPStatus.Delivered) {
                activeEscrows += rfp.winningBid;
            }
        }

        assertGe(
            tusd8.balanceOf(address(tender)),
            totalClaimable + activeEscrows,
            "Contract insolvent: balance below liabilities"
        );
    }
}
