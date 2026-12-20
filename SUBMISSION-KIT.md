# AgentVault Pay — Submission Kit (BNB Chain Privacy Hackathon · Zama FHE Track)

> **Status:** Public repo and live GitHub Pages demo are online; `AgentVaultPay` is deployed on BSC Testnet. The X launch thread and HackQuest submission are still drafts and have not been posted or submitted.

---

## 1. HackQuest Submission Copy

### Project Name
**AgentVault Pay** — Confidential AI-Agent Spending Vault & Zero-Revert-Oracle Payment Router

### One-Line Tagline
Encrypted budgets, per-tx/daily limits, and branchless zero-revert-oracle payments for autonomous AI agents on BNB Smart Chain — powered by Zama FHEVM.

### Problem
Autonomous AI agents are increasingly delegated on-chain funds to pay for APIs, data feeds, RPC nodes, and compute. On transparent blockchains, putting an agent's budget and spending limits in plaintext breaks the use case:
1. **Vendor price discrimination:** Merchants can read an agent's remaining budget on-chain and price-quote right up to its cap.
2. **Strategy & burn-rate leakage:** Competitors can infer an AI agent's operating budget, daily cadence, and vendor spend from public history.
3. **Revert-oracle probing:** Even if balances are hidden, reverting when `amount > limit` allows an attacker to binary-search an agent's exact remaining budget.

### Solution
**AgentVault Pay** uses **Zama FHEVM (`@fhevm/solidity ^0.14.9`, `ZamaMultiChainConfig`)** on BNB Smart Chain so that vault balances, per-agent lifetime budget caps, per-transaction limits, daily limits, cumulative spend, merchant receivable balances, and payment outcomes remain **encrypted end-to-end as `euint64` / `ebool` ciphertexts**.

- **Zero Revert-Oracle Execution:** `payMerchant` evaluates all 4 encrypted policy checks (`amount <= perTxLimit`, `totalSpent + amount <= budgetCap`, `dailySpent + amount <= dailyLimit`, `amount <= vaultBalance`) homomorphically and settles unconditionally via `FHE.select`. Over-limit attempts confirm on-chain with encrypted `0` transferred and `receipt.executed = encrypted false`, making rejected attempts indistinguishable on-chain from valid payments.
- **Granular ACL & Selective Compliance Disclosure:** Each ciphertext handle grants `FHE.allow` strictly to authorized parties. Vault owners can appoint a compliance auditor and selectively grant retroactive decryption access per agent, per merchant, or per individual receipt.
- **Operational Safety Controls:** Non-sensitive structural controls (merchant allowlist, emergency global pause, agent revocation/reactivation, UTC daily window rollover, expiry timestamps) protect treasury funds without leaking financial figures.

### Privacy vs. Public Matrix
| Data Field | On-Chain Representation | Who Can Decrypt (ACL) | Public / Unprivileged View |
| --- | --- | --- | --- |
| Vault Balance | `euint64` ciphertext | Owner, Auditor (if granted) | `0x...` handle only (ACL denied) |
| Agent Budget Cap / Per-Tx / Daily Limit | `euint64` ciphertexts | Owner, Agent, Auditor (if granted) | `0x...` handles only (ACL denied) |
| Agent Total & Daily Spent | `euint64` ciphertexts | Owner, Agent, Auditor (if granted) | `0x...` handles only (ACL denied) |
| Payment Amount & Success (`executed`) | `euint64` + `ebool` | Owner, Agent, Merchant, Auditor (if granted) | `0x...` handles only — no revert oracle |
| Merchant Receivable Balance | `euint64` ciphertext | Merchant, Owner, Auditor (if granted) | `0x...` handle only (ACL denied) |
| Merchant Allowlist, Expiry, Pause, Active | Plaintext `bool` / `uint64` | Public | Public structural safety guards |

### Technical Verification & HCU Metrics
- **Solidity:** `0.8.27` (`evmVersion: cancun`, `viaIR: true`, optimizer `200`), `@fhevm/solidity ^0.14.9`
- **Automated Tests:** 6 end-to-end FHEVM test suites (**6 passing / 0 failing** via `npm test`)
- **Homomorphic Complexity Units (`payMerchant`):** `globalHCU = 1,890,032`, `maxHCUDepth = 606,000` (< 10% of Zama FHEVM per-tx HCU budget)
- **Zama BSC Testnet (chainId 97) Stack:** Native `ZamaMultiChainConfig` (`ACL: 0x9Adac873Ae2f737AF011f0778305Cff0B220ac36`, `Coprocessor: 0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08`, `KMSVerifier: 0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB`)
- **Interactive Web Demo:** 4-role dashboard (Vault Owner, AI Agent, Merchant & Compliance Auditor, Public Chain Observer) with 1-Click Guided Walkthrough + BSC Testnet Wallet Connector.

