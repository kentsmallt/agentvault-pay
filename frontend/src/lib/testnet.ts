import { createPublicClient, http, isAddress } from 'viem';
import { bscTestnet } from 'viem/chains';
import { AGENT_VAULT_PAY_ABI } from './abi';

export const BSC_TESTNET_CHAIN_ID = 97;
export const DEFAULT_BSC_TESTNET_RPC =
  import.meta.env.VITE_BSC_TESTNET_RPC || 'https://data-seed-prebsc-1-s1.bnbchain.org:8545';
// Live AgentVaultPay deployment on BSC Testnet (chainId 97), deployed 2026-12-20.
export const DEPLOYED_BSC_TESTNET_VAULT = '0xb058fc83eb3e160ccfb5e0980abdcbeadb277800';
export const DEFAULT_VAULT_ADDRESS = import.meta.env.VITE_VAULT_ADDRESS || DEPLOYED_BSC_TESTNET_VAULT;

export const ZAMA_BSC_TESTNET_CONTRACTS = {
  ACL: '0x9Adac873Ae2f737AF011f0778305Cff0B220ac36',
  Coprocessor: '0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08',
  KMSVerifier: '0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB',
};

export interface LiveVaultSnapshot {
  contractAddress: `0x${string}`;
  owner: string;
  auditor: string;
  paused: boolean;
  receiptCount: bigint;
  vaultBalanceHandle: `0x${string}`;
}

export async function readLiveBscTestnetVault(contractAddress: string): Promise<LiveVaultSnapshot> {
  if (!isAddress(contractAddress)) {
    throw new Error('Invalid contract address');
  }
  const client = createPublicClient({
    chain: bscTestnet,
    transport: http(DEFAULT_BSC_TESTNET_RPC),
  });
  const addr = contractAddress as `0x${string}`;
  const [owner, auditor, paused, receiptCount, vaultBalanceHandle] = await Promise.all([
    client.readContract({ address: addr, abi: AGENT_VAULT_PAY_ABI, functionName: 'owner' }),
    client.readContract({ address: addr, abi: AGENT_VAULT_PAY_ABI, functionName: 'auditor' }),
    client.readContract({ address: addr, abi: AGENT_VAULT_PAY_ABI, functionName: 'paused' }),
    client.readContract({ address: addr, abi: AGENT_VAULT_PAY_ABI, functionName: 'receiptCount' }),
    client.readContract({ address: addr, abi: AGENT_VAULT_PAY_ABI, functionName: 'getVaultBalance' }),
  ]);

  return {
    contractAddress: addr,
    owner: owner as string,
    auditor: auditor as string,
    paused: paused as boolean,
    receiptCount: receiptCount as bigint,
    vaultBalanceHandle: vaultBalanceHandle as `0x${string}`,
  };
}

export async function connectInjectedWallet(): Promise<{ account: `0x${string}`; chainId: number }> {
  const eth = (window as unknown as { ethereum?: { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> } }).ethereum;
  if (!eth) {
    throw new Error('No injected EVM wallet detected (install MetaMask or Rabby)');
  }
  const accounts = (await eth.request({ method: 'eth_requestAccounts' })) as `0x${string}`[];
  if (!accounts.length) throw new Error('No wallet account authorized');
  let chainHex = (await eth.request({ method: 'eth_chainId' })) as string;
  if (parseInt(chainHex, 16) !== BSC_TESTNET_CHAIN_ID) {
    try {
      await eth.request({
        method: 'wallet_switchEthereumChain',
        params: [{ chainId: '0x61' }],
      });
    } catch {
      await eth.request({
        method: 'wallet_addEthereumChain',
        params: [
          {
            chainId: '0x61',
            chainName: 'BNB Smart Chain Testnet',
            nativeCurrency: { name: 'tBNB', symbol: 'tBNB', decimals: 18 },
            rpcUrls: [DEFAULT_BSC_TESTNET_RPC],
            blockExplorerUrls: ['https://testnet.bscscan.com'],
          },
        ],
      });
    }
    chainHex = (await eth.request({ method: 'eth_chainId' })) as string;
  }
  return { account: accounts[0], chainId: parseInt(chainHex, 16) };
}
