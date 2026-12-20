# AgentVault Pay — Progress Tracker

**Project path:** `/workspace/bnb-zama-agentvault/`
**Hackathon:** BNB Chain Privacy Hackathon — Zama FHE Track (Season 6)
**Prize pool:** 10,000 cUSDT (Top 5: 3,500 / 2,500 / 2,000 / 1,000 / 1,000)
**Submission deadline:** 2027-01-16 07:59 Taipei (2027-01-15 23:59 UTC)

---

## Milestone 1 — Core FHEVM Smart Contract & Verified Test Suite (COMPLETE)
- `contracts/AgentVaultPay.sol` (`@fhevm/solidity ^0.14.9`, `ZamaMultiChainConfig`, BSC Testnet 97 native)
- `test/AgentVaultPay.ts` — **6 passing / 0 failing**
- `payMerchant` HCU: `globalHCU = 1,890,032`, `maxHCUDepth = 606,000`

## Milestone 2 — Interactive Web Demo, Testnet Script & Submission Kit (COMPLETE — LOCAL)
**Completed:** 2026-12-20 (Taipei)
- `frontend/` — Sleek Vite + React + TypeScript 4-role dashboard (Vault Owner, AI Agent, Merchant & Compliance Auditor, Live Public Chain Observer) with:
  - **Interactive FHE Demo Mode** + 1-Click Judge Walkthrough
  - **BSC Testnet Wallet Mode** wired to exported compiled `AgentVaultPay` ABI (`frontend/src/lib/abi.ts`) & chainId 97 config
  - Verified production static build (`cd frontend && npm run build` → 0 errors)
- `scripts/demo-bsc-testnet.ts` — End-to-end deploy + fund + configureAgent + happy-path + over-limit silent rejection + Auditor decryption script, dry-run verified on local Hardhat 31337
- `SUBMISSION-KIT.md` — Full HackQuest copy, X launch thread draft (NOT posted), and 90–120s pitch video script + shot list

---

## Milestone 3 — Final Go-Live (Requires User Approval)
1. Fund a fresh BSC Testnet deployer key with free tBNB faucet and run `npx hardhat run scripts/demo-bsc-testnet.ts --network bscTestnet` to record live contract address & tx hashes.
2. Push clean public GitHub repo + deploy `frontend/dist` to free static hosting (GitHub Pages / Vercel).
3. Record 90–120s pitch video using the live demo + testnet proof.
4. User approves X launch thread (`@zama`, `@BNBCHAIN`, `#ZamaDeveloperProgram`) and HackQuest registration/submission.

---

## Milestone 3 — BSC Testnet Go-Live (PARTIAL — CONTRACT LIVE)
**Updated:** 2026-12-20 (Taipei)
- `AgentVaultPay` deployed to BSC Testnet: `0xb058fc83eb3e160ccfb5e0980abdcbeadb277800` (deploy tx `0xf585a9910e89e0bab25774f398144cf99cd21769fe507640610503d3e9f0e5a5`, block 149524195)
- Live write `setMerchantAllowed` confirmed: `0x93cc972b6ee08d47439032371ad213ca3dd0c8ef286d71fd98cbd6a910ec5ebe` (block 149524307)
- Public repo https://github.com/kentsmallt/agentvault-pay and GitHub Pages demo https://kentsmallt.github.io/agentvault-pay/ updated with the live address
- Pending: encrypted E2E txs on BSC Testnet (needs a relayer-SDK encryption path outside the Hardhat plugin), X thread, HackQuest submission
