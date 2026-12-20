import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { network } from 'hardhat';
import { keccak256, toHex, zeroAddress } from 'viem';

const ONE_DAY = 86400n;
const USD = 1_000_000n; // 6-decimal cUSDT/cUSDC units

function errSelector(sig: string): RegExp {
  const name = sig.split('(')[0];
  const sel = keccak256(toHex(sig)).slice(0, 10);
  return new RegExp(`${name}|${sel}`, 'i');
}

async function encryptThreeUint64(
  fhevm: any,
  contractAddress: `0x${string}`,
  userAddress: `0x${string}`,
  v1: bigint,
  v2: bigint,
  v3: bigint,
) {
  const res = await fhevm.client.encryptValues({
    values: [
      { type: 'uint64', value: v1 },
      { type: 'uint64', value: v2 },
      { type: 'uint64', value: v3 },
    ],
    contractAddress,
    userAddress,
  });
  return {
    h1: res.encryptedValues[0] as `0x${string}`,
    h2: res.encryptedValues[1] as `0x${string}`,
    h3: res.encryptedValues[2] as `0x${string}`,
    inputProof: res.inputProof as `0x${string}`,
  };
}

void describe('AgentVaultPay', async function () {
  async function deployFixture(withAuditor = true) {
    const connection = await network.create();
    const { fhevm, viem } = connection;
    const publicClient = await viem.getPublicClient();
    const [owner, agent, merchant, auditor, stranger, agent2, merchant2] = await viem.getWalletClients();

    const vault = await viem.deployContract('AgentVaultPay', [
      owner.account.address,
      withAuditor ? auditor.account.address : zeroAddress,
    ]);

    const block = await publicClient.getBlock();
    const now = block.timestamp;

    return {
      connection,
      fhevm,
      viem,
      publicClient,
      vault,
      owner,
      agent,
      merchant,
      auditor,
      stranger,
      agent2,
      merchant2,
      now,
    };
  }

  async function advanceTime(connection: any, seconds: bigint) {
    await connection.provider.request({ method: 'evm_increaseTime', params: [Number(seconds)] });
    await connection.provider.request({ method: 'evm_mine', params: [] });
  }

  void it('initializes with zero encrypted vault balance and supports confidential deposit & underflow-safe withdrawal', async function () {
    const { fhevm, vault, owner, stranger } = await deployFixture();

    const initialBal = await fhevm.helpers.decryptUint64({
      euint64: await vault.read.getVaultBalance(),
      contractAddress: vault.address,
      userAddress: owner.account.address,
    });
    assert.equal(initialBal, 0n);

    // Owner deposits 1,000 cUSD
    const dep = await fhevm.helpers.encryptUint64({
      value: 1000n * USD,
      contractAddress: vault.address,
      userAddress: owner.account.address,
    });
    await vault.write.depositConfidential([dep.externalEuint64, dep.inputProof], { account: owner.account });

    const afterDeposit = await fhevm.helpers.decryptUint64({
      euint64: await vault.read.getVaultBalance(),
      contractAddress: vault.address,
      userAddress: owner.account.address,
    });
    assert.equal(afterDeposit, 1000n * USD);

    // Owner withdraws 250 cUSD
    const wd1 = await fhevm.helpers.encryptUint64({
      value: 250n * USD,
      contractAddress: vault.address,
      userAddress: owner.account.address,
    });
    await vault.write.withdrawVaultConfidential([wd1.externalEuint64, wd1.inputProof], { account: owner.account });

    const afterWd1 = await fhevm.helpers.decryptUint64({
      euint64: await vault.read.getVaultBalance(),
      contractAddress: vault.address,
      userAddress: owner.account.address,
    });
    assert.equal(afterWd1, 750n * USD);

    // Attempting to withdraw 900 cUSD (> 750) silently withdraws 0 (no underflow)
    const wdOver = await fhevm.helpers.encryptUint64({
      value: 900n * USD,
      contractAddress: vault.address,
      userAddress: owner.account.address,
    });
    await vault.write.withdrawVaultConfidential([wdOver.externalEuint64, wdOver.inputProof], {
      account: owner.account,
    });

    const afterOver = await fhevm.helpers.decryptUint64({
      euint64: await vault.read.getVaultBalance(),
      contractAddress: vault.address,
      userAddress: owner.account.address,
    });
    assert.equal(afterOver, 750n * USD);

    // Stranger cannot deposit
    const badDep = await fhevm.helpers.encryptUint64({
      value: 10n * USD,
      contractAddress: vault.address,
      userAddress: stranger.account.address,
    });
    await assert.rejects(
      vault.write.depositConfidential([badDep.externalEuint64, badDep.inputProof], { account: stranger.account }),
      errSelector('OnlyOwner()'),
    );
  });

  void it('executes confidential agent payment and merchant confidential withdrawal on happy path', async function () {
    const { fhevm, vault, owner, agent, merchant, auditor, now } = await deployFixture();

    // Fund vault with 1,000 cUSD
    const dep = await fhevm.helpers.encryptUint64({
      value: 1000n * USD,
      contractAddress: vault.address,
      userAddress: owner.account.address,
    });
    await vault.write.depositConfidential([dep.externalEuint64, dep.inputProof], { account: owner.account });

    // Allowlist merchant & configure agent (budget=500, perTx=150, daily=250)
    await vault.write.setMerchantAllowed([merchant.account.address, true], { account: owner.account });
    const encLimits = await encryptThreeUint64(
      fhevm,
      vault.address,
      owner.account.address,
      500n * USD,
      150n * USD,
      250n * USD,
    );
    await vault.write.configureAgent(
      [agent.account.address, encLimits.h1, encLimits.h2, encLimits.h3, now + 7n * ONE_DAY, encLimits.inputProof],
      { account: owner.account },
    );

    // Agent pays merchant 100 cUSD
    const payEnc = await fhevm.helpers.encryptUint64({
      value: 100n * USD,
      contractAddress: vault.address,
      userAddress: agent.account.address,
    });
    const memo = keccak256(toHex('INV-2026-001'));
    const txHash = await vault.write.payMerchant(
      [merchant.account.address, payEnc.externalEuint64, payEnc.inputProof, memo],
      { account: agent.account },
    );

    const hcu = await fhevm.computeTransactionHCU(txHash);
    assert.ok(hcu.globalHCU > 0, 'payMerchant should record non-zero HCU');
    console.log(`    [HCU] payMerchant globalHCU=${hcu.globalHCU}, maxHCUDepth=${hcu.maxHCUDepth}`);

    assert.equal(await vault.read.receiptCount(), 1n);

    // Verify vault balance (900), agent totalSpent (100), dailySpent (100), merchant balance (100)
    const vaultBal = await fhevm.helpers.decryptUint64({
      euint64: await vault.read.getVaultBalance(),
      contractAddress: vault.address,
      userAddress: owner.account.address,
    });
    assert.equal(vaultBal, 900n * USD);

    const policy = await vault.read.getAgentPolicy([agent.account.address]);
    const totalSpent = await fhevm.helpers.decryptUint64({
      euint64: policy[3],
      contractAddress: vault.address,
      userAddress: agent.account.address,
    });
    const dailySpent = await fhevm.helpers.decryptUint64({
      euint64: policy[4],
      contractAddress: vault.address,
      userAddress: agent.account.address,
    });
    assert.equal(totalSpent, 100n * USD);
    assert.equal(dailySpent, 100n * USD);

    const merchantBal = await fhevm.helpers.decryptUint64({
      euint64: await vault.read.getMerchantBalance([merchant.account.address]),
      contractAddress: vault.address,
      userAddress: merchant.account.address,
    });
    assert.equal(merchantBal, 100n * USD);

    // Verify receipt decryptable by merchant and auditor
    const receipt = await vault.read.getReceipt([0n]);
    assert.equal(receipt[0].toLowerCase(), agent.account.address.toLowerCase());
    assert.equal(receipt[1].toLowerCase(), merchant.account.address.toLowerCase());
    assert.equal(receipt[3], memo);

    const receiptAmtMerchant = await fhevm.helpers.decryptUint64({
      euint64: receipt[4],
      contractAddress: vault.address,
      userAddress: merchant.account.address,
    });
    const receiptExecAuditor = await fhevm.helpers.decryptBool({
      ebool: receipt[5],
      contractAddress: vault.address,
      userAddress: auditor.account.address,
    });
    assert.equal(receiptAmtMerchant, 100n * USD);
    assert.equal(receiptExecAuditor, true);

    // Merchant withdraws 60 cUSD, then attempts over-withdrawal of 80 cUSD (silently 0)
    const mWd1 = await fhevm.helpers.encryptUint64({
      value: 60n * USD,
      contractAddress: vault.address,
      userAddress: merchant.account.address,
    });
    await vault.write.merchantWithdrawConfidential([mWd1.externalEuint64, mWd1.inputProof], {
      account: merchant.account,
    });

    const mWdOver = await fhevm.helpers.encryptUint64({
      value: 80n * USD,
      contractAddress: vault.address,
      userAddress: merchant.account.address,
    });
    await vault.write.merchantWithdrawConfidential([mWdOver.externalEuint64, mWdOver.inputProof], {
      account: merchant.account,
    });

    const merchantBalAfter = await fhevm.helpers.decryptUint64({
      euint64: await vault.read.getMerchantBalance([merchant.account.address]),
      contractAddress: vault.address,
      userAddress: merchant.account.address,
    });
    assert.equal(merchantBalAfter, 40n * USD);
  });

  void it('silently rejects over-per-tx, over-daily, over-budget, and underfunded payments without revert oracle, and rolls over daily window', async function () {
    const { connection, fhevm, vault, owner, agent, agent2, merchant, now } = await deployFixture();

    // Deposit 600 cUSD
    const dep = await fhevm.helpers.encryptUint64({
      value: 600n * USD,
      contractAddress: vault.address,
      userAddress: owner.account.address,
    });
    await vault.write.depositConfidential([dep.externalEuint64, dep.inputProof], { account: owner.account });
    await vault.write.setMerchantAllowed([merchant.account.address, true], { account: owner.account });

    // Configure agent: budget=500, perTx=150, daily=250
    const encLimits = await encryptThreeUint64(
      fhevm,
      vault.address,
      owner.account.address,
      500n * USD,
      150n * USD,
      250n * USD,
    );
    await vault.write.configureAgent(
      [agent.account.address, encLimits.h1, encLimits.h2, encLimits.h3, now + 10n * ONE_DAY, encLimits.inputProof],
      { account: owner.account },
    );

    const pay = async (signer: any, amount: bigint, label: string) => {
      const enc = await fhevm.helpers.encryptUint64({
        value: amount,
        contractAddress: vault.address,
        userAddress: signer.account.address,
      });
      await vault.write.payMerchant(
        [merchant.account.address, enc.externalEuint64, enc.inputProof, keccak256(toHex(label))],
        { account: signer.account },
      );
      const id = (await vault.read.receiptCount()) - 1n;
      const r = await vault.read.getReceipt([id]);
      const clearAmt = await fhevm.helpers.decryptUint64({
        euint64: r[4],
        contractAddress: vault.address,
        userAddress: owner.account.address,
      });
      const clearExec = await fhevm.helpers.decryptBool({
        ebool: r[5],
        contractAddress: vault.address,
        userAddress: owner.account.address,
      });
      return { clearAmt, clearExec };
    };

    // 1. Over per-tx limit (160 > 150) -> silent reject
    const r0 = await pay(agent, 160n * USD, 'over-pertx');
    assert.equal(r0.clearExec, false);
    assert.equal(r0.clearAmt, 0n);

    // 2. Valid payments within daily limit (120 + 100 = 220 <= 250)
    const r1 = await pay(agent, 120n * USD, 'ok-1');
    assert.equal(r1.clearExec, true);
    assert.equal(r1.clearAmt, 120n * USD);

    const r2 = await pay(agent, 100n * USD, 'ok-2');
    assert.equal(r2.clearExec, true);
    assert.equal(r2.clearAmt, 100n * USD);

    // 3. Over daily limit (220 + 50 = 270 > 250) -> silent reject
    const r3 = await pay(agent, 50n * USD, 'over-daily');
    assert.equal(r3.clearExec, false);
    assert.equal(r3.clearAmt, 0n);

    // 4. Advance 1 day -> daily window resets -> 150 succeeds (totalSpent = 370)
    await advanceTime(connection, ONE_DAY + 60n);
    const r4 = await pay(agent, 150n * USD, 'day2-ok');
    assert.equal(r4.clearExec, true);
    assert.equal(r4.clearAmt, 150n * USD);

    // 5. Over lifetime budget cap (370 + 140 = 510 > 500) -> silent reject
    const r5 = await pay(agent, 140n * USD, 'over-budget');
    assert.equal(r5.clearExec, false);
    assert.equal(r5.clearAmt, 0n);

    // 6. Exact remaining budget (130 -> totalSpent = 500) -> succeeds after daily rollover
    await advanceTime(connection, ONE_DAY + 60n);
    const r6 = await pay(agent, 130n * USD, 'exact-budget');
    assert.equal(r6.clearExec, true);
    assert.equal(r6.clearAmt, 130n * USD);

    // 7. Vault now has 100 cUSD left. Configure agent2 with huge limits (5000) and try paying 200 -> silent reject
    const encHigh = await encryptThreeUint64(
      fhevm,
      vault.address,
      owner.account.address,
      5000n * USD,
      5000n * USD,
      5000n * USD,
    );
    await vault.write.configureAgent(
      [agent2.account.address, encHigh.h1, encHigh.h2, encHigh.h3, now + 20n * ONE_DAY, encHigh.inputProof],
      { account: owner.account },
    );
    const r7 = await pay(agent2, 200n * USD, 'over-vault');
    assert.equal(r7.clearExec, false);
    assert.equal(r7.clearAmt, 0n);

    const remainingVault = await fhevm.helpers.decryptUint64({
      euint64: await vault.read.getVaultBalance(),
      contractAddress: vault.address,
      userAddress: owner.account.address,
    });
    assert.equal(remainingVault, 100n * USD);
  });

  void it('enforces merchant allowlist, emergency pause, agent revocation, and expiry', async function () {
    const { connection, fhevm, vault, owner, agent, merchant, merchant2, now } = await deployFixture();

    const dep = await fhevm.helpers.encryptUint64({
      value: 500n * USD,
      contractAddress: vault.address,
      userAddress: owner.account.address,
    });
    await vault.write.depositConfidential([dep.externalEuint64, dep.inputProof], { account: owner.account });
    await vault.write.setMerchantAllowed([merchant.account.address, true], { account: owner.account });

    const encLimits = await encryptThreeUint64(
      fhevm,
      vault.address,
      owner.account.address,
      500n * USD,
      200n * USD,
      500n * USD,
    );
    await vault.write.configureAgent(
      [agent.account.address, encLimits.h1, encLimits.h2, encLimits.h3, now + ONE_DAY, encLimits.inputProof],
      { account: owner.account },
    );

    const makeEnc = () =>
      fhevm.helpers.encryptUint64({
        value: 10n * USD,
        contractAddress: vault.address,
        userAddress: agent.account.address,
      });

    // Unauthorized merchant reverts
    const e1 = await makeEnc();
    await assert.rejects(
      vault.write.payMerchant([merchant2.account.address, e1.externalEuint64, e1.inputProof, keccak256(toHex('m2'))], {
        account: agent.account,
      }),
      errSelector('MerchantNotAllowed()'),
    );

    // Global pause blocks payment; unpause restores it
    await vault.write.setPaused([true], { account: owner.account });
    const e2 = await makeEnc();
    await assert.rejects(
      vault.write.payMerchant(
        [merchant.account.address, e2.externalEuint64, e2.inputProof, keccak256(toHex('paused'))],
        { account: agent.account },
      ),
      errSelector('VaultPaused()'),
    );
    await vault.write.setPaused([false], { account: owner.account });

    // Agent revocation blocks payment; reactivation restores it
    await vault.write.revokeAgent([agent.account.address], { account: owner.account });
    const e3 = await makeEnc();
    await assert.rejects(
      vault.write.payMerchant(
        [merchant.account.address, e3.externalEuint64, e3.inputProof, keccak256(toHex('revoked'))],
        { account: agent.account },
      ),
      errSelector('AgentNotActive()'),
    );
    await vault.write.reactivateAgent([agent.account.address, now + ONE_DAY], { account: owner.account });

    // Works after reactivation
    const e4 = await makeEnc();
    await vault.write.payMerchant([merchant.account.address, e4.externalEuint64, e4.inputProof, keccak256(toHex('ok'))], {
      account: agent.account,
    });
    assert.equal(await vault.read.receiptCount(), 1n);

    // Expired agent reverts
    await advanceTime(connection, ONE_DAY + 60n);
    const e5 = await makeEnc();
    await assert.rejects(
      vault.write.payMerchant(
        [merchant.account.address, e5.externalEuint64, e5.inputProof, keccak256(toHex('expired'))],
        { account: agent.account },
      ),
      errSelector('AgentExpired()'),
    );
  });

  void it('enforces strict ACL confidentiality and supports selective retroactive auditor disclosure', async function () {
    // Deploy WITHOUT an initial auditor
    const { fhevm, vault, owner, agent, merchant, auditor, stranger, now } = await deployFixture(false);

    const dep = await fhevm.helpers.encryptUint64({
      value: 400n * USD,
      contractAddress: vault.address,
      userAddress: owner.account.address,
    });
    await vault.write.depositConfidential([dep.externalEuint64, dep.inputProof], { account: owner.account });
    await vault.write.setMerchantAllowed([merchant.account.address, true], { account: owner.account });

    const encLimits = await encryptThreeUint64(
      fhevm,
      vault.address,
      owner.account.address,
      300n * USD,
      100n * USD,
      200n * USD,
    );
    await vault.write.configureAgent(
      [agent.account.address, encLimits.h1, encLimits.h2, encLimits.h3, now + 5n * ONE_DAY, encLimits.inputProof],
      { account: owner.account },
    );

    const payEnc = await fhevm.helpers.encryptUint64({
      value: 75n * USD,
      contractAddress: vault.address,
      userAddress: agent.account.address,
    });
    await vault.write.payMerchant(
      [merchant.account.address, payEnc.externalEuint64, payEnc.inputProof, keccak256(toHex('audit-tx'))],
      { account: agent.account },
    );

    const vaultHandle = await vault.read.getVaultBalance();
    const policy = await vault.read.getAgentPolicy([agent.account.address]);
    const receipt = await vault.read.getReceipt([0n]);
    const merchantHandle = await vault.read.getMerchantBalance([merchant.account.address]);

    // Unauthorized stranger CANNOT decrypt vault balance, agent cap, or receipt
    await assert.rejects(
      fhevm.helpers.decryptUint64({
        euint64: vaultHandle,
        contractAddress: vault.address,
        userAddress: stranger.account.address,
      }),
    );
    await assert.rejects(
      fhevm.helpers.decryptUint64({
        euint64: policy[0],
        contractAddress: vault.address,
        userAddress: stranger.account.address,
      }),
    );
    await assert.rejects(
      fhevm.helpers.decryptUint64({
        euint64: receipt[4],
        contractAddress: vault.address,
        userAddress: stranger.account.address,
      }),
    );

    // Merchant CANNOT decrypt vault balance or agent's budgetCap
    await assert.rejects(
      fhevm.helpers.decryptUint64({
        euint64: vaultHandle,
        contractAddress: vault.address,
        userAddress: merchant.account.address,
      }),
    );
    await assert.rejects(
      fhevm.helpers.decryptUint64({
        euint64: policy[0],
        contractAddress: vault.address,
        userAddress: merchant.account.address,
      }),
    );

    // Auditor cannot decrypt before being appointed
    await assert.rejects(
      fhevm.helpers.decryptUint64({
        euint64: receipt[4],
        contractAddress: vault.address,
        userAddress: auditor.account.address,
      }),
    );

    // Owner appoints auditor and grants selective retroactive ACL access
    await vault.write.setAuditor([auditor.account.address], { account: owner.account });
    await vault.write.grantAuditorAgentAccess([agent.account.address], { account: owner.account });
    await vault.write.grantAuditorReceiptAccess([0n], { account: owner.account });
    await vault.write.grantAuditorMerchantAccess([merchant.account.address], { account: owner.account });

    // Auditor can now decrypt all selectively disclosed handles
    assert.equal(
      await fhevm.helpers.decryptUint64({
        euint64: vaultHandle,
        contractAddress: vault.address,
        userAddress: auditor.account.address,
      }),
      325n * USD,
    );
    assert.equal(
      await fhevm.helpers.decryptUint64({
        euint64: policy[0],
        contractAddress: vault.address,
        userAddress: auditor.account.address,
      }),
      300n * USD,
    );
    assert.equal(
      await fhevm.helpers.decryptUint64({
        euint64: receipt[4],
        contractAddress: vault.address,
        userAddress: auditor.account.address,
      }),
      75n * USD,
    );
    assert.equal(
      await fhevm.helpers.decryptBool({
        ebool: receipt[5],
        contractAddress: vault.address,
        userAddress: auditor.account.address,
      }),
      true,
    );
    assert.equal(
      await fhevm.helpers.decryptUint64({
        euint64: merchantHandle,
        contractAddress: vault.address,
        userAddress: auditor.account.address,
      }),
      75n * USD,
    );
  });

  void it('supports resetting agent spent counters and transferring vault ownership with ACL handoff', async function () {
    const { fhevm, vault, owner, agent, merchant, stranger, now } = await deployFixture();

    const dep = await fhevm.helpers.encryptUint64({
      value: 500n * USD,
      contractAddress: vault.address,
      userAddress: owner.account.address,
    });
    await vault.write.depositConfidential([dep.externalEuint64, dep.inputProof], { account: owner.account });
    await vault.write.setMerchantAllowed([merchant.account.address, true], { account: owner.account });

    const encLimits = await encryptThreeUint64(
      fhevm,
      vault.address,
      owner.account.address,
      100n * USD,
      100n * USD,
      100n * USD,
    );
    await vault.write.configureAgent(
      [agent.account.address, encLimits.h1, encLimits.h2, encLimits.h3, now + 5n * ONE_DAY, encLimits.inputProof],
      { account: owner.account },
    );

    // Spend full 100 budget
    const p1 = await fhevm.helpers.encryptUint64({
      value: 100n * USD,
      contractAddress: vault.address,
      userAddress: agent.account.address,
    });
    await vault.write.payMerchant([merchant.account.address, p1.externalEuint64, p1.inputProof, keccak256(toHex('p1'))], {
      account: agent.account,
    });

    // Reset spent counters -> agent can spend 100 again
    await vault.write.resetAgentSpent([agent.account.address], { account: owner.account });
    const p2 = await fhevm.helpers.encryptUint64({
      value: 100n * USD,
      contractAddress: vault.address,
      userAddress: agent.account.address,
    });
    await vault.write.payMerchant([merchant.account.address, p2.externalEuint64, p2.inputProof, keccak256(toHex('p2'))], {
      account: agent.account,
    });

    const r1 = await vault.read.getReceipt([1n]);
    assert.equal(
      await fhevm.helpers.decryptBool({
        ebool: r1[5],
        contractAddress: vault.address,
        userAddress: owner.account.address,
      }),
      true,
    );

    // Transfer ownership to stranger -> new owner can decrypt vault balance
    await vault.write.transferOwnership([stranger.account.address], { account: owner.account });
    assert.equal((await vault.read.owner()).toLowerCase(), stranger.account.address.toLowerCase());
    const newOwnerBal = await fhevm.helpers.decryptUint64({
      euint64: await vault.read.getVaultBalance(),
      contractAddress: vault.address,
      userAddress: stranger.account.address,
    });
    assert.equal(newOwnerBal, 300n * USD);
  });
});
