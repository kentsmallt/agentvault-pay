# AgentVault Pay — Confidential AI-Agent Spending Vault on BNB Chain

> **BNB Chain Privacy Hackathon — Zama FHE Track (Season 6)**
> Confidential budgets, encrypted per-tx & daily limits, branchless zero-revert-oracle payments, and selective compliance auditing for autonomous AI agents — powered by **Zama FHEVM** on BNB Smart Chain.

---

## Why Confidentiality Is Essential

When an organization or user delegates on-chain funds to an autonomous AI agent (to purchase API credits, data feeds, compute, or DeFi services), **public balances and public spending limits break the use case**:
- **Vendor price discrimination**: Suppliers can read an agent's remaining budget on-chain and price-gouge up to its exact cap.
- **Strategy & burn-rate leakage**: Competitors can infer an AI agent's operating budget, daily cadence, and commercial relationships from public spend history.
- **Revert-oracle probing**: Even if balances are hidden, reverting when `amount > limit` lets an attacker binary-search an agent's exact remaining budget.

**AgentVault Pay** solves all three using **Zama FHEVM** (`@fhevm/solidity ^0.14.9`):
1. Vault balance, per-agent lifetime budget cap, per-transaction limit, daily spending limit, cumulative spend, merchant receivable balances, and payment amounts/outcomes are stored and computed as **encrypted `euint64` / `ebool` ciphertexts**.
2. Policy enforcement executes **homomorphically and branchlessly** via `FHE.select`. Over-budget, over-per-tx, over-daily, or underfunded attempts silently settle as encrypted `0` with `receipt.executed = encrypted false` — **eliminating revert-oracle leakage**.
3. **Granular ACL & Selective Compliance Disclosure**: Only explicitly authorized addresses can decrypt each handle. Vault owners can appoint a compliance auditor and selectively disclose specific agents, receipts, or merchant balances retroactively.

---

## Confidentiality & ACL Design Matrix

| State / Artifact | Type | Visibility | Authorized Decryptors (ACL) | Blocked Observers |
| --- | --- | --- | --- | --- |
| `_vaultBalance` | `euint64` | Encrypted | Contract, Owner, Auditor (if set) | Agents, Merchants, Public |
| `budgetCap`, `perTxLimit`, `dailyLimit` | `euint64` | Encrypted | Contract, Owner, Agent, Auditor (if set) | Merchants, Other Agents, Public |
| `totalSpent`, `dailySpent` | `euint64` | Encrypted | Contract, Owner, Agent, Auditor (if set) | Merchants, Other Agents, Public |
| `_merchantBalances[m]` | `euint64` | Encrypted | Contract, Merchant `m`, Owner, Auditor (if set) | Agents, Other Merchants, Public |
| `receipt.encryptedAmount` | `euint64` | Encrypted | Contract, Owner, Agent, Merchant, Auditor (if set) | Unrelated Parties, Public |
| `receipt.executed` | `ebool` | Encrypted | Contract, Owner, Agent, Merchant, Auditor (if set) | Unrelated Parties, Public |
| `allowedMerchants`, `expiry`, `paused`, `active` | `bool` / `uint64` | Public | Everyone (structural safety guards) | — |

---

## Architecture

```
Owner                          AI Agent                         Merchant                     Auditor
  │                               │                                │                            │
  ├─ depositConfidential(enc) ───►│                                │                            │
  ├─ setMerchantAllowed(m, true)  │                                │                            │
  ├─ configureAgent(3x euint64) ─►│                                │                            │
  │                               ├─ payMerchant(m, encAmt) ──────►│ (encrypted credit)         │
  │                               │   • withinPerTx  (FHE.le)      │                            │
  │                               │   • withinBudget (FHE.le)      │                            │
  │                               │   • withinDaily  (FHE.le)      │                            │
  │                               │   • hasVaultFunds(FHE.le)      │                            │
  │                               │   • actual = FHE.select(       │                            │
  │                               │       canPay, amount, 0)       │                            │
  │                               │                                ├─ merchantWithdraw(enc)     │
  ├─ setAuditor / grantAuditor*Access ─────────────────────────────────────────────────────────►│ (ACL decrypt)
```

### FHE Performance (Measured via `fhevm.computeTransactionHCU`)
- `payMerchant` Homomorphic Complexity Units: **1,890,032 global HCU**, **606,000 max HCU depth** (well under Zama FHEVM per-transaction limits).

---

## Network & Zama Coprocessor Configuration

`AgentVaultPay` inherits `ZamaMultiChainConfig` from `@fhevm/solidity/config/ZamaConfig.sol`, which routes automatically by `block.chainid`:

| Network | Chain ID | ACL | Coprocessor | KMS Verifier |
| --- | --- | --- | --- | --- |
| Local Hardhat | `31337` | `0x50157CFfD6bBFA2DECe204a89ec419c23ef5755D` | `0xe3a9105a3a932253A70F126eb1E3b589C643dD24` | `0x901F8942346f7AB3a01F6D7613119Bca447Bb030` |
| **BSC Testnet** | `97` | `0x9Adac873Ae2f737AF011f0778305Cff0B220ac36` | `0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08` | `0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB` |
| BSC Mainnet | `56` | `0xf54F39596A0CADd7b6f3611053e710CC334f5bc9` | `0x2bD8708Aab9DE5D65f52E351893878e4D6a0db25` | `0x38956e8Cf7Fd93C1EC70740b14Ba81CB75cFa06F` |

