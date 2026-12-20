import { useState } from 'react';
import {
  Shield,
  Bot,
  Eye,
  EyeOff,
  Lock,
  Unlock,
  Play,
  RotateCcw,
  Wallet,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  PauseCircle,
  PlayCircle,
  Building2,
  FileSearch,
  Clock,
} from 'lucide-react';
import { keccak256, toHex } from 'viem';
import {
  createInitialDemoState,
  formatUSD,
  makeHandle,
  makeTxHash,
  shortHex,
  type RoleTab,
  type VaultDemoState,
} from './lib/fheSim';
import {
  connectInjectedWallet,
  DEFAULT_VAULT_ADDRESS,
  DEPLOYED_BSC_TESTNET_VAULT,
  readLiveBscTestnetVault,
  ZAMA_BSC_TESTNET_CONTRACTS,
  type LiveVaultSnapshot,
} from './lib/testnet';

export default function App() {
  const [mode, setMode] = useState<'demo' | 'testnet'>('demo');
  const [role, setRole] = useState<RoleTab>('owner');
  const [state, setState] = useState<VaultDemoState>(() => createInitialDemoState());
  const [notice, setNotice] = useState<{ kind: 'ok' | 'warn' | 'err'; text: string } | null>(null);

  // Owner form inputs
  const [depositAmt, setDepositAmt] = useState('500');
  const [withdrawAmt, setWithdrawAmt] = useState('100');
  const [cfgBudget, setCfgBudget] = useState('500');
  const [cfgPerTx, setCfgPerTx] = useState('150');
  const [cfgDaily, setCfgDaily] = useState('250');
  const [cfgExpiryDays, setCfgExpiryDays] = useState('7');

  // Agent payment inputs
  const [selectedMerchantIdx, setSelectedMerchantIdx] = useState(0);
  const [payAmount, setPayAmount] = useState('100');
  const [payMemo, setPayMemo] = useState('API-INVOICE-001');

  // Merchant withdrawal input
  const [merchantWithdrawAmt, setMerchantWithdrawAmt] = useState('40');

  // BSC Testnet wallet state
  const [walletAddr, setWalletAddr] = useState<string>('');
  const [walletChainId, setWalletChainId] = useState<number | null>(null);
  const [contractInput, setContractInput] = useState<string>(DEFAULT_VAULT_ADDRESS);
  const [liveSnapshot, setLiveSnapshot] = useState<LiveVaultSnapshot | null>(null);
  const [testnetErr, setTestnetErr] = useState<string>('');
  const [loadingLive, setLoadingLive] = useState(false);

  function depositConfidential(amount: number) {
    if (!Number.isFinite(amount) || amount <= 0) return;
    setState((prev) => {
      const nextNonce = prev.nonce + 1;
      const newBal = prev.vaultBalance.clearValue + amount;
      const txHash = makeTxHash(`deposit-${nextNonce}`);
      return {
        ...prev,
        nonce: nextNonce,
        vaultBalance: makeHandle(`vault-${nextNonce}`, newBal, 'euint64'),
        eventLog: [
          {
            id: nextNonce,
            txHash,
            fn: 'depositConfidential(externalEuint64, proof)',
            status: 'CONFIRMED',
            summary: `Owner deposited ${formatUSD(amount)} (new balance: ${formatUSD(newBal)})`,
            publicNote: 'Amount & new balance remain encrypted euint64',
          },
          ...prev.eventLog,
        ],
      };
    });
    setNotice({ kind: 'ok', text: `Deposited ${formatUSD(amount)} confidentially into the vault.` });
  }

  function withdrawVaultConfidential(amount: number) {
    if (!Number.isFinite(amount) || amount <= 0) return;
    setState((prev) => {
      const nextNonce = prev.nonce + 1;
      const canWithdraw = amount <= prev.vaultBalance.clearValue;
      const actual = canWithdraw ? amount : 0;
      const newBal = prev.vaultBalance.clearValue - actual;
      const txHash = makeTxHash(`withdraw-${nextNonce}`);
      return {
        ...prev,
        nonce: nextNonce,
        vaultBalance: makeHandle(`vault-${nextNonce}`, newBal, 'euint64'),
        eventLog: [
          {
            id: nextNonce,
            txHash,
            fn: 'withdrawVaultConfidential(externalEuint64, proof)',
            status: 'CONFIRMED',
            summary: canWithdraw
              ? `Owner withdrew ${formatUSD(amount)}`
              : `Underflow-safe FHE.select: requested ${formatUSD(amount)} > balance -> withdrew $0`,
            publicNote: 'Branchless FHE.select (no revert oracle)',
          },
          ...prev.eventLog,
        ],
      };
    });
    setNotice({
      kind: 'ok',
      text: `Submitted confidential withdrawal of ${formatUSD(amount)} (underflow-safe via FHE.select).`,
    });
  }

  function configureAgentPolicy() {
    const b = Number(cfgBudget);
    const p = Number(cfgPerTx);
    const d = Number(cfgDaily);
    const exp = Number(cfgExpiryDays);
    if ([b, p, d, exp].some((v) => !Number.isFinite(v) || v <= 0)) return;

    setState((prev) => {
      const nextNonce = prev.nonce + 1;
      const txHash = makeTxHash(`cfg-${nextNonce}`);
      return {
        ...prev,
        nonce: nextNonce,
        agent: {
          ...prev.agent,
          active: true,
          expiryDay: prev.dayOffset + exp,
          budgetCap: makeHandle(`budget-${nextNonce}`, b, 'euint64'),
          perTxLimit: makeHandle(`pertx-${nextNonce}`, p, 'euint64'),
          dailyLimit: makeHandle(`daily-${nextNonce}`, d, 'euint64'),
        },
        eventLog: [
          {
            id: nextNonce,
            txHash,
            fn: 'configureAgent(3x externalEuint64, expiry, proof)',
            status: 'CONFIRMED',
            summary: `Encrypted policy updated: cap=${formatUSD(b)}, perTx=${formatUSD(p)}, daily=${formatUSD(d)}`,
            publicNote: 'Single batched proof encrypts all 3 spending limits',
          },
          ...prev.eventLog,
        ],
      };
    });
    setNotice({ kind: 'ok', text: 'Updated AI agent encrypted policy with batched 3-input proof.' });
  }

  function executeAgentPayment(amount: number, merchantIdx: number, memo: string) {
    if (!Number.isFinite(amount) || amount <= 0) return;

    const m = state.merchants[merchantIdx];
    const nextNonce = state.nonce + 1;
    const txHash = makeTxHash(`pay-${nextNonce}`);

    // Structural (public) guards revert just like Solidity
    if (state.paused) {
      setNotice({ kind: 'err', text: 'Reverted: VaultPaused() — Owner paused all agent payments.' });
      setState((prev) => ({
        ...prev,
        nonce: nextNonce,
        eventLog: [
          {
            id: nextNonce,
            txHash,
            fn: 'payMerchant',
            status: 'REVERTED',
            summary: 'Reverted with VaultPaused()',
            publicNote: 'Structural emergency pause (non-sensitive)',
          },
          ...prev.eventLog,
        ],
      }));
      return;
    }
    if (!state.agent.active) {
      setNotice({ kind: 'err', text: 'Reverted: AgentNotActive() — Owner revoked this agent.' });
      return;
    }
    if (state.dayOffset > state.agent.expiryDay) {
      setNotice({ kind: 'err', text: 'Reverted: AgentExpired() — Agent authorization expired.' });
      return;
    }
    if (!m.allowed) {
      setNotice({ kind: 'err', text: `Reverted: MerchantNotAllowed() — ${m.name} is not allowlisted.` });
      setState((prev) => ({
        ...prev,
        nonce: nextNonce,
        eventLog: [
          {
            id: nextNonce,
            txHash,
            fn: 'payMerchant',
            status: 'REVERTED',
            summary: `Reverted with MerchantNotAllowed() for ${m.name}`,
            publicNote: 'Public allowlist guard blocks unauthorized recipients',
          },
          ...prev.eventLog,
        ],
      }));
      return;
    }

    // Encrypted homomorphic checks (NO revert oracle!)
    const withinPerTx = amount <= state.agent.perTxLimit.clearValue;
    const withinBudget = state.agent.totalSpent.clearValue + amount <= state.agent.budgetCap.clearValue;
    const withinDaily = state.agent.dailySpent.clearValue + amount <= state.agent.dailyLimit.clearValue;
    const hasVaultFunds = amount <= state.vaultBalance.clearValue;
    const canPay = withinPerTx && withinBudget && withinDaily && hasVaultFunds;

    let reason = 'All 4 FHE checks passed (perTx, budgetCap, dailyLimit, vaultSolvency)';
    if (!withinPerTx) reason = `Silent FHE.select(false): ${formatUSD(amount)} > per-tx limit`;
    else if (!withinDaily) reason = 'Silent FHE.select(false): exceeded encrypted daily limit';
    else if (!withinBudget) reason = 'Silent FHE.select(false): exceeded encrypted lifetime budget cap';
    else if (!hasVaultFunds) reason = 'Silent FHE.select(false): insufficient encrypted vault balance';

    const actual = canPay ? amount : 0;
    const memoHash = keccak256(toHex(memo || `INV-${nextNonce}`));

    setState((prev) => {
      const receiptId = prev.receipts.length;
      const newVault = prev.vaultBalance.clearValue - actual;
      const newTotalSpent = prev.agent.totalSpent.clearValue + actual;
      const newDailySpent = prev.agent.dailySpent.clearValue + actual;

      const updatedMerchants = prev.merchants.map((item, idx) =>
        idx === merchantIdx
          ? {
              ...item,
              balance: makeHandle(`mbal-${idx}-${nextNonce}`, item.balance.clearValue + actual, 'euint64'),
            }
          : item,
      );

      return {
        ...prev,
        nonce: nextNonce,
        vaultBalance: makeHandle(`vault-${nextNonce}`, newVault, 'euint64'),
        agent: {
          ...prev.agent,
          totalSpent: makeHandle(`tspent-${nextNonce}`, newTotalSpent, 'euint64'),
          dailySpent: makeHandle(`dspent-${nextNonce}`, newDailySpent, 'euint64'),
        },
        merchants: updatedMerchants,
        receipts: [
          {
            id: receiptId,
            txHash,
            agent: prev.agentAddress,
            merchant: m.address,
            merchantName: m.name,
            memo: memo || `INV-${nextNonce}`,
            memoHash,
            timestamp: Date.now(),
            attemptedClear: amount,
            encryptedAmount: makeHandle(`rcpt-amt-${nextNonce}`, actual, 'euint64'),
            executed: makeHandle(`rcpt-exec-${nextNonce}`, canPay ? 1 : 0, 'ebool'),
            reason,
            auditorGranted: prev.auditorActive,
            globalHCU: 1890032,
          },
          ...prev.receipts,
        ],
        eventLog: [
          {
            id: nextNonce,
            txHash,
            fn: 'payMerchant(merchant, externalEuint64, proof, memoHash)',
            status: 'CONFIRMED',
            summary: canPay
              ? `Paid ${formatUSD(actual)} to ${m.name} (Receipt #${receiptId})`
              : `Zero-Revert-Oracle: tx CONFIRMED with encrypted $0 & executed=false (${reason})`,
            publicNote: 'Public sees ONLY tx CONFIRMED + ciphertext handles — cannot distinguish pass vs. silent reject!',
          },
          ...prev.eventLog,
        ],
      };
    });

    setNotice({
      kind: canPay ? 'ok' : 'warn',
      text: canPay
        ? `Payment CONFIRMED: ${formatUSD(amount)} transferred confidentially to ${m.name}.`
        : `ZERO REVERT-ORACLE DEMO: Tx CONFIRMED on-chain, but FHE.select settled $0 & executed=false (${reason}). Public observers see no revert and learn zero budget info!`,
    });
  }

  function advanceOneDay() {
    setState((prev) => {
      const nextNonce = prev.nonce + 1;
      return {
        ...prev,
        dayOffset: prev.dayOffset + 1,
        nonce: nextNonce,
        agent: {
          ...prev.agent,
          dailySpent: makeHandle(`rollover-${nextNonce}`, 0, 'euint64'),
        },
        eventLog: [
          {
            id: nextNonce,
            txHash: makeTxHash(`day-${nextNonce}`),
            fn: 'UTC Day Rollover',
            status: 'CONFIRMED',
            summary: `Advanced to Day +${prev.dayOffset + 1}; agent dailySpent reset to encrypted $0`,
            publicNote: 'Lifetime totalSpent remains preserved',
          },
          ...prev.eventLog,
        ],
      };
    });
    setNotice({ kind: 'ok', text: 'Advanced UTC day by +1; agent daily spending window rolled over to encrypted $0.' });
  }

  function runGuidedWalkthrough() {
    const fresh = createInitialDemoState();
    setState(fresh);
    setRole('agent');
    setNotice({
      kind: 'ok',
      text: 'Guided Judge Walkthrough: executing (1) $100 valid payment, (2) $180 over-limit silent rejection, and (3) selective Auditor disclosure…',
    });

    // Apply deterministic 3-step showcase synchronously so judge sees instant results
    const m0 = fresh.merchants[0];
    const r0Amt = makeHandle('walk-r0-amt', 100, 'euint64');
    const r0Exec = makeHandle('walk-r0-exec', 1, 'ebool');
    const r1Amt = makeHandle('walk-r1-amt', 0, 'euint64');
    const r1Exec = makeHandle('walk-r1-exec', 0, 'ebool');

    setState({
      ...fresh,
      nonce: 4,
      auditorActive: true,
      auditorVaultGranted: true,
      auditorAgentGranted: true,
      auditorMerchantGranted: true,
      vaultBalance: makeHandle('walk-vault', 900, 'euint64'),
      agent: {
        ...fresh.agent,
        totalSpent: makeHandle('walk-total', 100, 'euint64'),
        dailySpent: makeHandle('walk-daily', 100, 'euint64'),
      },
      merchants: fresh.merchants.map((m, idx) =>
        idx === 0 ? { ...m, balance: makeHandle('walk-m0', 100, 'euint64') } : m,
      ),
      receipts: [
        {
          id: 1,
          txHash: makeTxHash('walk-pay-over'),
          agent: fresh.agentAddress,
          merchant: m0.address,
          merchantName: m0.name,
          memo: 'API-BURST-180',
          memoHash: keccak256(toHex('API-BURST-180')),
          timestamp: Date.now(),
          attemptedClear: 180,
          encryptedAmount: r1Amt,
          executed: r1Exec,
          reason: 'Silent FHE.select(false): $180.00 cUSD > $150.00 per-tx limit',
          auditorGranted: true,
          globalHCU: 1890032,
        },
        {
          id: 0,
          txHash: makeTxHash('walk-pay-ok'),
          agent: fresh.agentAddress,
          merchant: m0.address,
          merchantName: m0.name,
          memo: 'API-INVOICE-001',
          memoHash: keccak256(toHex('API-INVOICE-001')),
          timestamp: Date.now() - 15000,
          attemptedClear: 100,
          encryptedAmount: r0Amt,
          executed: r0Exec,
          reason: 'All 4 FHE checks passed (perTx, budgetCap, dailyLimit, vaultSolvency)',
          auditorGranted: true,
          globalHCU: 1890032,
        },
      ],
      eventLog: [
        {
          id: 4,
          txHash: makeTxHash('walk-audit'),
          fn: 'setAuditor + grantAuditor*Access',
          status: 'CONFIRMED',
          summary: 'Owner appointed Auditor and granted selective ACL on vault, agent, merchant & receipts',
          publicNote: 'Only Auditor + authorized parties can decrypt; Public still sees ciphertexts',
        },
        {
          id: 3,
          txHash: makeTxHash('walk-pay-over'),
          fn: 'payMerchant(OpenAI, enc($180))',
          status: 'CONFIRMED',
          summary: 'Zero-Revert-Oracle: $180 > $150 per-tx limit -> CONFIRMED with encrypted $0 & executed=false',
          publicNote: 'Indistinguishable on-chain from Receipt #0!',
        },
        {
          id: 2,
          txHash: makeTxHash('walk-pay-ok'),
          fn: 'payMerchant(OpenAI, enc($100))',
          status: 'CONFIRMED',
          summary: 'Paid $100.00 cUSD confidentially to OpenAI API Gateway (globalHCU=1,890,032)',
          publicNote: 'Amount & executed boolean stored as ciphertext handles',
        },
        ...fresh.eventLog,
      ],
    });
  }

  async function handleConnectWallet() {
    setTestnetErr('');
    try {
      const res = await connectInjectedWallet();
      setWalletAddr(res.account);
      setWalletChainId(res.chainId);
    } catch (e) {
      setTestnetErr(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleReadLiveContract() {
    setTestnetErr('');
    setLoadingLive(true);
    try {
      const snap = await readLiveBscTestnetVault(contractInput.trim());
      setLiveSnapshot(snap);
    } catch (e) {
      setTestnetErr(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingLive(false);
    }
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-icon">
            <Shield size={22} />
          </div>
          <div>
            <h1>AgentVault Pay</h1>
            <p>Confidential AI-Agent Spending Vault &amp; Zero-Revert-Oracle Payment Router</p>
          </div>
        </div>

        <div className="badges">
          <span className="badge bnb">BNB Smart Chain Testnet (97)</span>
          <span className="badge zama">Zama FHEVM v0.14</span>
          <span className="badge green">HCU: 1.89M / tx</span>
          <div className="mode-switch">
            <button className={`mode-btn ${mode === 'demo' ? 'active' : ''}`} onClick={() => setMode('demo')}>
              <Play size={14} /> Interactive FHE Demo
            </button>
            <button className={`mode-btn ${mode === 'testnet' ? 'active' : ''}`} onClick={() => setMode('testnet')}>
              <Wallet size={14} /> BSC Testnet Wallet
            </button>
          </div>
        </div>
      </header>

      {mode === 'demo' ? (
        <>
          <div className="hero-strip">
            <span>
              <strong>Judge Quickstart:</strong> Budgets, per-tx limits, daily limits, and payment outcomes stay{' '}
              <strong>encrypted end-to-end</strong>. Compare any authorized role on the left against the{' '}
              <strong>Public Chain Observer</strong> on the right.
            </span>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn primary" onClick={runGuidedWalkthrough}>
                <Play size={14} /> Run 1-Click Judge Walkthrough
              </button>
              <button
                className="btn"
                onClick={() => {
                  setState(createInitialDemoState());
                  setNotice({ kind: 'ok', text: 'Reset demo state to fresh vault ($1,000 cUSD).' });
                }}
              >
                <RotateCcw size={14} /> Reset
              </button>
            </div>
          </div>

          {notice && (
            <div className={`toast ${notice.kind}`}>
              {notice.text}
            </div>
          )}

          <nav className="role-tabs">
            <button className={`role-tab ${role === 'owner' ? 'active' : ''}`} onClick={() => setRole('owner')}>
              <Shield size={16} /> 1. Vault Owner
            </button>
            <button className={`role-tab ${role === 'agent' ? 'active' : ''}`} onClick={() => setRole('agent')}>
              <Bot size={16} /> 2. AI Agent
            </button>
            <button
              className={`role-tab ${role === 'merchant_auditor' ? 'active' : ''}`}
              onClick={() => setRole('merchant_auditor')}
            >
              <FileSearch size={16} /> 3. Merchant &amp; Auditor
            </button>
            <button className={`role-tab ${role === 'observer' ? 'active' : ''}`} onClick={() => setRole('observer')}>
              <EyeOff size={16} /> 4. Public Chain Observer (Full)
            </button>
          </nav>

          <div className="workspace-grid">
            {/* LEFT: Authorized Role Workbench */}
            <div>
              {role === 'owner' && (
                <>
                  <section className="card">
                    <div className="card-header">
                      <h2 className="card-title">
                        <Shield size={18} color="#f0b90b" /> Vault Owner Treasury ({shortHex(state.ownerAddress)})
                      </h2>
                      <span className={`badge ${state.paused ? 'red' : 'green'}`}>
                        {state.paused ? 'PAUSED' : 'ACTIVE'}
                      </span>
                    </div>

                    <div className="stat-grid">
                      <div className="stat-box">
                        <div className="stat-label">Vault Balance (Owner Decrypted)</div>
                        <div className="stat-value">{formatUSD(state.vaultBalance.clearValue)}</div>
                        <div className="stat-handle">{shortHex(state.vaultBalance.handle, 14, 8)}</div>
                      </div>
                      <div className="stat-box">
                        <div className="stat-label">Agent Total Spent / Cap</div>
                        <div className="stat-value">
                          {formatUSD(state.agent.totalSpent.clearValue)} / {formatUSD(state.agent.budgetCap.clearValue)}
                        </div>
                        <div className="stat-handle">{shortHex(state.agent.totalSpent.handle, 14, 8)}</div>
                      </div>
                      <div className="stat-box">
                        <div className="stat-label">UTC Day Window</div>
                        <div className="stat-value">
                          Day +{state.dayOffset} (Exp: Day +{state.agent.expiryDay})
                        </div>
                        <div className="stat-handle">Daily: {formatUSD(state.agent.dailySpent.clearValue)}</div>
                      </div>
                    </div>

                    <div className="form-row">
                      <div className="field">
                        <label>Deposit Confidential (cUSD)</label>
                        <input
                          type="number"
                          value={depositAmt}
                          onChange={(e) => setDepositAmt(e.target.value)}
                          min="1"
                        />
                      </div>
                      <button className="btn primary" onClick={() => depositConfidential(Number(depositAmt))}>
                        Deposit Encrypted
                      </button>

                      <div className="field">
                        <label>Withdraw Confidential (cUSD)</label>
                        <input
                          type="number"
                          value={withdrawAmt}
                          onChange={(e) => setWithdrawAmt(e.target.value)}
                          min="1"
                        />
                      </div>
                      <button className="btn" onClick={() => withdrawVaultConfidential(Number(withdrawAmt))}>
                        Withdraw (FHE.select)
                      </button>
                    </div>
                  </section>

                  <section className="card">
                    <div className="card-header">
                      <h2 className="card-title">
                        <Lock size={18} color="#22d3ee" /> Configure AI Agent Encrypted Policy
                      </h2>
                      <span className="muted mono">{shortHex(state.agentAddress)}</span>
                    </div>
                    <div className="form-row">
                      <div className="field">
                        <label>Lifetime Budget Cap ($)</label>
                        <input type="number" value={cfgBudget} onChange={(e) => setCfgBudget(e.target.value)} />
                      </div>
                      <div className="field">
                        <label>Per-Tx Limit ($)</label>
                        <input type="number" value={cfgPerTx} onChange={(e) => setCfgPerTx(e.target.value)} />
                      </div>
                      <div className="field">
                        <label>Daily Limit ($)</label>
                        <input type="number" value={cfgDaily} onChange={(e) => setCfgDaily(e.target.value)} />
                      </div>
                      <div className="field">
                        <label>Expiry (+Days)</label>
                        <input type="number" value={cfgExpiryDays} onChange={(e) => setCfgExpiryDays(e.target.value)} />
                      </div>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      <button className="btn cyan" onClick={configureAgentPolicy}>
                        <Lock size={14} /> Encrypt &amp; Save Policy (1 Batched Proof)
                      </button>
                      <button
                        className={`btn ${state.paused ? 'primary' : 'danger'}`}
                        onClick={() =>
                          setState((p) => ({
                            ...p,
                            paused: !p.paused,
                          }))
                        }
                      >
                        {state.paused ? <PlayCircle size={14} /> : <PauseCircle size={14} />}
                        {state.paused ? 'Unpause Vault' : 'Emergency Pause'}
                      </button>
                      <button
                        className="btn"
                        onClick={() =>
                          setState((p) => ({
                            ...p,
                            agent: { ...p.agent, active: !p.agent.active },
                          }))
                        }
                      >
                        {state.agent.active ? 'Revoke Agent' : 'Reactivate Agent'}
                      </button>
                      <button
                        className="btn"
                        onClick={() => {
                          setState((p) => ({
                            ...p,
                            agent: {
                              ...p.agent,
                              totalSpent: makeHandle(`reset-t-${p.nonce + 1}`, 0, 'euint64'),
                              dailySpent: makeHandle(`reset-d-${p.nonce + 1}`, 0, 'euint64'),
                            },
                          }));
                          setNotice({ kind: 'ok', text: 'Reset agent encrypted spent counters to $0.' });
                        }}
                      >
                        Reset Spent
                      </button>
                    </div>
                  </section>

                  <section className="card">
                    <div className="card-header">
                      <h2 className="card-title">
                        <Building2 size={18} color="#10b981" /> Merchant Allowlist &amp; Compliance Auditor ACL
                      </h2>
                    </div>
                    <table className="table" style={{ marginBottom: 14 }}>
                      <thead>
                        <tr>
                          <th>Merchant</th>
                          <th>Category</th>
                          <th>Status</th>
                          <th>Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {state.merchants.map((m, idx) => (
                          <tr key={m.address}>
                            <td>
                              <strong>{m.name}</strong>
                              <div className="muted mono">{shortHex(m.address)}</div>
                            </td>
                            <td>{m.category}</td>
                            <td>
                              <span className={`badge ${m.allowed ? 'green' : 'red'}`}>
                                {m.allowed ? 'ALLOWED' : 'BLOCKED'}
                              </span>
                            </td>
                            <td>
                              <button
                                className="btn sm"
                                onClick={() =>
                                  setState((p) => ({
                                    ...p,
                                    merchants: p.merchants.map((item, i) =>
                                      i === idx ? { ...item, allowed: !item.allowed } : item,
                                    ),
                                  }))
                                }
                              >
                                {m.allowed ? 'Remove' : 'Allowlist'}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>

                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                      <span className="muted">
                        Auditor ({shortHex(state.auditorAddress)}):{' '}
                        <strong>{state.auditorActive ? 'Appointed' : 'Not Appointed'}</strong>
                      </span>
                      <button
                        className="btn sm cyan"
                        onClick={() => {
                          setState((p) => ({
                            ...p,
                            auditorActive: !p.auditorActive,
                            auditorVaultGranted: !p.auditorActive,
                          }));
                        }}
                      >
                        {state.auditorActive ? 'Clear Auditor' : 'Appoint Auditor (Vault ACL)'}
                      </button>
                      <button
                        className="btn sm"
                        disabled={!state.auditorActive}
                        onClick={() =>
                          setState((p) => ({
                            ...p,
                            auditorAgentGranted: true,
                            auditorMerchantGranted: true,
                            receipts: p.receipts.map((r) => ({ ...r, auditorGranted: true })),
                          }))
                        }
                      >
                        Grant Full Retroactive ACL (Agent + Receipts + Merchants)
                      </button>
                    </div>
                  </section>
                </>
              )}

              {role === 'agent' && (
                <>
                  <section className="card">
                    <div className="card-header">
                      <h2 className="card-title">
                        <Bot size={18} color="#22d3ee" /> Autonomous AI Agent Wallet ({shortHex(state.agentAddress)})
                      </h2>
                      <span className={`badge ${state.agent.active ? 'green' : 'red'}`}>
                        {state.agent.active ? 'AUTHORIZED' : 'REVOKED'}
                      </span>
                    </div>

                    <div className="stat-grid">
                      <div className="stat-box">
                        <div className="stat-label">Encrypted Per-Tx Limit</div>
                        <div className="stat-value">{formatUSD(state.agent.perTxLimit.clearValue)}</div>
                        <div className="stat-handle">{shortHex(state.agent.perTxLimit.handle, 12, 6)}</div>
                      </div>
                      <div className="stat-box">
                        <div className="stat-label">Daily Spent / Limit</div>
                        <div className="stat-value">
                          {formatUSD(state.agent.dailySpent.clearValue)} / {formatUSD(state.agent.dailyLimit.clearValue)}
                        </div>
                        <div className="stat-handle">UTC Day +{state.dayOffset}</div>
                      </div>
                      <div className="stat-box">
                        <div className="stat-label">Total Spent / Budget Cap</div>
                        <div className="stat-value">
                          {formatUSD(state.agent.totalSpent.clearValue)} / {formatUSD(state.agent.budgetCap.clearValue)}
                        </div>
                        <div className="stat-handle">{shortHex(state.agent.budgetCap.handle, 12, 6)}</div>
                      </div>
                    </div>

                    <div className="form-row">
                      <div className="field">
                        <label>Merchant</label>
                        <select
                          value={selectedMerchantIdx}
                          onChange={(e) => setSelectedMerchantIdx(Number(e.target.value))}
                        >
                          {state.merchants.map((m, idx) => (
                            <option key={m.address} value={idx}>
                              {m.name} ({m.allowed ? 'Allowed' : 'Blocked'})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="field">
                        <label>Encrypted Amount (cUSD)</label>
                        <input type="number" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} min="1" />
                      </div>
                      <div className="field">
                        <label>Invoice Memo (hashed on-chain)</label>
                        <input value={payMemo} onChange={(e) => setPayMemo(e.target.value)} />
                      </div>
                    </div>

                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      <button
                        className="btn primary"
                        onClick={() => executeAgentPayment(Number(payAmount), selectedMerchantIdx, payMemo)}
                      >
                        <Lock size={14} /> Submit Confidential Payment
                      </button>
                      <button
                        className="btn cyan"
                        onClick={() => executeAgentPayment(100, 0, 'API-OK-100')}
                      >
                        Test $100 (Valid)
                      </button>
                      <button
                        className="btn danger"
                        onClick={() => executeAgentPayment(180, 0, 'OVER-PERTX-180')}
                      >
                        <AlertTriangle size={14} /> Test $180 (Over Per-Tx → Silent $0)
                      </button>
                      <button className="btn" onClick={() => executeAgentPayment(50, 2, 'UNLISTED-VENDOR')}>
                        Test Blocked Vendor (Revert)
                      </button>
                      <button className="btn" onClick={advanceOneDay}>
                        <Clock size={14} /> Advance +1 UTC Day
                      </button>
                    </div>
                  </section>

                  <section className="card">
                    <div className="card-header">
                      <h2 className="card-title">Agent Decrypted Payment Receipts ({state.receipts.length})</h2>
                    </div>
                    {state.receipts.length === 0 ? (
                      <p className="muted">No payments submitted yet. Click a test button above or Run 1-Click Judge Walkthrough.</p>
                    ) : (
                      <table className="table">
                        <thead>
                          <tr>
                            <th>#</th>
                            <th>Merchant</th>
                            <th>Attempted</th>
                            <th>Settled (FHE)</th>
                            <th>Executed (ebool)</th>
                            <th>Outcome Note</th>
                          </tr>
                        </thead>
                        <tbody>
                          {state.receipts.map((r) => (
                            <tr key={r.id}>
                              <td>#{r.id}</td>
                              <td>{r.merchantName}</td>
                              <td>{formatUSD(r.attemptedClear)}</td>
                              <td>
                                <strong>{formatUSD(r.encryptedAmount.clearValue)}</strong>
                              </td>
                              <td>
                                {r.executed.clearValue === 1 ? (
                                  <span className="badge green">
                                    <CheckCircle2 size={12} /> true
                                  </span>
                                ) : (
                                  <span className="badge red">
                                    <XCircle size={12} /> false (silent)
                                  </span>
                                )}
                              </td>
                              <td className="muted">{r.reason}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </section>
                </>
              )}

              {role === 'merchant_auditor' && (
                <>
                  <section className="card">
                    <div className="card-header">
                      <h2 className="card-title">
                        <Building2 size={18} color="#10b981" /> Merchant View: {state.merchants[0].name}
                      </h2>
                      <span className="muted mono">{shortHex(state.merchants[0].address)}</span>
                    </div>

                    <div className="stat-grid">
                      <div className="stat-box">
                        <div className="stat-label">Own Receivable Balance (ACL Allowed)</div>
                        <div className="stat-value">{formatUSD(state.merchants[0].balance.clearValue)}</div>
                        <div className="stat-handle">{shortHex(state.merchants[0].balance.handle, 12, 6)}</div>
                      </div>
                      <div className="stat-box">
                        <div className="stat-label">Vault Balance (Merchant Probe)</div>
                        <div style={{ marginTop: 6 }}>
                          <span className="denied-pill">
                            <Lock size={12} /> ACL DENIED
                          </span>
                        </div>
                        <div className="stat-handle">{shortHex(state.vaultBalance.handle, 12, 6)}</div>
                      </div>
                      <div className="stat-box">
                        <div className="stat-label">Agent Budget Cap (Merchant Probe)</div>
                        <div style={{ marginTop: 6 }}>
                          <span className="denied-pill">
                            <Lock size={12} /> ACL DENIED
                          </span>
                        </div>
                        <div className="stat-handle">{shortHex(state.agent.budgetCap.handle, 12, 6)}</div>
                      </div>
                    </div>

                    <div className="form-row">
                      <div className="field">
                        <label>Merchant Confidential Withdrawal (cUSD)</label>
                        <input
                          type="number"
                          value={merchantWithdrawAmt}
                          onChange={(e) => setMerchantWithdrawAmt(e.target.value)}
                          min="1"
                        />
                      </div>
                      <button
                        className="btn primary"
                        onClick={() => {
                          const amt = Number(merchantWithdrawAmt);
                          if (!Number.isFinite(amt) || amt <= 0) return;
                          setState((p) => {
                            const cur = p.merchants[0].balance.clearValue;
                            const actual = amt <= cur ? amt : 0;
                            const nextNonce = p.nonce + 1;
                            return {
                              ...p,
                              nonce: nextNonce,
                              merchants: p.merchants.map((m, i) =>
                                i === 0
                                  ? { ...m, balance: makeHandle(`mwd-${nextNonce}`, cur - actual, 'euint64') }
                                  : m,
                              ),
                            };
                          });
                          setNotice({
                            kind: 'ok',
                            text: `Merchant submitted underflow-safe withdrawal of ${formatUSD(Number(merchantWithdrawAmt))}.`,
                          });
                        }}
                      >
                        Withdraw Confidentially
                      </button>
                    </div>
                  </section>

                  <section className="card">
                    <div className="card-header">
                      <h2 className="card-title">
                        <FileSearch size={18} color="#22d3ee" /> Compliance Auditor View ({shortHex(state.auditorAddress)})
                      </h2>
                      <span className={`badge ${state.auditorActive ? 'green' : 'red'}`}>
                        {state.auditorActive ? 'APPOINTED' : 'NOT APPOINTED'}
                      </span>
                    </div>

                    <div className="stat-grid">
                      <div className="stat-box">
                        <div className="stat-label">Vault Balance</div>
                        {state.auditorVaultGranted ? (
                          <div className="stat-value">
                            <Unlock size={14} color="#10b981" /> {formatUSD(state.vaultBalance.clearValue)}
                          </div>
                        ) : (
                          <span className="denied-pill">
                            <Lock size={12} /> ACL DENIED
                          </span>
                        )}
                      </div>
                      <div className="stat-box">
                        <div className="stat-label">Agent Budget Cap</div>
                        {state.auditorAgentGranted ? (
                          <div className="stat-value">
                            <Unlock size={14} color="#10b981" /> {formatUSD(state.agent.budgetCap.clearValue)}
                          </div>
                        ) : (
                          <span className="denied-pill">
                            <Lock size={12} /> ACL DENIED
                          </span>
                        )}
                      </div>
                      <div className="stat-box">
                        <div className="stat-label">Merchant #0 Balance</div>
                        {state.auditorMerchantGranted ? (
                          <div className="stat-value">
                            <Unlock size={14} color="#10b981" /> {formatUSD(state.merchants[0].balance.clearValue)}
                          </div>
                        ) : (
                          <span className="denied-pill">
                            <Lock size={12} /> ACL DENIED
                          </span>
                        )}
                      </div>
                    </div>

                    <table className="table">
                      <thead>
                        <tr>
                          <th>Receipt</th>
                          <th>Merchant</th>
                          <th>Auditor Decrypted Amount</th>
                          <th>Executed</th>
                          <th>Selective ACL</th>
                        </tr>
                      </thead>
                      <tbody>
                        {state.receipts.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="muted">
                              No receipts yet.
                            </td>
                          </tr>
                        ) : (
                          state.receipts.map((r) => (
                            <tr key={r.id}>
                              <td>#{r.id}</td>
                              <td>{r.merchantName}</td>
                              <td>
                                {r.auditorGranted ? (
                                  <strong>{formatUSD(r.encryptedAmount.clearValue)}</strong>
                                ) : (
                                  <span className="denied-pill">
                                    <Lock size={11} /> {shortHex(r.encryptedAmount.handle, 10, 4)}
                                  </span>
                                )}
                              </td>
                              <td>
                                {r.auditorGranted ? (
                                  r.executed.clearValue === 1 ? 'true' : 'false'
                                ) : (
                                  <span className="denied-pill">ACL DENIED</span>
                                )}
                              </td>
                              <td>
                                {!r.auditorGranted ? (
                                  <button
                                    className="btn sm cyan"
                                    onClick={() =>
                                      setState((p) => ({
                                        ...p,
                                        auditorActive: true,
                                        receipts: p.receipts.map((item) =>
                                          item.id === r.id ? { ...item, auditorGranted: true } : item,
                                        ),
                                      }))
                                    }
                                  >
                                    Grant Receipt #{r.id} ACL
                                  </button>
                                ) : (
                                  <span className="badge green">Disclosed</span>
                                )}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </section>
                </>
              )}

              {role === 'observer' && (
                <section className="card observer-panel">
                  <div className="card-header">
                    <h2 className="card-title">
                      <EyeOff size={18} color="#22d3ee" /> Public Chain Observer — Zero-Knowledge of Amounts &amp; Outcomes
                    </h2>
                  </div>
                  <p className="muted" style={{ marginTop: 0 }}>
                    Any unprivileged observer querying BscScan or an RPC node sees ONLY 32-byte Zama FHEVM ciphertext
                    handles. Even failed over-limit payments emit the exact same <code>ConfidentialPaymentSubmitted</code>{' '}
                    event with a confirmed transaction status — completely eliminating revert-oracle leakage.
                  </p>
                  <table className="table">
                    <thead>
                      <tr>
                        <th>State / Receipt</th>
                        <th>On-Chain Ciphertext Handle</th>
                        <th>Public Decrypt Attempt</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td>_vaultBalance</td>
                        <td className="mono">{state.vaultBalance.handle}</td>
                        <td>
                          <span className="denied-pill">
                            <Lock size={11} /> ACL DENIED
                          </span>
                        </td>
                      </tr>
                      <tr>
                        <td>agent.budgetCap</td>
                        <td className="mono">{state.agent.budgetCap.handle}</td>
                        <td>
                          <span className="denied-pill">
                            <Lock size={11} /> ACL DENIED
                          </span>
                        </td>
                      </tr>
                      <tr>
                        <td>agent.perTxLimit</td>
                        <td className="mono">{state.agent.perTxLimit.handle}</td>
                        <td>
                          <span className="denied-pill">
                            <Lock size={11} /> ACL DENIED
                          </span>
                        </td>
                      </tr>
                      <tr>
                        <td>agent.totalSpent</td>
                        <td className="mono">{state.agent.totalSpent.handle}</td>
                        <td>
                          <span className="denied-pill">
                            <Lock size={11} /> ACL DENIED
                          </span>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </section>
              )}
            </div>

            {/* RIGHT: Always-On Live Public Chain Observer Panel */}
            <aside className="card observer-panel">
              <div className="card-header">
                <h2 className="card-title">
                  <Eye size={17} color="#22d3ee" /> Live Public On-Chain View (BscScan)
                </h2>
                <span className="badge zama">Ciphertext Only</span>
              </div>

              <div className="stat-grid" style={{ gridTemplateColumns: '1fr' }}>
                <div className="stat-box">
                  <div className="stat-label">_vaultBalance (euint64)</div>
                  <div className="cipher-pill">
                    <Lock size={12} /> {shortHex(state.vaultBalance.handle, 18, 10)}
                  </div>
                </div>
                <div className="stat-box">
                  <div className="stat-label">agent.budgetCap / perTxLimit / totalSpent</div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginTop: 4 }}>
                    <span className="cipher-pill">cap: {shortHex(state.agent.budgetCap.handle, 14, 8)}</span>
                    <span className="cipher-pill">tx: {shortHex(state.agent.perTxLimit.handle, 14, 8)}</span>
                    <span className="cipher-pill">spent: {shortHex(state.agent.totalSpent.handle, 14, 8)}</span>
                  </div>
                </div>
              </div>

              <h3 style={{ fontSize: '0.84rem', margin: '14px 0 8px', color: '#8fa3c7' }}>
                Emitted Confidential Receipts ({state.receipts.length})
              </h3>
              {state.receipts.length === 0 ? (
                <p className="muted">Submit a payment as AI Agent to see ciphertext-only receipts appear here.</p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 14 }}>
                  {state.receipts.slice(0, 5).map((r) => (
                    <div key={r.id} className="stat-box">
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                        <strong style={{ fontSize: '0.8rem' }}>Receipt #{r.id} → {r.merchantName}</strong>
                        <span className="badge green">TX CONFIRMED</span>
                      </div>
                      <div className="muted mono" style={{ fontSize: '0.7rem' }}>
                        amount: {shortHex(r.encryptedAmount.handle, 14, 8)}
                      </div>
                      <div className="muted mono" style={{ fontSize: '0.7rem' }}>
                        executed: {shortHex(r.executed.handle, 14, 8)} (ebool)
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <h3 style={{ fontSize: '0.84rem', margin: '14px 0 8px', color: '#8fa3c7' }}>
                Recent Transaction Feed
              </h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {state.eventLog.slice(0, 5).map((ev) => (
                  <div key={ev.id} className="stat-box" style={{ padding: 10 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                      <span className="mono" style={{ fontSize: '0.73rem', color: '#e8eefc' }}>
                        {ev.fn}
                      </span>
                      <span className={`badge ${ev.status === 'CONFIRMED' ? 'green' : 'red'}`}>{ev.status}</span>
                    </div>
                    <div className="muted" style={{ fontSize: '0.74rem', marginTop: 4 }}>
                      {ev.publicNote}
                    </div>
                  </div>
                ))}
              </div>
            </aside>
          </div>
        </>
      ) : (
        /* BSC TESTNET WALLET MODE */
        <section className="card">
          <div className="card-header">
            <h2 className="card-title">
              <Wallet size={18} color="#f0b90b" /> Live BNB Smart Chain Testnet (Chain ID 97) Connector
            </h2>
            <button className="btn primary" onClick={handleConnectWallet}>
              <Wallet size={14} /> {walletAddr ? `Connected: ${shortHex(walletAddr)}` : 'Connect MetaMask / EVM Wallet'}
            </button>
          </div>

          <p className="muted">
            Wired directly to the compiled <code>AgentVaultPay</code> ABI and Zama FHEVM BSC Testnet coprocessor stack.
            Pre-filled with our live BSC Testnet <code>AgentVaultPay</code> deployment{' '}
            <a
              href={`https://testnet.bscscan.com/address/${DEPLOYED_BSC_TESTNET_VAULT}`}
              target="_blank"
              rel="noreferrer"
              className="mono"
            >
              {DEPLOYED_BSC_TESTNET_VAULT}
            </a>{' '}
            — click <strong>Inspect Live Contract</strong> to read the real on-chain owner, auditor, and encrypted
            vault-balance ciphertext handle.
          </p>

          <div className="stat-grid">
            <div className="stat-box">
              <div className="stat-label">Zama BSC Testnet ACL</div>
              <div className="stat-handle">{ZAMA_BSC_TESTNET_CONTRACTS.ACL}</div>
            </div>
            <div className="stat-box">
              <div className="stat-label">Zama BSC Testnet Coprocessor</div>
              <div className="stat-handle">{ZAMA_BSC_TESTNET_CONTRACTS.Coprocessor}</div>
            </div>
            <div className="stat-box">
              <div className="stat-label">Zama BSC Testnet KMS Verifier</div>
              <div className="stat-handle">{ZAMA_BSC_TESTNET_CONTRACTS.KMSVerifier}</div>
            </div>
          </div>

          <div className="form-row">
            <div className="field">
              <label>Deployed AgentVaultPay Address (BSC Testnet, chainId 97)</label>
              <input
                placeholder="0x..."
                value={contractInput}
                onChange={(e) => setContractInput(e.target.value)}
              />
            </div>
            <button className="btn cyan" onClick={handleReadLiveContract} disabled={loadingLive}>
              {loadingLive ? 'Reading BSC Testnet…' : 'Inspect Live Contract'}
            </button>
          </div>

          {walletChainId !== null && (
            <p className="muted">
              Connected wallet: <span className="mono">{walletAddr}</span> on chainId <strong>{walletChainId}</strong>
            </p>
          )}
          {testnetErr && <div className="toast err">{testnetErr}</div>}

          {liveSnapshot && (
            <div className="stat-grid" style={{ marginTop: 14 }}>
              <div className="stat-box">
                <div className="stat-label">Owner</div>
                <div className="stat-handle">{liveSnapshot.owner}</div>
              </div>
              <div className="stat-box">
                <div className="stat-label">Auditor</div>
                <div className="stat-handle">{liveSnapshot.auditor}</div>
              </div>
              <div className="stat-box">
                <div className="stat-label">Paused / Receipts</div>
                <div className="stat-value">
                  {liveSnapshot.paused ? 'PAUSED' : 'ACTIVE'} · {liveSnapshot.receiptCount.toString()} receipts
                </div>
              </div>
              <div className="stat-box">
                <div className="stat-label">On-Chain _vaultBalance Handle</div>
                <div className="stat-handle">{liveSnapshot.vaultBalanceHandle}</div>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
