// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ItUSD8} from "./interfaces/ItUSD8.sol";
import {VendorRegistry} from "./VendorRegistry.sol";
import {WOTSPQVerifier} from "./WOTSPQVerifier.sol";

/// @title SilentTender
/// @notice Privacy-preserving sealed-bid reverse auction & procurement protocol for AI Agents and B2B teams
///         on QDay Aevum (Chain ID 44005).
/// @dev Key properties:
///      1. Hash-based Commit-Reveal (keccak256, quantum-resistant) prevents bid front-running & undercutting.
///      2. Zero buyer capital lockup during bidding; exact winning bid is pulled via EIP-3009 or ERC-20 upon award.
///      3. Deterministic on-chain winner selection eliminates LLM prompt-injection attacks.
///      4. Scoped Procurement Mandates enforce per-RFP cap, rolling 24h cap, total cap, expiry, CoP, and 1-tx revoke.
///      5. Post-Quantum Hash-Preimage Emergency Freeze lets an owner freeze a mandate even if their ECDSA key is stolen.
contract SilentTender {
    enum RFPStatus {
        Open,
        Awarded,
        Delivered,
        Completed,
        Cancelled,
        Refunded
    }

    struct ProcurementMandate {
        address agent;
        uint256 maxPerRfp;
        uint256 dailyCap;
        uint256 totalCap;
        uint256 spentToday;
        uint256 spentTotal;
        uint64 dailyWindowStart;
        uint64 expiresAt;
        bool requireVerifiedVendors;
        bool active;
        bool pqFrozen;
        bytes32 pqFreezeHash;
        bytes32 pqMerkleRoot;
        uint256 pqUsedLeaves;
    }

    struct RFP {
        uint256 id;
        address buyerOwner;
        address buyerAgent;
        string title;
        bytes32 specHash;
        uint256 maxBudget;
        uint256 bidBond;
        uint64 commitDeadline;
        uint64 revealDeadline;
        uint64 deliveryDeadline;
        uint64 reviewWindow;
        uint64 deliveredAt;
        bool requireVerifiedVendors;
        RFPStatus status;
        uint256 winningBid;
        address winningVendor;
        bytes32 winningProposalHash;
        bytes32 deliveryHash;
        uint32 commitCount;
        uint32 revealCount;
    }

    struct Bid {
        bytes32 commitHash;
        uint256 revealedAmount;
        bytes32 proposalHash;
        uint64 committedAt;
        uint64 revealedAt;
        bool revealed;
        bool rejectedOverBudget;
        bool bondSettled;
    }

    uint16 public constant PROTOCOL_FEE_BPS = 50; // 0.50%
    uint16 public constant BPS_DENOMINATOR = 10_000;
    uint64 public constant DEFAULT_REVIEW_WINDOW = 48 hours;

    ItUSD8 public immutable token;
    VendorRegistry public immutable registry;
    address public immutable feeRecipient;

    uint256 public nextRfpId = 1;
    uint256 private _locked = 1;

    // buyerOwner => agent => ProcurementMandate
    mapping(address => mapping(address => ProcurementMandate)) public mandates;
    // rfpId => RFP
    mapping(uint256 => RFP) private _rfps;
    // rfpId => vendor => Bid
    mapping(uint256 => mapping(address => Bid)) private _bids;
    // rfpId => list of committing vendors (for griefing bond slashing & audit)
    mapping(uint256 => address[]) private _bidders;
    // pull-payment credits in tUSD8 (refunded bonds, slashed bonds, protocol fees)
    mapping(address => uint256) public claimableCredits;
    // rfpId => true if sealed with a verified on-chain WOTS+ Post-Quantum signature
    mapping(uint256 => bool) public rfpPQSealed;

    // -------------------------------------------------------------------------
    // Events
    // -------------------------------------------------------------------------
    event MandateConfigured(
        address indexed buyerOwner,
        address indexed agent,
        uint256 maxPerRfp,
        uint256 dailyCap,
        uint256 totalCap,
        uint64 expiresAt,
        bool requireVerifiedVendors,
        bytes32 pqFreezeHash
    );
    event MandateRevoked(address indexed buyerOwner, address indexed agent);
    event MandatePQFrozen(address indexed buyerOwner, address indexed agent, bytes32 preimageHash);
    event MandatePQRootConfigured(address indexed buyerOwner, address indexed agent, bytes32 pqMerkleRoot);
    event MandateWOTSFrozen(address indexed buyerOwner, address indexed agent, uint256 leafIdx, bytes32 digest);
    event RFPAwardPQSealed(uint256 indexed rfpId, address indexed winningVendor, uint256 winningBid, uint256 leafIdx);

    event RFPCreated(
        uint256 indexed rfpId,
        address indexed buyerOwner,
        address indexed buyerAgent,
        string title,
        bytes32 specHash,
        uint256 maxBudget,
        uint256 bidBond,
        uint64 commitDeadline,
        uint64 revealDeadline,
        uint64 deliveryDeadline,
        bool requireVerifiedVendors
    );
    event BidCommitted(uint256 indexed rfpId, address indexed vendor, bytes32 commitHash, uint256 bondLocked);
    event BidRevealed(uint256 indexed rfpId, address indexed vendor, uint256 bidAmount, bytes32 proposalHash);
    event BidRejectedOverBudget(
        uint256 indexed rfpId,
        address indexed vendor,
        uint256 attemptedAmount,
        uint256 maxBudget
    );
    event RFPAwarded(
        uint256 indexed rfpId,
        address indexed winningVendor,
        uint256 winningBid,
        uint256 buyerSavings,
        bool gaslessEIP3009
    );
    event DeliverySubmitted(uint256 indexed rfpId, address indexed vendor, bytes32 deliveryHash);
    event RFPCompleted(
        uint256 indexed rfpId,
        address indexed winningVendor,
        uint256 vendorPayout,
        uint256 protocolFee
    );
    event RFPCancelled(uint256 indexed rfpId, address indexed by);
    event RFPRefundedOnMissedDelivery(
        uint256 indexed rfpId,
        address indexed buyerOwner,
        uint256 escrowReturned,
        uint256 slashedBond
    );
    event UnrevealedBondSlashed(uint256 indexed rfpId, address indexed vendor, uint256 bondAmount);
    event CreditsWithdrawn(address indexed account, uint256 amount);

    // -------------------------------------------------------------------------
    // Custom Errors
    // -------------------------------------------------------------------------
    error Reentrancy();
    error ZeroAddress();
    error InvalidParams();
    error Unauthorized();
    error MandateInactive();
    error MandateExpired();
    error MandateFrozen();
    error MandateCapExceeded(uint256 requested, uint256 cap);
    error InvalidPQPreimage();
    error InvalidPQSignature();
    error PQLeafAlreadyUsed(uint256 leafIdx);
    error VendorNotVerified(address vendor);
    error InvalidPhase();
    error AlreadyCommitted();
    error NotCommitted();
    error AlreadyRevealed();
    error CommitHashMismatch();
    error ZeroBidAmount();
    error NoValidBids();
    error NothingToClaim();
    error CannotCancel();
    error ReviewWindowNotElapsed();
    error DeliveryDeadlineNotElapsed();
    error TokenTransferFailed();

    modifier nonReentrant() {
        if (_locked != 1) revert Reentrancy();
        _locked = 2;
        _;
        _locked = 1;
    }

    constructor(address _token, address _registry, address _feeRecipient) {
        if (_token == address(0) || _registry == address(0) || _feeRecipient == address(0)) {
            revert ZeroAddress();
        }
        token = ItUSD8(_token);
        registry = VendorRegistry(_registry);
        feeRecipient = _feeRecipient;
    }

    // -------------------------------------------------------------------------
    // 1. Scoped Procurement Mandates + Post-Quantum Hash-Preimage Freeze
    // -------------------------------------------------------------------------

    /// @notice Grants or updates a least-privilege procurement mandate for an AI agent.
    /// @param pqFreezeHash Optional keccak256(secret) enabling quantum-safe emergency freeze without ECDSA owner key.
    function configureMandate(
        address agent,
        uint256 maxPerRfp,
        uint256 dailyCap,
        uint256 totalCap,
        uint64 expiresAt,
        bool requireVerifiedVendors,
        bytes32 pqFreezeHash
    ) external {
        if (agent == address(0)) revert ZeroAddress();
        if (maxPerRfp == 0 || dailyCap < maxPerRfp || totalCap < dailyCap) revert InvalidParams();
        if (expiresAt <= block.timestamp) revert InvalidParams();

        // Preserve the existing post-quantum recovery root, consumed leaf bitmap and spend
        // accounting. Reconfiguring caps must never reset one-time-signature usage or caps.
        ProcurementMandate storage existing = mandates[msg.sender][agent];
        bytes32 existingPqRoot = existing.pqMerkleRoot;
        uint256 existingPqUsedLeaves = existing.pqUsedLeaves;
        uint256 existingSpentToday = existing.spentToday;
        uint256 existingSpentTotal = existing.spentTotal;
        uint64 existingDailyWindowStart = existing.dailyWindowStart;

        mandates[msg.sender][agent] = ProcurementMandate({
            agent: agent,
            maxPerRfp: maxPerRfp,
            dailyCap: dailyCap,
            totalCap: totalCap,
            spentToday: existingSpentToday,
            spentTotal: existingSpentTotal,
            dailyWindowStart: existingDailyWindowStart == 0
                ? uint64(block.timestamp)
                : existingDailyWindowStart,
            expiresAt: expiresAt,
            requireVerifiedVendors: requireVerifiedVendors,
            active: true,
            pqFrozen: false,
            pqFreezeHash: pqFreezeHash,
            pqMerkleRoot: existingPqRoot,
            pqUsedLeaves: existingPqUsedLeaves
        });

        emit MandateConfigured(
            msg.sender,
            agent,
            maxPerRfp,
            dailyCap,
            totalCap,
            expiresAt,
            requireVerifiedVendors,
            pqFreezeHash
        );
    }

    /// @notice Instant 1-tx kill switch for an agent mandate.
    function revokeMandate(address agent) external {
        ProcurementMandate storage m = mandates[msg.sender][agent];
        m.active = false;
        emit MandateRevoked(msg.sender, agent);
    }

    /// @notice Post-quantum emergency freeze: anyone holding the hash preimage can freeze a compromised mandate
    ///         without needing an ECDSA signature from buyerOwner.
    function emergencyFreezeWithPQPreimage(
        address buyerOwner,
        address agent,
        bytes calldata preimage
    ) external {
        ProcurementMandate storage m = mandates[buyerOwner][agent];
        if (m.pqFreezeHash == bytes32(0)) revert InvalidPQPreimage();
        bytes32 hashed = keccak256(preimage);
        if (hashed != m.pqFreezeHash) revert InvalidPQPreimage();

        m.active = false;
        m.pqFrozen = true;
        emit MandatePQFrozen(buyerOwner, agent, hashed);
    }

    /// @notice Registers a 16-leaf WOTS+ Post-Quantum Merkle root on a procurement mandate.
    /// @dev Rotating to a different root resets the consumed-leaf bitmap; re-anchoring the same
    ///      root preserves it so already-spent one-time signature leaves can never be replayed.
    function setMandatePQRoot(address agent, bytes32 pqMerkleRoot) external {
        if (pqMerkleRoot == bytes32(0)) revert InvalidParams();
        ProcurementMandate storage m = mandates[msg.sender][agent];
        if (m.agent == address(0)) revert MandateInactive();
        if (m.pqMerkleRoot != pqMerkleRoot) {
            m.pqUsedLeaves = 0;
        }
        m.pqMerkleRoot = pqMerkleRoot;
        emit MandatePQRootConfigured(msg.sender, agent, pqMerkleRoot);
    }

    /// @notice Real on-chain Post-Quantum WOTS+ emergency freeze (zero ECDSA).
    ///         Any caller can submit a valid WOTS+ signature over the freeze digest to freeze a compromised mandate.
    function emergencyFreezeWithWOTS(
        address buyerOwner,
        address agent,
        uint256 leafIdx,
        bytes32[67] calldata sig,
        bytes32[4] calldata merkleProof
    ) external {
        ProcurementMandate storage m = mandates[buyerOwner][agent];
        if (m.pqMerkleRoot == bytes32(0)) revert InvalidPQSignature();
        if (leafIdx >= 16) revert InvalidPQSignature();
        uint256 bit = 1 << leafIdx;
        if ((m.pqUsedLeaves & bit) != 0) revert PQLeafAlreadyUsed(leafIdx);

        bytes32 digest = keccak256(
            abi.encodePacked("SILENTTENDER_WOTS_FREEZE_V1", block.chainid, address(this), buyerOwner, agent, leafIdx)
        );
        if (!WOTSPQVerifier.verify(m.pqMerkleRoot, leafIdx, digest, sig, merkleProof)) {
            revert InvalidPQSignature();
        }

        m.pqUsedLeaves |= bit;
        m.active = false;
        m.pqFrozen = true;
        emit MandateWOTSFrozen(buyerOwner, agent, leafIdx, digest);
    }

    /// @notice Seals a finalized RFP award with an on-chain verified WOTS+ Post-Quantum signature.
    function sealAwardWithWOTS(
        uint256 rfpId,
        uint256 leafIdx,
        bytes32[67] calldata sig,
        bytes32[4] calldata merkleProof
    ) external {
        RFP storage rfp = _rfps[rfpId];
        if (rfp.id == 0 || rfp.winningVendor == address(0)) revert InvalidPhase();
        address agentKey = rfp.buyerAgent != address(0) ? rfp.buyerAgent : rfp.buyerOwner;
        ProcurementMandate storage m = mandates[rfp.buyerOwner][agentKey];
        if (m.pqMerkleRoot == bytes32(0)) revert InvalidPQSignature();
        if (leafIdx >= 16) revert InvalidPQSignature();
        uint256 bit = 1 << leafIdx;
        if ((m.pqUsedLeaves & bit) != 0) revert PQLeafAlreadyUsed(leafIdx);

        bytes32 digest = keccak256(
            abi.encodePacked(
                "SILENTTENDER_WOTS_AWARD_V1",
                block.chainid,
                address(this),
                rfpId,
                rfp.winningVendor,
                rfp.winningBid,
                leafIdx
            )
        );
        if (!WOTSPQVerifier.verify(m.pqMerkleRoot, leafIdx, digest, sig, merkleProof)) {
            revert InvalidPQSignature();
        }

        m.pqUsedLeaves |= bit;
        rfpPQSealed[rfpId] = true;
        emit RFPAwardPQSealed(rfpId, rfp.winningVendor, rfp.winningBid, leafIdx);
    }

    // -------------------------------------------------------------------------
    // 2. Create Sealed-Bid RFP (Zero Buyer Lockup)
    // -------------------------------------------------------------------------

    /// @notice Creates a sealed-bid reverse auction RFP. Buyer keeps 100% of tUSD8 in wallet during bidding.
    function createRFP(
        address buyerOwner,
        string calldata title,
        bytes32 specHash,
        uint256 maxBudget,
        uint256 bidBond,
        uint64 commitDuration,
        uint64 revealDuration,
        uint64 deliveryDuration,
        uint64 reviewWindow,
        bool requireVerifiedVendors
    ) external returns (uint256 rfpId) {
        if (buyerOwner == address(0)) revert ZeroAddress();
        if (bytes(title).length == 0 || maxBudget == 0) revert InvalidParams();
        if (commitDuration == 0 || revealDuration == 0 || deliveryDuration == 0) revert InvalidParams();

        address agent = address(0);
        if (msg.sender != buyerOwner) {
            agent = msg.sender;
            ProcurementMandate storage m = mandates[buyerOwner][agent];
            _checkMandateForAmount(m, maxBudget);
            if (m.requireVerifiedVendors && !requireVerifiedVendors) {
                requireVerifiedVendors = true;
            }
        }

        uint64 commitDeadline = uint64(block.timestamp) + commitDuration;
        uint64 revealDeadline = commitDeadline + revealDuration;
        uint64 deliveryDeadline = revealDeadline + deliveryDuration;
        uint64 effectiveReview = reviewWindow == 0 ? DEFAULT_REVIEW_WINDOW : reviewWindow;

        rfpId = nextRfpId++;
        _rfps[rfpId] = RFP({
            id: rfpId,
            buyerOwner: buyerOwner,
            buyerAgent: agent,
            title: title,
            specHash: specHash,
            maxBudget: maxBudget,
            bidBond: bidBond,
            commitDeadline: commitDeadline,
            revealDeadline: revealDeadline,
            deliveryDeadline: deliveryDeadline,
            reviewWindow: effectiveReview,
            deliveredAt: 0,
            requireVerifiedVendors: requireVerifiedVendors,
            status: RFPStatus.Open,
            winningBid: 0,
            winningVendor: address(0),
            winningProposalHash: bytes32(0),
            deliveryHash: bytes32(0),
            commitCount: 0,
            revealCount: 0
        });

        emit RFPCreated(
            rfpId,
            buyerOwner,
            agent,
            title,
            specHash,
            maxBudget,
            bidBond,
            commitDeadline,
            revealDeadline,
            deliveryDeadline,
            requireVerifiedVendors
        );
    }

    // -------------------------------------------------------------------------
    // 3. Commit Phase (Private Sealed Bids)
    // -------------------------------------------------------------------------

    /// @notice Computes the canonical commitment hash off-chain or on-chain.
    function computeCommitHash(
        uint256 rfpId,
        address vendor,
        uint256 bidAmount,
        bytes32 proposalHash,
        bytes32 salt
    ) public pure returns (bytes32) {
        return keccak256(abi.encodePacked(rfpId, vendor, bidAmount, proposalHash, salt));
    }

    /// @notice Commits a sealed bid using standard ERC-20 transferFrom for the optional anti-griefing bond.
    function commitBid(uint256 rfpId, bytes32 commitHash) external nonReentrant {
        RFP storage rfp = _rfps[rfpId];
        _validateCommit(rfp, msg.sender, commitHash);

        if (rfp.bidBond > 0) {
            if (!token.transferFrom(msg.sender, address(this), rfp.bidBond)) {
                revert TokenTransferFailed();
            }
        }

        _recordCommit(rfp, msg.sender, commitHash);
    }

    /// @notice Commits a sealed bid gaslessly using EIP-3009 receiveWithAuthorization for the bid bond.
    function commitBidWithAuthorization(
        uint256 rfpId,
        address vendor,
        bytes32 commitHash,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external nonReentrant {
        RFP storage rfp = _rfps[rfpId];
        _validateCommit(rfp, vendor, commitHash);

        if (rfp.bidBond > 0) {
            token.receiveWithAuthorization(
                vendor,
                address(this),
                rfp.bidBond,
                validAfter,
                validBefore,
                nonce,
                v,
                r,
                s
            );
        }

        _recordCommit(rfp, vendor, commitHash);
    }

    function _validateCommit(RFP storage rfp, address vendor, bytes32 commitHash) internal view {
        if (rfp.id == 0 || rfp.status != RFPStatus.Open) revert InvalidPhase();
        if (block.timestamp >= rfp.commitDeadline) revert InvalidPhase();
        if (commitHash == bytes32(0)) revert InvalidParams();
        if (vendor == rfp.buyerOwner || vendor == rfp.buyerAgent) revert Unauthorized();
        if (rfp.requireVerifiedVendors && !registry.isVerifiedVendor(vendor)) {
            revert VendorNotVerified(vendor);
        }
        if (_bids[rfp.id][vendor].committedAt != 0) revert AlreadyCommitted();
    }

    function _recordCommit(RFP storage rfp, address vendor, bytes32 commitHash) internal {
        _bids[rfp.id][vendor] = Bid({
            commitHash: commitHash,
            revealedAmount: 0,
            proposalHash: bytes32(0),
            committedAt: uint64(block.timestamp),
            revealedAt: 0,
            revealed: false,
            rejectedOverBudget: false,
            bondSettled: false
        });
        _bidders[rfp.id].push(vendor);
        rfp.commitCount += 1;

        emit BidCommitted(rfp.id, vendor, commitHash, rfp.bidBond);
    }

    // -------------------------------------------------------------------------
    // 4. Reveal Phase (Deterministic On-Chain Winner Selection)
    // -------------------------------------------------------------------------

    /// @notice Reveals a previously committed sealed bid. Deterministic contract rules block over-budget bids.
    function revealBid(
        uint256 rfpId,
        uint256 bidAmount,
        bytes32 proposalHash,
        bytes32 salt
    ) external nonReentrant {
        RFP storage rfp = _rfps[rfpId];
        if (rfp.id == 0 || rfp.status != RFPStatus.Open) revert InvalidPhase();
        if (block.timestamp < rfp.commitDeadline || block.timestamp >= rfp.revealDeadline) {
            revert InvalidPhase();
        }
        if (bidAmount == 0) revert ZeroBidAmount();

        Bid storage b = _bids[rfpId][msg.sender];
        if (b.committedAt == 0) revert NotCommitted();
        if (b.revealed) revert AlreadyRevealed();

        bytes32 expected = computeCommitHash(rfpId, msg.sender, bidAmount, proposalHash, salt);
        if (expected != b.commitHash) revert CommitHashMismatch();

        b.revealed = true;
        b.revealedAmount = bidAmount;
        b.proposalHash = proposalHash;
        b.revealedAt = uint64(block.timestamp);
        rfp.revealCount += 1;

        // Deterministic anti-prompt-injection / anti-overbudget enforcement
        if (bidAmount > rfp.maxBudget) {
            b.rejectedOverBudget = true;
            // Refund honest reveal bond (or credit it), but permanently log the blocked attempt
            if (rfp.bidBond > 0) {
                b.bondSettled = true;
                claimableCredits[msg.sender] += rfp.bidBond;
            }
            emit BidRejectedOverBudget(rfpId, msg.sender, bidAmount, rfp.maxBudget);
            return;
        }

        emit BidRevealed(rfpId, msg.sender, bidAmount, proposalHash);

        // Track lowest valid bid deterministically (strictly < breaks ties in favor of earlier reveal)
        if (rfp.winningVendor == address(0) || bidAmount < rfp.winningBid) {
            rfp.winningBid = bidAmount;
            rfp.winningVendor = msg.sender;
            rfp.winningProposalHash = proposalHash;
        }
    }

    // -------------------------------------------------------------------------
    // 5. Award & Zero-Escrow Settlement (ERC-20 or Gasless EIP-3009)
    // -------------------------------------------------------------------------

    /// @notice Finalizes the auction after revealDeadline and pulls exact winningBid via ERC-20 transferFrom.
    function awardAndSettle(uint256 rfpId) external nonReentrant {
        RFP storage rfp = _rfps[rfpId];
        _validateAward(rfp);

        if (!token.transferFrom(rfp.buyerOwner, address(this), rfp.winningBid)) {
            revert TokenTransferFailed();
        }

        _finalizeAward(rfp, false);
    }

    /// @notice Finalizes the auction and pulls exact winningBid gaslessly via EIP-3009 receiveWithAuthorization.
    function awardAndSettleWithAuthorization(
        uint256 rfpId,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external nonReentrant {
        RFP storage rfp = _rfps[rfpId];
        _validateAward(rfp);

        token.receiveWithAuthorization(
            rfp.buyerOwner,
            address(this),
            rfp.winningBid,
            validAfter,
            validBefore,
            nonce,
            v,
            r,
            s
        );

        _finalizeAward(rfp, true);
    }

    function _validateAward(RFP storage rfp) internal view {
        if (rfp.id == 0 || rfp.status != RFPStatus.Open) revert InvalidPhase();
        if (block.timestamp < rfp.revealDeadline) revert InvalidPhase();
        if (rfp.winningVendor == address(0) || rfp.winningBid == 0) revert NoValidBids();
        if (msg.sender != rfp.buyerOwner && msg.sender != rfp.buyerAgent) revert Unauthorized();

        // Re-verify agent mandate at settlement time (blocks settlement if revoked or PQ-frozen)
        if (rfp.buyerAgent != address(0)) {
            ProcurementMandate storage m = mandates[rfp.buyerOwner][rfp.buyerAgent];
            _checkMandateForAmount(m, rfp.winningBid);
        }
    }

    function _finalizeAward(RFP storage rfp, bool gasless) internal {
        // Consume agent mandate spend caps on actual winningBid (not maxBudget)
        if (rfp.buyerAgent != address(0)) {
            ProcurementMandate storage m = mandates[rfp.buyerOwner][rfp.buyerAgent];
            if (block.timestamp >= m.dailyWindowStart + 1 days) {
                m.dailyWindowStart = uint64(block.timestamp);
                m.spentToday = 0;
            }
            m.spentToday += rfp.winningBid;
            m.spentTotal += rfp.winningBid;
        }

        rfp.status = RFPStatus.Awarded;

        // Settle losing & unrevealed bonds
        if (rfp.bidBond > 0) {
            address[] storage bidders = _bidders[rfp.id];
            uint256 len = bidders.length;
            for (uint256 i = 0; i < len; ++i) {
                address vendor = bidders[i];
                if (vendor == rfp.winningVendor) continue; // Winner's bond stays as SLA performance bond
                Bid storage b = _bids[rfp.id][vendor];
                if (b.bondSettled) continue;
                b.bondSettled = true;

                if (b.revealed) {
                    // Honest losing bidder gets 100% bond refunded
                    claimableCredits[vendor] += rfp.bidBond;
                } else {
                    // Griefing bidder who committed but never revealed gets bond slashed to buyer
                    claimableCredits[rfp.buyerOwner] += rfp.bidBond;
                    registry.recordSlash(vendor);
                    emit UnrevealedBondSlashed(rfp.id, vendor, rfp.bidBond);
                }
            }
        }

        emit RFPAwarded(
            rfp.id,
            rfp.winningVendor,
            rfp.winningBid,
            rfp.maxBudget - rfp.winningBid,
            gasless
        );
    }

    // -------------------------------------------------------------------------
    // 6. Delivery, Verification, Auto-Release & SLA Refund
    // -------------------------------------------------------------------------

    /// @notice Winning vendor anchors cryptographic proof of delivery before deliveryDeadline.
    function submitDelivery(uint256 rfpId, bytes32 deliveryHash) external {
        RFP storage rfp = _rfps[rfpId];
        if (rfp.status != RFPStatus.Awarded) revert InvalidPhase();
        if (msg.sender != rfp.winningVendor) revert Unauthorized();
        if (block.timestamp > rfp.deliveryDeadline) revert InvalidPhase();
        if (deliveryHash == bytes32(0)) revert InvalidParams();

        rfp.deliveryHash = deliveryHash;
        rfp.deliveredAt = uint64(block.timestamp);
        rfp.status = RFPStatus.Delivered;

        emit DeliverySubmitted(rfpId, msg.sender, deliveryHash);
    }

    /// @notice Buyer confirms delivery and releases escrowed tUSD8 (minus 0.5% protocol fee) + winner's bond.
    function confirmDelivery(uint256 rfpId) external nonReentrant {
        RFP storage rfp = _rfps[rfpId];
        if (rfp.status != RFPStatus.Delivered) revert InvalidPhase();
        if (msg.sender != rfp.buyerOwner && msg.sender != rfp.buyerAgent) revert Unauthorized();

        _completeAndPayout(rfp);
    }

    /// @notice Anti-griefing valve: if buyer stays silent past reviewWindow after delivery, vendor can claim payout.
    function autoReleaseAfterReview(uint256 rfpId) external nonReentrant {
        RFP storage rfp = _rfps[rfpId];
        if (rfp.status != RFPStatus.Delivered) revert InvalidPhase();
        if (block.timestamp < rfp.deliveredAt + rfp.reviewWindow) revert ReviewWindowNotElapsed();

        _completeAndPayout(rfp);
    }

    function _completeAndPayout(RFP storage rfp) internal {
        rfp.status = RFPStatus.Completed;

        uint256 fee = (rfp.winningBid * PROTOCOL_FEE_BPS) / BPS_DENOMINATOR;
        uint256 vendorPayout = rfp.winningBid - fee;

        if (fee > 0) {
            claimableCredits[feeRecipient] += fee;
        }

        // Return winner's performance bond
        Bid storage winBid = _bids[rfp.id][rfp.winningVendor];
        if (rfp.bidBond > 0 && !winBid.bondSettled) {
            winBid.bondSettled = true;
            claimableCredits[rfp.winningVendor] += rfp.bidBond;
        }

        address payoutTo = registry.getPayoutWallet(rfp.winningVendor);
        if (!token.transfer(payoutTo, vendorPayout)) revert TokenTransferFailed();

        registry.recordCompletion(rfp.winningVendor, vendorPayout);

        emit RFPCompleted(rfp.id, rfp.winningVendor, vendorPayout, fee);
    }

    /// @notice SLA protection: if winning vendor misses deliveryDeadline, buyer reclaims escrow + vendor bond.
    function reclaimOnMissedDelivery(uint256 rfpId) external nonReentrant {
        RFP storage rfp = _rfps[rfpId];
        if (rfp.status != RFPStatus.Awarded) revert InvalidPhase();
        if (block.timestamp <= rfp.deliveryDeadline) revert DeliveryDeadlineNotElapsed();
        if (msg.sender != rfp.buyerOwner && msg.sender != rfp.buyerAgent) revert Unauthorized();

        rfp.status = RFPStatus.Refunded;
        uint256 slashed = 0;

        Bid storage winBid = _bids[rfp.id][rfp.winningVendor];
        if (rfp.bidBond > 0 && !winBid.bondSettled) {
            winBid.bondSettled = true;
            slashed = rfp.bidBond;
            claimableCredits[rfp.buyerOwner] += slashed;
        }

        registry.recordSlash(rfp.winningVendor);
        if (!token.transfer(rfp.buyerOwner, rfp.winningBid)) revert TokenTransferFailed();

        emit RFPRefundedOnMissedDelivery(rfpId, rfp.buyerOwner, rfp.winningBid, slashed);
    }

    /// @notice Cancels an open RFP if no bids exist yet, or if revealDeadline passed with 0 valid bids.
    function cancelRFP(uint256 rfpId) external nonReentrant {
        RFP storage rfp = _rfps[rfpId];
        if (rfp.id == 0 || rfp.status != RFPStatus.Open) revert CannotCancel();
        if (msg.sender != rfp.buyerOwner && msg.sender != rfp.buyerAgent) revert Unauthorized();

        bool beforeAnyBid = (rfp.commitCount == 0);
        bool afterRevealWithNoWinner = (block.timestamp >= rfp.revealDeadline && rfp.winningVendor == address(0));
        if (!beforeAnyBid && !afterRevealWithNoWinner) revert CannotCancel();

        rfp.status = RFPStatus.Cancelled;

        // If any unrevealed bonds existed when revealDeadline ended with 0 valid bids, slash unrevealed bonds
        if (afterRevealWithNoWinner && rfp.bidBond > 0) {
            address[] storage bidders = _bidders[rfpId];
            for (uint256 i = 0; i < bidders.length; ++i) {
                address vendor = bidders[i];
                Bid storage b = _bids[rfpId][vendor];
                if (!b.bondSettled) {
                    b.bondSettled = true;
                    if (b.revealed) {
                        claimableCredits[vendor] += rfp.bidBond;
                    } else {
                        claimableCredits[rfp.buyerOwner] += rfp.bidBond;
                        registry.recordSlash(vendor);
                        emit UnrevealedBondSlashed(rfpId, vendor, rfp.bidBond);
                    }
                }
            }
        }

        emit RFPCancelled(rfpId, msg.sender);
    }

    /// @notice Pull-payment withdrawal for refunded bonds, slashed bonds, and protocol fees.
    function withdrawCredits() external nonReentrant {
        uint256 amount = claimableCredits[msg.sender];
        if (amount == 0) revert NothingToClaim();

        claimableCredits[msg.sender] = 0;
        if (!token.transfer(msg.sender, amount)) revert TokenTransferFailed();

        emit CreditsWithdrawn(msg.sender, amount);
    }

    // -------------------------------------------------------------------------
    // Internal Mandate Validation
    // -------------------------------------------------------------------------

    function _checkMandateForAmount(ProcurementMandate storage m, uint256 amount) internal view {
        if (m.pqFrozen) revert MandateFrozen();
        if (!m.active) revert MandateInactive();
        if (block.timestamp > m.expiresAt) revert MandateExpired();
        if (amount > m.maxPerRfp) revert MandateCapExceeded(amount, m.maxPerRfp);

        uint256 currentDaySpent = (block.timestamp >= m.dailyWindowStart + 1 days) ? 0 : m.spentToday;
        if (currentDaySpent + amount > m.dailyCap) {
            revert MandateCapExceeded(currentDaySpent + amount, m.dailyCap);
        }
        if (m.spentTotal + amount > m.totalCap) {
            revert MandateCapExceeded(m.spentTotal + amount, m.totalCap);
        }
    }

    // -------------------------------------------------------------------------
    // View Helpers
    // -------------------------------------------------------------------------

    function getRFP(uint256 rfpId) external view returns (RFP memory) {
        return _rfps[rfpId];
    }

    function getBid(uint256 rfpId, address vendor) external view returns (Bid memory) {
        return _bids[rfpId][vendor];
    }

    function getBidders(uint256 rfpId) external view returns (address[] memory) {
        return _bidders[rfpId];
    }
}