### Links (Fill after Milestone 2 Final Approval)
- **GitHub Repository:** https://github.com/kentsmallt/agentvault-pay
- **Live Web Demo URL:** https://kentsmallt.github.io/agentvault-pay/
- **BSC Testnet Contract Address:** [`0xb058fc83eb3e160ccfb5e0980abdcbeadb277800`](https://testnet.bscscan.com/address/0xb058fc83eb3e160ccfb5e0980abdcbeadb277800) (chainId 97, block 149524195)
- **Deployment Tx:** [`0xf585a9910e89e0bab25774f398144cf99cd21769fe507640610503d3e9f0e5a5`](https://testnet.bscscan.com/tx/0xf585a9910e89e0bab25774f398144cf99cd21769fe507640610503d3e9f0e5a5)
- **Live On-Chain Write Tx** (`setMerchantAllowed`): [`0x93cc972b6ee08d47439032371ad213ca3dd0c8ef286d71fd98cbd6a910ec5ebe`](https://testnet.bscscan.com/tx/0x93cc972b6ee08d47439032371ad213ca3dd0c8ef286d71fd98cbd6a910ec5ebe)
- **Encrypted E2E Flow:** verified on local FHEVM (6/6 tests + demo script on chainId 31337); encrypted deposit/payment txs not yet submitted on BSC Testnet because the Hardhat FHEVM plugin's encryption client supports development networks only.
- **Pitch Video:** 100-second 1080p pitch video rendered locally (attach at submission)
- **X Launch Thread:** drafted below (not yet posted)

---

## 2. X Launch Thread Draft (not yet posted)

> Required by Zama track: thread or article on X tagging `@zama` and `@BNBCHAIN` with `#ZamaDeveloperProgram`.

**Tweet 1/5 (Hook):**
Giving an AI agent a crypto wallet today means broadcasting its exact budget, per-tx limits, and vendor spend to the entire world.

Suppliers can price-gouge up to its cap. Competitors can track its burn rate.

Meet **AgentVault Pay** — confidential AI-agent spending vaults built with @zama FHEVM on @BNBCHAIN. 🧵👇 #ZamaDeveloperProgram

**Tweet 2/5 (Why FHE + Zero Revert-Oracle):**
Hiding balances isn't enough if a contract reverts when `amount > limit` — attackers can binary-search the remaining budget via revert oracles.

AgentVault Pay evaluates per-tx, daily, lifetime budget, and vault solvency homomorphically using `FHE.select`.

Over-limit attempts confirm on-chain with encrypted `0` & `executed = false`. Zero leakage.

**Tweet 3/5 (Granular ACL & Selective Auditing):**
Privacy shouldn't break compliance.

With Zama's on-chain ACL:
- Owners decrypt vault + all policies
- Agents decrypt only their own limits & spend
- Merchants decrypt only their own receivables (never the agent's budget!)
- Auditors get selective retroactive disclosure per agent or per receipt

**Tweet 4/5 (Engineering & HCU):**
Built on `@fhevm/solidity ^0.14.9` with `ZamaMultiChainConfig` (native BSC Testnet chainId 97 support):
- Batched 3-limit encrypted policy config in 1 proof
- `payMerchant` runs in just **1.89M global HCU** (606k max depth)
- 6/6 automated FHEVM test suites passing
- 4-role interactive web demo (Owner / Agent / Merchant & Auditor / Public Observer)

**Tweet 5/5 (CTA):**
Try the interactive 4-role FHE demo, inspect the open-source contracts & view the live BSC Testnet deployment:
- Live Demo: https://kentsmallt.github.io/agentvault-pay/
- GitHub: https://github.com/kentsmallt/agentvault-pay
- BSC Testnet Contract: https://testnet.bscscan.com/address/0xb058fc83eb3e160ccfb5e0980abdcbeadb277800

Built for the @BNBCHAIN Privacy Hackathon — @zama Season 6 Track. #ZamaDeveloperProgram

---

## 3. Pitch Video Script & Shot List (90–120 Seconds)

- **0:00–0:15 — Hook & Problem (Slide / Hero Banner):**
  - *Visual:* Split screen showing an AI agent wallet on a public explorer leaking "$500 budget remaining" to a vendor.
  - *VO / Caption:* "When AI agents pay for APIs and compute on-chain, public budgets let vendors price-discriminate and competitors reverse-engineer your strategy. Even worse, reverting on over-budget transactions leaks exact limits."
- **0:15–0:35 — Solution & Architecture (Web Demo Topbar + Role Tabs):**
  - *Visual:* Open AgentVault Pay web demo. Highlight Zama FHEVM v0.14 + BSC Testnet (97) + Owner / Agent / Merchant & Auditor / Public Observer layout.
  - *VO / Caption:* "AgentVault Pay is a confidential AI-agent spending vault built on Zama FHEVM and BNB Smart Chain. Vault balances, budget caps, per-tx limits, daily limits, and payment outcomes all stay encrypted as `euint64` and `ebool` ciphertexts."
- **0:35–1:05 — Live 1-Click Walkthrough & Zero Revert-Oracle Demo:**
  - *Visual:* Click **Run 1-Click Judge Walkthrough** (or submit $100 valid payment, then $180 over-limit payment). Point to the right-hand **Public Chain Observer** panel.
  - *VO / Caption:* "Watch what happens when the agent submits a $100 valid payment versus a $180 payment exceeding its $150 per-tx limit. Both transactions confirm on-chain with indistinguishable ciphertext handles. Internally, `FHE.select` settles $0 and sets `executed = false` — completely eliminating revert-oracle leakage."
- **1:05–1:30 — Merchant Isolation & Selective Auditor Disclosure:**
  - *Visual:* Switch to **3. Merchant & Auditor** tab. Show Merchant sees its $100 receivable but gets `ACL DENIED` on the vault balance and agent budget cap. Toggle **Grant Auditor ACL** and show the Auditor decrypting Receipt #0 and Receipt #1.
  - *VO / Caption:* "Merchants can withdraw their confidential earnings without ever seeing your vault or budget. Meanwhile, vault owners can selectively disclose specific receipts or agent policies to a compliance auditor on demand."
- **1:30–1:50 — Mainnet Readiness, Tests & BSC Testnet Proof:**
  - *Visual:* Terminal showing `npm test` (6/6 passing, `globalHCU=1,890,032`) + BSC Testnet contract address on BscScan.
  - *VO / Caption:* "Backed by 6 end-to-end FHEVM test suites, under 1.9 million HCU per payment, and native BSC Testnet deployment via `ZamaMultiChainConfig`. AgentVault Pay makes autonomous AI-agent finance private by default."