---

## Quickstart

```bash
# 1. Install dependencies (requires Node >= 22.23.4)
npm install

# 2. Compile contracts & run full FHEVM test suite
npm test

# 3. TypeScript typecheck
npm run build:ts
```

## Live BSC Testnet Deployment (chainId 97)

| Item | Value |
| --- | --- |
| **AgentVaultPay contract** | [`0xb058fc83eb3e160ccfb5e0980abdcbeadb277800`](https://testnet.bscscan.com/address/0xb058fc83eb3e160ccfb5e0980abdcbeadb277800) |
| **Deployment tx** | [`0xf585a9910e89e0bab25774f398144cf99cd21769fe507640610503d3e9f0e5a5`](https://testnet.bscscan.com/tx/0xf585a9910e89e0bab25774f398144cf99cd21769fe507640610503d3e9f0e5a5) — block `149524195`, status success, gas used `1,919,051` |
| **Live write tx** `setMerchantAllowed(deployer, true)` | [`0x93cc972b6ee08d47439032371ad213ca3dd0c8ef286d71fd98cbd6a910ec5ebe`](https://testnet.bscscan.com/tx/0x93cc972b6ee08d47439032371ad213ca3dd0c8ef286d71fd98cbd6a910ec5ebe) — block `149524307`, status success |
| **Deployer / owner / auditor** | `0xB57Ec9eA15511C98cdec1bb2bD0496Da50ecD27a` |
| **Live web demo** | https://kentsmallt.github.io/agentvault-pay/ (BSC Testnet Wallet mode is pre-filled with the live address) |

Verified live via `eth_getCode` on `https://data-seed-prebsc-1-s1.bnbchain.org:8545` (7,367-byte runtime code, matching the compiled artifact) and on-chain reads: `owner()` / `auditor()` = deployer, `paused()` = `false`, `confidentialProtocolId()` = `10001` (Zama testnet protocol), `receiptCount()` = `0`, and `getVaultBalance()` returns the encrypted ciphertext handle `0x93958cc9ba27b6072339fca2d08578c5d9bcda6c69ff00000000000000610500`.

> **Scope note:** the contract is deployed and live on BSC Testnet, and its constructor executed against the real Zama BSC Testnet coprocessor/ACL contracts. The encrypted end-to-end flow (deposit → configureAgent → payMerchant → auditor decryption) is verified on the local FHEVM mock (`npm test`, `scripts/demo-bsc-testnet.ts` on chainId 31337). `@fhevm/hardhat-plugin-v3` does not yet provide its encryption client on `bscTestnet` ("only development networks are supported yet"), so the encrypted deposit/payment transactions have not been submitted on BSC Testnet.

### Deploy to BSC Testnet
Copy `.env.example` and configure Hardhat keystore / config variables (`BSC_TESTNET_RPC_URL`, `BSC_TESTNET_PRIVATE_KEY`, `BSCSCAN_API_KEY`), then run:

```bash
npm run deploy:bscTestnet
```

---

## Project Structure

- `contracts/AgentVaultPay.sol` — Core Zama FHEVM confidential AI-agent spending vault & payment router
- `test/AgentVaultPay.ts` — End-to-end FHEVM test suite (6 suites covering vault funding, payments, silent limit rejections, daily rollover, pause/revoke/expiry, ACL isolation, selective auditor disclosure, ownership handoff, and HCU verification)
- `ignition/modules/AgentVaultPay.ts` — Hardhat Ignition deployment module
- `hardhat.config.ts` — Hardhat v3 + `@fhevm/hardhat-plugin-v3` config with `bscTestnet` (chainId 97)
- `PROGRESS.md` — Milestone tracker & roadmap to submission
- `scripts/demo-bsc-testnet.ts` — End-to-end deploy + confidential flow script (runs fully on local FHEVM; on `bscTestnet` it deploys the contract)
- `frontend/` — 4-role Vite + React web demo with BSC Testnet wallet mode

---

## Mainnet Readiness & Known Limitations
- **Internal confidential ledger vs. external ERC-7984 token settlement**: Milestone 1 implements a self-contained confidential `euint64` vault and merchant receivable ledger so every homomorphic policy check and ACL rule is cleanly auditable and testable. Milestone 2 adds optional ERC-7984 (`cUSDCMock`) deposit/withdrawal bridging on BSC Testnet.
- **Metadata privacy**: While amounts, limits, balances, and payment outcomes are encrypted, transaction senders (`agent`), recipients (`merchant`), and timestamps remain visible on-chain (inherent to account-based EVM FHE).
- **Daily window granularity**: Daily limits reset on UTC day boundaries (`block.timestamp / 1 days`).
