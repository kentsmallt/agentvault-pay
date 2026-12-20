import { network } from 'hardhat';
import { keccak256, toHex } from 'viem';

const ONE_DAY = 86400n;
const USD = 1_000_000n; // 6-decimal cUSDT/cUSDC units

async function main() {
  const connection = await network.connect();
  const { fhevm, viem } = connection;
  const publicClient = await viem.getPublicClient();
  const wallets = await viem.getWalletClients();

  const owner = wallets[0];
  const agent = wallets[1] ?? owner;
  const merchant = wallets[2] ?? owner;
  const auditor = wallets[3] ?? owner;

  const chainId = await publicClient.getChainId();
  console.log('============================================================');
  console.log(`AgentVaultPay End-to-End Demo — chainId=${chainId}`);
  console.log('Owner:   ', owner.account.address);
  console.log('Agent:   ', agent.account.address);
  console.log('Merchant:', merchant.account.address);
  console.log('Auditor: ', auditor.account.address);
  console.log('============================================================');

  // 1. Deploy AgentVaultPay
  const vault = await viem.deployContract('AgentVaultPay', [owner.account.address, auditor.account.address]);
  console.log(`[1] Deployed AgentVaultPay at: ${vault.address}`);

  // 2. Owner deposits 1,000 cUSD confidentially
  const depEnc = await fhevm.helpers.encryptUint64({
    value: 1000n * USD,
    contractAddress: vault.address,
    userAddress: owner.account.address,
  });
  const depTx = await vault.write.depositConfidential([depEnc.externalEuint64, depEnc.inputProof], {
    account: owner.account,
  });
  await publicClient.waitForTransactionReceipt({ hash: depTx });
  console.log(`[2] depositConfidential(1,000 cUSD) tx: ${depTx}`);

  // 3. Owner allowlists merchant
  const allowTx = await vault.write.setMerchantAllowed([merchant.account.address, true], {
    account: owner.account,
  });
  await publicClient.waitForTransactionReceipt({ hash: allowTx });
  console.log(`[3] setMerchantAllowed(${merchant.account.address}, true) tx: ${allowTx}`);

  // 4. Owner configures agent encrypted policy: budget=500, perTx=150, daily=250
  const block = await publicClient.getBlock();
  const expiry = block.timestamp + 7n * ONE_DAY;
  const encLimits = await fhevm.client.encryptValues({
    values: [
      { type: 'uint64', value: 500n * USD },
      { type: 'uint64', value: 150n * USD },
      { type: 'uint64', value: 250n * USD },
    ],
    contractAddress: vault.address,
    userAddress: owner.account.address,
  });
  const cfgTx = await vault.write.configureAgent(
    [
      agent.account.address,
      encLimits.encryptedValues[0],
      encLimits.encryptedValues[1],
      encLimits.encryptedValues[2],
      expiry,
      encLimits.inputProof,
    ],
    { account: owner.account },
  );
  await publicClient.waitForTransactionReceipt({ hash: cfgTx });
  console.log(`[4] configureAgent(budget=500, perTx=150, daily=250) tx: ${cfgTx}`);

  // 5. Happy-path confidential payment: 100 cUSD
  const payOkEnc = await fhevm.helpers.encryptUint64({
    value: 100n * USD,
    contractAddress: vault.address,
    userAddress: agent.account.address,
  });
  const payOkTx = await vault.write.payMerchant(
    [merchant.account.address, payOkEnc.externalEuint64, payOkEnc.inputProof, keccak256(toHex('API-INVOICE-001'))],
    { account: agent.account },
  );
  await publicClient.waitForTransactionReceipt({ hash: payOkTx });
  const hcuOk = await fhevm.computeTransactionHCU(payOkTx);
  console.log(`[5] payMerchant(100 cUSD, happy path) tx: ${payOkTx} | globalHCU=${hcuOk.globalHCU}, maxDepth=${hcuOk.maxHCUDepth}`);

  // 6. Over-per-tx-limit payment: 180 cUSD (> 150) — branchless silent rejection (no revert oracle!)
  const payOverEnc = await fhevm.helpers.encryptUint64({
    value: 180n * USD,
    contractAddress: vault.address,
    userAddress: agent.account.address,
  });
  const payOverTx = await vault.write.payMerchant(
    [merchant.account.address, payOverEnc.externalEuint64, payOverEnc.inputProof, keccak256(toHex('API-INVOICE-OVER'))],
    { account: agent.account },
  );
  await publicClient.waitForTransactionReceipt({ hash: payOverTx });
  console.log(`[6] payMerchant(180 cUSD > 150 limit, silent reject) tx: ${payOverTx}`);

  // 7. Auditor & Owner decrypt results to verify confidentiality + correctness
  const vaultHandle = await vault.read.getVaultBalance();
  const r0 = await vault.read.getReceipt([0n]);
  const r1 = await vault.read.getReceipt([1n]);

  const clearVault = await fhevm.helpers.decryptUint64({
    euint64: vaultHandle,
    contractAddress: vault.address,
    userAddress: auditor.account.address,
  });
  const clearR0Amt = await fhevm.helpers.decryptUint64({
    euint64: r0[4],
    contractAddress: vault.address,
    userAddress: auditor.account.address,
  });
  const clearR0Exec = await fhevm.helpers.decryptBool({
    ebool: r0[5],
    contractAddress: vault.address,
    userAddress: auditor.account.address,
  });
  const clearR1Amt = await fhevm.helpers.decryptUint64({
    euint64: r1[4],
    contractAddress: vault.address,
    userAddress: auditor.account.address,
  });
  const clearR1Exec = await fhevm.helpers.decryptBool({
    ebool: r1[5],
    contractAddress: vault.address,
    userAddress: auditor.account.address,
  });

  console.log('------------------------------------------------------------');
  console.log('On-chain public ciphertext handle (vaultBalance):', vaultHandle);
  console.log(`Auditor decrypted vaultBalance: ${Number(clearVault) / 1e6} cUSD (expected 900)`);
  console.log(`Receipt #0 (happy path):   executed=${clearR0Exec}, amount=${Number(clearR0Amt) / 1e6} cUSD`);
  console.log(`Receipt #1 (over-limit):   executed=${clearR1Exec}, amount=${Number(clearR1Amt) / 1e6} cUSD`);
  console.log('============================================================');
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
