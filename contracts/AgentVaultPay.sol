// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, ebool, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title AgentVaultPay
/// @notice Confidential AI-agent spending vault and payment router powered by Zama FHEVM.
/// @dev Vault balances, per-agent budget caps, per-transaction limits, daily limits, cumulative spend,
///      merchant receivable balances, and payment amounts/outcomes remain encrypted on-chain.
///      Policy checks execute homomorphically using FHE.select (constant control flow, zero revert-oracle leakage).
contract AgentVaultPay is ZamaMultiChainConfig {
    // -------------------------------------------------------------------------
    // Errors (non-sensitive structural / authorization checks only)
    // -------------------------------------------------------------------------
    error OnlyOwner();
    error ZeroAddress();
    error VaultPaused();
    error AgentNotActive();
    error AgentExpired();
    error MerchantNotAllowed();
    error InvalidExpiry();
    error AuditorNotSet();
    error ReceiptNotFound();

    // -------------------------------------------------------------------------
    // Events (no plaintext amounts, budgets, or success booleans leaked)
    // -------------------------------------------------------------------------
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event AuditorUpdated(address indexed previousAuditor, address indexed newAuditor);
    event VaultPausedChanged(bool paused);
    event VaultDeposited(address indexed owner, uint256 timestamp);
    event VaultWithdrawn(address indexed owner, uint256 timestamp);
    event MerchantAllowlistUpdated(address indexed merchant, bool allowed);
    event AgentConfigured(address indexed agent, uint64 expiry, bool active);
    event AgentRevoked(address indexed agent);
    event AgentReactivated(address indexed agent, uint64 expiry);
    event AgentSpentReset(address indexed agent);
    event ConfidentialPaymentSubmitted(
        uint256 indexed receiptId,
        address indexed agent,
        address indexed merchant,
        bytes32 memoHash,
        uint64 timestamp
    );
    event MerchantWithdrawn(address indexed merchant, uint256 timestamp);
    event AuditorAccessGranted(address indexed auditor, bytes32 indexed scope, address indexed subject);

    // -------------------------------------------------------------------------
    // Structs
    // -------------------------------------------------------------------------
    struct AgentPolicy {
        euint64 budgetCap;
        euint64 perTxLimit;
        euint64 dailyLimit;
        euint64 totalSpent;
        euint64 dailySpent;
        uint64 expiry;
        uint64 lastSpendDay;
        bool active;
        bool configured;
    }

    struct PaymentReceipt {
        address agent;
        address merchant;
        uint64 timestamp;
        bytes32 memoHash;
        euint64 encryptedAmount;
        ebool executed;
    }

    // -------------------------------------------------------------------------
    // State
    // -------------------------------------------------------------------------
    address public owner;
    address public auditor;
    bool public paused;

    euint64 private _vaultBalance;
    mapping(address => bool) public allowedMerchants;
    mapping(address => AgentPolicy) private _agents;
    mapping(address => euint64) private _merchantBalances;
    PaymentReceipt[] private _receipts;

    // -------------------------------------------------------------------------
    // Modifiers
    // -------------------------------------------------------------------------
    modifier onlyOwner() {
        if (msg.sender != owner) revert OnlyOwner();
        _;
    }

    // -------------------------------------------------------------------------
    // Constructor
    // -------------------------------------------------------------------------
    constructor(address initialOwner, address initialAuditor) {
        if (initialOwner == address(0)) revert ZeroAddress();
        owner = initialOwner;
        auditor = initialAuditor;

        _vaultBalance = FHE.asEuint64(0);
        _allowVaultBalance();

        emit OwnershipTransferred(address(0), initialOwner);
        if (initialAuditor != address(0)) {
            emit AuditorUpdated(address(0), initialAuditor);
        }
    }

    // -------------------------------------------------------------------------
    // Owner & Compliance Governance
    // -------------------------------------------------------------------------

    /// @notice Transfer vault ownership to a new address.
    function transferOwnership(address newOwner) external onlyOwner {
        if (newOwner == address(0)) revert ZeroAddress();
        address prev = owner;
        owner = newOwner;
        _allowVaultBalance();
        emit OwnershipTransferred(prev, newOwner);
    }

    /// @notice Set or clear the compliance auditor address.
    /// @dev Automatically grants the new auditor decryption ACL on the current vault balance.
    ///      Use grantAuditorAgentAccess / grantAuditorReceiptAccess / grantAuditorMerchantAccess
    ///      for selective retroactive disclosure of existing agent policies, receipts, or merchant balances.
    function setAuditor(address newAuditor) external onlyOwner {
        address prev = auditor;
        auditor = newAuditor;
        _allowVaultBalance();
        emit AuditorUpdated(prev, newAuditor);
    }

    /// @notice Emergency pause/unpause all agent payments.
    function setPaused(bool _paused) external onlyOwner {
        paused = _paused;
        emit VaultPausedChanged(_paused);
    }

    /// @notice Add or remove a merchant from the allowed payment recipient list.
    function setMerchantAllowed(address merchant, bool allowed) external onlyOwner {
        if (merchant == address(0)) revert ZeroAddress();
        allowedMerchants[merchant] = allowed;
        emit MerchantAllowlistUpdated(merchant, allowed);
    }

    // -------------------------------------------------------------------------
    // Confidential Vault Funding
    // -------------------------------------------------------------------------

    /// @notice Deposit an encrypted amount into the confidential vault balance.
    /// @dev Protected against uint64 overflow using FHE.select (silently no-ops on overflow).
    function depositConfidential(externalEuint64 encAmount, bytes calldata inputProof) external onlyOwner {
        euint64 amount = FHE.fromExternal(encAmount, inputProof);
        euint64 candidate = FHE.add(_vaultBalance, amount);
        ebool noOverflow = FHE.ge(candidate, _vaultBalance);

        _vaultBalance = FHE.select(noOverflow, candidate, _vaultBalance);
        _allowVaultBalance();

        emit VaultDeposited(msg.sender, block.timestamp);
    }

    /// @notice Withdraw an encrypted amount from the confidential vault balance.
    /// @dev Protected against underflow using FHE.select (silently withdraws 0 if amount > balance).
    function withdrawVaultConfidential(externalEuint64 encAmount, bytes calldata inputProof) external onlyOwner {
        euint64 amount = FHE.fromExternal(encAmount, inputProof);
        ebool canWithdraw = FHE.le(amount, _vaultBalance);
        euint64 actual = FHE.select(canWithdraw, amount, FHE.asEuint64(0));

        _vaultBalance = FHE.sub(_vaultBalance, actual);
        _allowVaultBalance();

        emit VaultWithdrawn(msg.sender, block.timestamp);
    }

    // -------------------------------------------------------------------------
    // Confidential Agent Policy Management
    // -------------------------------------------------------------------------

    /// @notice Configure or update an AI agent's encrypted spending limits and expiry.
    /// @param agent The agent wallet address.
    /// @param encBudgetCap Encrypted lifetime budget cap (euint64).
    /// @param encPerTxLimit Encrypted maximum amount per transaction (euint64).
    /// @param encDailyLimit Encrypted maximum spend per UTC day (euint64).
    /// @param expiry Unix timestamp after which the agent can no longer initiate payments.
    /// @param inputProof Proof covering all three encrypted inputs.
    function configureAgent(
        address agent,
        externalEuint64 encBudgetCap,
        externalEuint64 encPerTxLimit,
        externalEuint64 encDailyLimit,
        uint64 expiry,
        bytes calldata inputProof
    ) external onlyOwner {
        if (agent == address(0)) revert ZeroAddress();
        if (expiry <= block.timestamp) revert InvalidExpiry();

        euint64 budgetCap = FHE.fromExternal(encBudgetCap, inputProof);
        euint64 perTxLimit = FHE.fromExternal(encPerTxLimit, inputProof);
        euint64 dailyLimit = FHE.fromExternal(encDailyLimit, inputProof);

        AgentPolicy storage policy = _agents[agent];
        policy.budgetCap = budgetCap;
        policy.perTxLimit = perTxLimit;
        policy.dailyLimit = dailyLimit;
        policy.expiry = expiry;
        policy.active = true;

        if (!policy.configured) {
            policy.totalSpent = FHE.asEuint64(0);
            policy.dailySpent = FHE.asEuint64(0);
            policy.lastSpendDay = uint64(block.timestamp / 1 days);
            policy.configured = true;
        }

        _allowAgentPolicy(agent, policy);
        emit AgentConfigured(agent, expiry, true);
    }

    /// @notice Immediately revoke an agent's spending authorization.
    function revokeAgent(address agent) external onlyOwner {
        if (agent == address(0)) revert ZeroAddress();
        _agents[agent].active = false;
        emit AgentRevoked(agent);
    }

    /// @notice Reactivate a previously configured agent with a new expiry timestamp.
    function reactivateAgent(address agent, uint64 newExpiry) external onlyOwner {
        if (agent == address(0)) revert ZeroAddress();
        if (!_agents[agent].configured) revert AgentNotActive();
        if (newExpiry <= block.timestamp) revert InvalidExpiry();
        _agents[agent].expiry = newExpiry;
        _agents[agent].active = true;
        emit AgentReactivated(agent, newExpiry);
    }

    /// @notice Reset an agent's encrypted cumulative and daily spent counters to zero.
    function resetAgentSpent(address agent) external onlyOwner {
        if (agent == address(0)) revert ZeroAddress();
        AgentPolicy storage policy = _agents[agent];
        if (!policy.configured) revert AgentNotActive();

        policy.totalSpent = FHE.asEuint64(0);
        policy.dailySpent = FHE.asEuint64(0);
        policy.lastSpendDay = uint64(block.timestamp / 1 days);

        _allowAgentPolicy(agent, policy);
        emit AgentSpentReset(agent);
    }

    // -------------------------------------------------------------------------
    // Confidential Agent Payment Execution (Zero Revert-Oracle)
    // -------------------------------------------------------------------------

    /// @notice Execute a confidential payment from the vault to an allowlisted merchant.
    /// @dev Enforces encrypted per-tx limit, lifetime budget cap, daily limit, and vault solvency
    ///      homomorphically via FHE.select. If any encrypted check fails, the transferred amount
    ///      silently evaluates to encrypted 0 and receipt.executed evaluates to encrypted false,
    ///      preventing any observer from probing remaining budgets or limits via revert behavior.
    /// @param merchant Allowlisted merchant address.
    /// @param encAmount Encrypted payment amount (euint64).
    /// @param inputProof Proof for encAmount bound to msg.sender.
    /// @param memoHash Optional opaque invoice/reference hash (e.g. keccak256 of invoice ID).
    /// @return receiptId The sequential receipt ID for audit and selective disclosure.
    function payMerchant(
        address merchant,
        externalEuint64 encAmount,
        bytes calldata inputProof,
        bytes32 memoHash
    ) external returns (uint256 receiptId) {
        if (paused) revert VaultPaused();
        if (merchant == address(0)) revert ZeroAddress();
        if (!allowedMerchants[merchant]) revert MerchantNotAllowed();

        AgentPolicy storage policy = _agents[msg.sender];
        if (!policy.active) revert AgentNotActive();
        if (block.timestamp > policy.expiry) revert AgentExpired();

        // Roll over daily spend window when a new UTC day begins
        uint64 today = uint64(block.timestamp / 1 days);
        if (today > policy.lastSpendDay) {
            policy.dailySpent = FHE.asEuint64(0);
            policy.lastSpendDay = today;
        }

        euint64 amount = FHE.fromExternal(encAmount, inputProof);

        // 1. Per-tx limit check: amount <= perTxLimit
        ebool withinPerTx = FHE.le(amount, policy.perTxLimit);

        // 2. Lifetime budget check (overflow-safe): totalSpent + amount <= budgetCap
        euint64 nextTotal = FHE.add(policy.totalSpent, amount);
        ebool noTotalOverflow = FHE.ge(nextTotal, policy.totalSpent);
        ebool withinBudget = FHE.and(noTotalOverflow, FHE.le(nextTotal, policy.budgetCap));

        // 3. Daily spending limit check (overflow-safe): dailySpent + amount <= dailyLimit
        euint64 nextDaily = FHE.add(policy.dailySpent, amount);
        ebool noDailyOverflow = FHE.ge(nextDaily, policy.dailySpent);
        ebool withinDaily = FHE.and(noDailyOverflow, FHE.le(nextDaily, policy.dailyLimit));

        // 4. Vault solvency check: amount <= _vaultBalance
        ebool hasVaultFunds = FHE.le(amount, _vaultBalance);

        // Combine all four encrypted conditions
        ebool canPay = FHE.and(FHE.and(withinPerTx, withinBudget), FHE.and(withinDaily, hasVaultFunds));

        // Branchless constant-flow settlement
        euint64 zero = FHE.asEuint64(0);
        euint64 actualAmount = FHE.select(canPay, amount, zero);

        _vaultBalance = FHE.sub(_vaultBalance, actualAmount);
        policy.totalSpent = FHE.add(policy.totalSpent, actualAmount);
        policy.dailySpent = FHE.add(policy.dailySpent, actualAmount);

        euint64 prevMerchantBal = _merchantBalances[merchant];
        if (FHE.isInitialized(prevMerchantBal)) {
            _merchantBalances[merchant] = FHE.add(prevMerchantBal, actualAmount);
        } else {
            _merchantBalances[merchant] = actualAmount;
        }

        receiptId = _receipts.length;
        _receipts.push(
            PaymentReceipt({
                agent: msg.sender,
                merchant: merchant,
                timestamp: uint64(block.timestamp),
                memoHash: memoHash,
                encryptedAmount: actualAmount,
                executed: canPay
            })
        );

        // Update ACL permissions on all newly produced ciphertext handles
        _allowVaultBalance();
        _allowAgentPolicy(msg.sender, policy);
        _allowMerchantBalance(merchant);
        _allowReceipt(_receipts[receiptId]);

        emit ConfidentialPaymentSubmitted(receiptId, msg.sender, merchant, memoHash, uint64(block.timestamp));
    }

    // -------------------------------------------------------------------------
    // Merchant Confidential Settlement
    // -------------------------------------------------------------------------

    /// @notice Allow a merchant to withdraw up to their confidential receivable balance.
    /// @dev Underflow-safe via FHE.select; silently withdraws 0 if amount > balance.
    function merchantWithdrawConfidential(externalEuint64 encAmount, bytes calldata inputProof) external {
        euint64 bal = _merchantBalances[msg.sender];
        if (!FHE.isInitialized(bal)) {
            bal = FHE.asEuint64(0);
        }

        euint64 amount = FHE.fromExternal(encAmount, inputProof);
        ebool canWithdraw = FHE.le(amount, bal);
        euint64 actual = FHE.select(canWithdraw, amount, FHE.asEuint64(0));

        _merchantBalances[msg.sender] = FHE.sub(bal, actual);
        _allowMerchantBalance(msg.sender);

        emit MerchantWithdrawn(msg.sender, block.timestamp);
    }

    // -------------------------------------------------------------------------
    // Selective Compliance / Auditor Disclosure (ACL)
    // -------------------------------------------------------------------------

    /// @notice Grant the current auditor decryption ACL on an agent's policy & spend handles.
    function grantAuditorAgentAccess(address agent) external onlyOwner {
        if (auditor == address(0)) revert AuditorNotSet();
        AgentPolicy storage policy = _agents[agent];
        if (!policy.configured) revert AgentNotActive();

        FHE.allow(policy.budgetCap, auditor);
        FHE.allow(policy.perTxLimit, auditor);
        FHE.allow(policy.dailyLimit, auditor);
        FHE.allow(policy.totalSpent, auditor);
        FHE.allow(policy.dailySpent, auditor);

        emit AuditorAccessGranted(auditor, keccak256("AGENT_POLICY"), agent);
    }

    /// @notice Grant the current auditor decryption ACL on a specific payment receipt.
    function grantAuditorReceiptAccess(uint256 receiptId) external onlyOwner {
        if (auditor == address(0)) revert AuditorNotSet();
        if (receiptId >= _receipts.length) revert ReceiptNotFound();

        PaymentReceipt storage receipt = _receipts[receiptId];
        FHE.allow(receipt.encryptedAmount, auditor);
        FHE.allow(receipt.executed, auditor);

        emit AuditorAccessGranted(auditor, keccak256("PAYMENT_RECEIPT"), receipt.agent);
    }

    /// @notice Grant the current auditor decryption ACL on a merchant's confidential balance.
    function grantAuditorMerchantAccess(address merchant) external onlyOwner {
        if (auditor == address(0)) revert AuditorNotSet();
        euint64 bal = _merchantBalances[merchant];
        if (FHE.isInitialized(bal)) {
            FHE.allow(bal, auditor);
        }
        emit AuditorAccessGranted(auditor, keccak256("MERCHANT_BALANCE"), merchant);
    }

    // -------------------------------------------------------------------------
    // View Functions (return encrypted handles; callers need ACL to decrypt)
    // -------------------------------------------------------------------------

    function getVaultBalance() external view returns (euint64) {
        return _vaultBalance;
    }

    function getMerchantBalance(address merchant) external view returns (euint64) {
        return _merchantBalances[merchant];
    }

    function getAgentPolicy(
        address agent
    )
        external
        view
        returns (
            euint64 budgetCap,
            euint64 perTxLimit,
            euint64 dailyLimit,
            euint64 totalSpent,
            euint64 dailySpent,
            uint64 expiry,
            uint64 lastSpendDay,
            bool active,
            bool configured
        )
    {
        AgentPolicy storage p = _agents[agent];
        return (
            p.budgetCap,
            p.perTxLimit,
            p.dailyLimit,
            p.totalSpent,
            p.dailySpent,
            p.expiry,
            p.lastSpendDay,
            p.active,
            p.configured
        );
    }

    function getReceipt(
        uint256 receiptId
    )
        external
        view
        returns (
            address agent,
            address merchant,
            uint64 timestamp,
            bytes32 memoHash,
            euint64 encryptedAmount,
            ebool executed
        )
    {
        if (receiptId >= _receipts.length) revert ReceiptNotFound();
        PaymentReceipt storage r = _receipts[receiptId];
        return (r.agent, r.merchant, r.timestamp, r.memoHash, r.encryptedAmount, r.executed);
    }

    function receiptCount() external view returns (uint256) {
        return _receipts.length;
    }

    // -------------------------------------------------------------------------
    // Internal ACL Helpers
    // -------------------------------------------------------------------------

    function _allowVaultBalance() internal {
        if (!FHE.isInitialized(_vaultBalance)) return;
        FHE.allowThis(_vaultBalance);
        FHE.allow(_vaultBalance, owner);
        if (auditor != address(0)) {
            FHE.allow(_vaultBalance, auditor);
        }
    }

    function _allowAgentPolicy(address agent, AgentPolicy storage policy) internal {
        _allowHandleForAgent(policy.budgetCap, agent);
        _allowHandleForAgent(policy.perTxLimit, agent);
        _allowHandleForAgent(policy.dailyLimit, agent);
        _allowHandleForAgent(policy.totalSpent, agent);
        _allowHandleForAgent(policy.dailySpent, agent);
    }

    function _allowHandleForAgent(euint64 handle, address agent) internal {
        if (!FHE.isInitialized(handle)) return;
        FHE.allowThis(handle);
        FHE.allow(handle, owner);
        FHE.allow(handle, agent);
        if (auditor != address(0)) {
            FHE.allow(handle, auditor);
        }
    }

    function _allowMerchantBalance(address merchant) internal {
        euint64 bal = _merchantBalances[merchant];
        if (!FHE.isInitialized(bal)) return;
        FHE.allowThis(bal);
        FHE.allow(bal, merchant);
        FHE.allow(bal, owner);
        if (auditor != address(0)) {
            FHE.allow(bal, auditor);
        }
    }

    function _allowReceipt(PaymentReceipt storage receipt) internal {
        if (FHE.isInitialized(receipt.encryptedAmount)) {
            FHE.allowThis(receipt.encryptedAmount);
            FHE.allow(receipt.encryptedAmount, owner);
            FHE.allow(receipt.encryptedAmount, receipt.agent);
            FHE.allow(receipt.encryptedAmount, receipt.merchant);
            if (auditor != address(0)) {
                FHE.allow(receipt.encryptedAmount, auditor);
            }
        }
        if (FHE.isInitialized(receipt.executed)) {
            FHE.allowThis(receipt.executed);
            FHE.allow(receipt.executed, owner);
            FHE.allow(receipt.executed, receipt.agent);
            FHE.allow(receipt.executed, receipt.merchant);
            if (auditor != address(0)) {
                FHE.allow(receipt.executed, auditor);
            }
        }
    }
}
