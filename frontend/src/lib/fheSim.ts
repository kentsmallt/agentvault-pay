import { keccak256, toHex } from 'viem';

export type RoleTab = 'owner' | 'agent' | 'merchant_auditor' | 'observer';

export interface CipherHandle {
  handle: `0x${string}`;
  clearValue: number;
  type: 'euint64' | 'ebool';
}

export interface MerchantInfo {
  address: `0x${string}`;
  name: string;
  category: string;
  allowed: boolean;
  balance: CipherHandle;
}

export interface ReceiptRecord {
  id: number;
  txHash: `0x${string}`;
  agent: `0x${string}`;
  merchant: `0x${string}`;
  merchantName: string;
  memo: string;
  memoHash: `0x${string}`;
  timestamp: number;
  attemptedClear: number;
  encryptedAmount: CipherHandle;
  executed: CipherHandle;
  reason: string;
  auditorGranted: boolean;
  globalHCU: number;
}

export interface VaultDemoState {
  dayOffset: number;
  nonce: number;
  paused: boolean;
  ownerAddress: `0x${string}`;
  agentAddress: `0x${string}`;
  auditorAddress: `0x${string}`;
  auditorActive: boolean;
  auditorVaultGranted: boolean;
  auditorAgentGranted: boolean;
  auditorMerchantGranted: boolean;
  vaultBalance: CipherHandle;
  agent: {
    active: boolean;
    expiryDay: number;
    budgetCap: CipherHandle;
    perTxLimit: CipherHandle;
    dailyLimit: CipherHandle;
    totalSpent: CipherHandle;
    dailySpent: CipherHandle;
  };
  merchants: MerchantInfo[];
  receipts: ReceiptRecord[];
  eventLog: Array<{
    id: number;
    txHash: `0x${string}`;
    fn: string;
    status: 'CONFIRMED' | 'REVERTED';
    summary: string;
    publicNote: string;
  }>;
}

export function makeHandle(seed: string, clearValue: number, type: 'euint64' | 'ebool'): CipherHandle {
  const digest = keccak256(toHex(`zama-fhevm-v0.14:${seed}:${clearValue}`));
  // Suffix mimics real Zama FHEVM handle type/chainId byte layout
  const suffix = type === 'euint64' ? '0000000000610500' : '0000000000610000';
  const handle = (`${digest.slice(0, 50)}${suffix}`) as `0x${string}`;
  return { handle, clearValue, type };
}

export function makeTxHash(seed: string): `0x${string}` {
  return keccak256(toHex(`bsc-testnet-tx:${seed}`));
}

export function createInitialDemoState(): VaultDemoState {
  const ownerAddress = '0xF39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
  const agentAddress = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
  const auditorAddress = '0x90F79bf6EB2c4f870365E785982E1f101E93b906';

  return {
    dayOffset: 0,
    nonce: 1,
    paused: false,
    ownerAddress,
    agentAddress,
    auditorAddress,
    auditorActive: false,
    auditorVaultGranted: false,
    auditorAgentGranted: false,
    auditorMerchantGranted: false,
    vaultBalance: makeHandle('init-vault', 1000, 'euint64'),
    agent: {
      active: true,
      expiryDay: 7,
      budgetCap: makeHandle('init-budget', 500, 'euint64'),
      perTxLimit: makeHandle('init-pertx', 150, 'euint64'),
      dailyLimit: makeHandle('init-daily', 250, 'euint64'),
      totalSpent: makeHandle('init-total-spent', 0, 'euint64'),
      dailySpent: makeHandle('init-daily-spent', 0, 'euint64'),
    },
    merchants: [
      {
        address: '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC',
        name: 'OpenAI API Gateway',
        category: 'LLM Inference',
        allowed: true,
        balance: makeHandle('init-m0', 0, 'euint64'),
      },
      {
        address: '0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65',
        name: 'ChainData RPC Pro',
        category: 'Market Feeds',
        allowed: true,
        balance: makeHandle('init-m1', 0, 'euint64'),
      },
      {
        address: '0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc',
        name: 'Unverified Vendor X',
        category: 'Not Allowlisted',
        allowed: false,
        balance: makeHandle('init-m2', 0, 'euint64'),
      },
    ],
    receipts: [],
    eventLog: [
      {
        id: 1,
        txHash: makeTxHash('deploy-init'),
        fn: 'deploy + depositConfidential + configureAgent',
        status: 'CONFIRMED',
        summary: 'Vault seeded with $1,000 cUSD; Agent policy encrypted ($500 cap / $150 per-tx / $250 daily)',
        publicNote: 'All balances & limits stored as euint64 ciphertext handles',
      },
    ],
  };
}

export function shortHex(hex: string, head = 10, tail = 6): string {
  if (hex.length <= head + tail + 3) return hex;
  return `${hex.slice(0, head)}…${hex.slice(-tail)}`;
}

export function formatUSD(val: number): string {
  return `$${val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} cUSD`;
}
