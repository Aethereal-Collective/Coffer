// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title VendorRegistry
/// @notice On-chain Confirmation of Payee (CoP), anti-lookalike handle registry, payout-change cooldown,
///         and verifiable job/slash reputation for SilentTender vendors and AI service agents.
contract VendorRegistry {
    struct VendorProfile {
        address wallet;
        address payoutWallet;
        address pendingPayoutWallet;
        uint64 payoutChangeReadyAt;
        uint64 registeredAt;
        uint32 completedJobs;
        uint32 slashedCount;
        uint256 totalEarned;
        bool verified;
        bool active;
        string handle;
        string agentCardURI;
    }

    uint64 public constant PAYOUT_CHANGE_COOLDOWN = 24 hours;

    address public owner;
    address public settlementContract;

    mapping(address => VendorProfile) private _vendors;
    mapping(bytes32 => address) private _handleOwner;
    address[] private _vendorList;

    event VendorRegistered(address indexed vendor, string handle, string agentCardURI);
    event VendorVerified(address indexed vendor, bool verified);
    event VendorStatusUpdated(address indexed vendor, bool active);
    event PayoutChangeProposed(address indexed vendor, address indexed pendingPayout, uint64 readyAt);
    event PayoutChangeExecuted(address indexed vendor, address indexed newPayout);
    event SettlementContractUpdated(address indexed settlementContract);
    event JobCompletionRecorded(address indexed vendor, uint256 amount, uint32 completedJobs);
    event VendorSlashRecorded(address indexed vendor, uint32 slashedCount);

    error OnlyOwner();
    error OnlySettlement();
    error ZeroAddress();
    error InvalidHandle();
    error HandleTaken();
    error AlreadyRegistered();
    error NotRegistered();
    error NoPendingPayoutChange();
    error CooldownNotElapsed(uint64 readyAt, uint256 currentTime);

    modifier onlyOwner() {
        if (msg.sender != owner) revert OnlyOwner();
        _;
    }

    modifier onlySettlement() {
        if (msg.sender != settlementContract) revert OnlySettlement();
        _;
    }

    constructor(address initialOwner) {
        if (initialOwner == address(0)) revert ZeroAddress();
        owner = initialOwner;
    }

    /// @notice Links the SilentTender settlement contract so it can record job completions and slashes.
    function setSettlementContract(address _settlement) external onlyOwner {
        if (_settlement == address(0)) revert ZeroAddress();
        settlementContract = _settlement;
        emit SettlementContractUpdated(_settlement);
    }

    /// @notice Registers a vendor/agent with an ASCII lowercase handle (anti-lookalike / anti-homoglyph).
    /// @dev Allowed characters: a-z, 0-9, and hyphen ('-'), length 3..32, cannot start or end with '-'.
    function registerVendor(string calldata handle, string calldata agentCardURI) external {
        if (_vendors[msg.sender].registeredAt != 0) revert AlreadyRegistered();

        bytes32 handleKey = _validateAndHashHandle(handle);
        if (_handleOwner[handleKey] != address(0)) revert HandleTaken();

        _handleOwner[handleKey] = msg.sender;
        _vendors[msg.sender] = VendorProfile({
            wallet: msg.sender,
            payoutWallet: msg.sender,
            pendingPayoutWallet: address(0),
            payoutChangeReadyAt: 0,
            registeredAt: uint64(block.timestamp),
            completedJobs: 0,
            slashedCount: 0,
            totalEarned: 0,
            verified: false,
            active: true,
            handle: handle,
            agentCardURI: agentCardURI
        });
        _vendorList.push(msg.sender);

        emit VendorRegistered(msg.sender, handle, agentCardURI);
    }

    /// @notice Verifies or revokes verification for a registered vendor (Confirmation of Payee).
    function setVendorVerified(address vendor, bool verified) external onlyOwner {
        if (_vendors[vendor].registeredAt == 0) revert NotRegistered();
        _vendors[vendor].verified = verified;
        emit VendorVerified(vendor, verified);
    }

    /// @notice Activates or deactivates a vendor profile.
    function setVendorActive(bool active) external {
        if (_vendors[msg.sender].registeredAt == 0) revert NotRegistered();
        _vendors[msg.sender].active = active;
        emit VendorStatusUpdated(msg.sender, active);
    }

    /// @notice Proposes a payout wallet change subject to a 24-hour anti-BEC cooldown.
    function proposePayoutWalletChange(address newPayout) external {
        if (_vendors[msg.sender].registeredAt == 0) revert NotRegistered();
        if (newPayout == address(0)) revert ZeroAddress();

        uint64 readyAt = uint64(block.timestamp) + PAYOUT_CHANGE_COOLDOWN;
        _vendors[msg.sender].pendingPayoutWallet = newPayout;
        _vendors[msg.sender].payoutChangeReadyAt = readyAt;

        emit PayoutChangeProposed(msg.sender, newPayout, readyAt);
    }

    /// @notice Executes a pending payout wallet change once the 24-hour cooldown elapses.
    function executePayoutWalletChange() external {
        VendorProfile storage p = _vendors[msg.sender];
        if (p.registeredAt == 0) revert NotRegistered();
        if (p.pendingPayoutWallet == address(0)) revert NoPendingPayoutChange();
        if (block.timestamp < p.payoutChangeReadyAt) {
            revert CooldownNotElapsed(p.payoutChangeReadyAt, block.timestamp);
        }

        address newPayout = p.pendingPayoutWallet;
        p.payoutWallet = newPayout;
        p.pendingPayoutWallet = address(0);
        p.payoutChangeReadyAt = 0;

        emit PayoutChangeExecuted(msg.sender, newPayout);
    }

    /// @notice Records a successfully delivered and settled RFP for vendor reputation.
    function recordCompletion(address vendor, uint256 earnedAmount) external onlySettlement {
        if (_vendors[vendor].registeredAt == 0) return;
        _vendors[vendor].completedJobs += 1;
        _vendors[vendor].totalEarned += earnedAmount;
        emit JobCompletionRecorded(vendor, earnedAmount, _vendors[vendor].completedJobs);
    }

    /// @notice Records a griefing or missed-delivery slash against a vendor.
    function recordSlash(address vendor) external onlySettlement {
        if (_vendors[vendor].registeredAt == 0) return;
        _vendors[vendor].slashedCount += 1;
        emit VendorSlashRecorded(vendor, _vendors[vendor].slashedCount);
    }

    // -------------------------------------------------------------------------
    // View helpers
    // -------------------------------------------------------------------------

    function isVerifiedVendor(address vendor) external view returns (bool) {
        VendorProfile storage p = _vendors[vendor];
        return p.registeredAt != 0 && p.active && p.verified;
    }

    function getPayoutWallet(address vendor) external view returns (address) {
        VendorProfile storage p = _vendors[vendor];
        return p.payoutWallet != address(0) ? p.payoutWallet : vendor;
    }

    function getVendor(address vendor) external view returns (VendorProfile memory) {
        return _vendors[vendor];
    }

    function resolveHandle(string calldata handle) external view returns (address) {
        bytes32 key = _validateAndHashHandle(handle);
        return _handleOwner[key];
    }

    function vendorCount() external view returns (uint256) {
        return _vendorList.length;
    }

    function vendorAt(uint256 index) external view returns (address) {
        return _vendorList[index];
    }

    /// @dev Enforces strict ASCII lowercase [a-z0-9-], length 3..32, no leading/trailing/double hyphens.
    function _validateAndHashHandle(string calldata handle) internal pure returns (bytes32) {
        bytes memory b = bytes(handle);
        uint256 len = b.length;
        if (len < 3 || len > 32) revert InvalidHandle();
        if (b[0] == 0x2d || b[len - 1] == 0x2d) revert InvalidHandle();

        bytes1 prev = 0x00;
        for (uint256 i = 0; i < len; ++i) {
            bytes1 c = b[i];
            bool isLower = (c >= 0x61 && c <= 0x7a); // a-z
            bool isDigit = (c >= 0x30 && c <= 0x39); // 0-9
            bool isHyphen = (c == 0x2d); // -
            if (!isLower && !isDigit && !isHyphen) revert InvalidHandle();
            if (isHyphen && prev == 0x2d) revert InvalidHandle();
            prev = c;
        }
        return keccak256(b);
    }
}
