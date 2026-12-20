import { buildModule } from '@nomicfoundation/hardhat-ignition/modules';
import { zeroAddress } from 'viem';

export default buildModule('AgentVaultPayModule', (m) => {
  const initialOwner = m.getAccount(0);
  const initialAuditor = m.getParameter('initialAuditor', zeroAddress);

  const agentVaultPay = m.contract('AgentVaultPay', [initialOwner, initialAuditor]);
  return { agentVaultPay };
});
