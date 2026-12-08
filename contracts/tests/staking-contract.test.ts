import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  ContractDecoder,
  EdrContext,
  L1_CHAIN_TYPE,
  L1Hardfork,
  l1GenesisState,
  l1HardforkToString,
  l1ProviderFactory,
  MineOrdering,
} from '@nomicfoundation/edr';
import {
  createPublicClient,
  createWalletClient,
  custom,
  getAddress,
  parseEther,
  parseUnits,
  toFunctionSelector,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { beforeAll, describe, expect, it } from 'vitest';
import { compileContracts } from '../scripts/compile.mjs';

const require = createRequire(import.meta.url);
const solc = require('solc');
const {
  verifyPoolContractCompatibility,
  readLivePoolAndUserStats,
} = require(path.resolve(process.cwd(), '../apps/api/dist/modules/web3/staking-contract-adapter.service.js'));

const OWNER_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const STAKER_KEY = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';

let artifacts: Record<string, { abi: any[]; bytecode: `0x${string}`; deployedBytecode: `0x${string}` }>;

function compileReentrantTestToken(): { abi: any[]; bytecode: `0x${string}` } {
  const source = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
interface IStakingTarget {
    function claimRewards() external;
    function unstake(uint256 amount) external;
}
contract MaliciousReentrantRewardToken {
    string public name = "ReentrantReward";
    string public symbol = "REENT";
    uint8 public decimals = 18;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    address public attackTarget;
    bool public attackArmed;

    constructor(uint256 initialSupply) {
        balanceOf[msg.sender] = initialSupply;
    }
    function armAttack(address target, bool armed) external {
        attackTarget = target;
        attackArmed = armed;
    }
    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }
    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        require(allowance[from][msg.sender] >= amount, "allowance");
        require(balanceOf[from] >= amount, "balance");
        allowance[from][msg.sender] -= amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        return true;
    }
    function transfer(address to, uint256 amount) external returns (bool) {
        require(balanceOf[msg.sender] >= amount, "balance");
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        if (attackArmed && msg.sender == attackTarget) {
            IStakingTarget(attackTarget).claimRewards();
        }
        return true;
    }
}`;
  const input = {
    language: 'Solidity',
    sources: { 'MaliciousReentrantRewardToken.sol': { content: source } },
    settings: { outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } },
  };
  const out = JSON.parse(solc.compile(JSON.stringify(input)));
  const c = out.contracts['MaliciousReentrantRewardToken.sol'].MaliciousReentrantRewardToken;
  return { abi: c.abi, bytecode: `0x${c.evm.bytecode.object}` };
}

async function createLocalSepoliaEvm() {
  const ctx = new EdrContext();
  await ctx.registerProviderFactory(L1_CHAIN_TYPE, l1ProviderFactory());

  const owner = privateKeyToAccount(OWNER_KEY);
  const staker = privateKeyToAccount(STAKER_KEY);
  const hexToBytes = (hex: string) =>
    Uint8Array.from(Buffer.from(hex.replace(/^0x/, ''), 'hex'));

  const provider = await ctx.createProvider(
    L1_CHAIN_TYPE,
    {
      allowBlocksWithSameTimestamp: true,
      allowUnlimitedContractSize: false,
      bailOnCallFailure: false,
      bailOnTransactionFailure: false,
      chainId: BigInt(sepolia.id),
      coinbase: new Uint8Array(20),
      genesisState: [
        ...l1GenesisState(L1Hardfork.Cancun),
        { address: hexToBytes(owner.address), balance: parseEther('100') },
        { address: hexToBytes(staker.address), balance: parseEther('100') },
      ],
      hardfork: l1HardforkToString(L1Hardfork.Cancun),
      initialBaseFeePerGas: 1_000_000_000n,
      minGasPrice: 0n,
      mining: {
        autoMine: true,
        memPool: { order: MineOrdering.Fifo },
      },
      network: {
        genesisBlockGasLimit: 30_000_000n,
      },
      networkId: BigInt(sepolia.id),
      observability: {},
      ownedAccounts: [OWNER_KEY, STAKER_KEY],
      precompileOverrides: [],
    },
    { enable: false, decodeConsoleLogInputsCallback: () => [], printLineCallback: () => {} },
    { subscriptionCallback: () => {} },
    new ContractDecoder()
  );

  let reqId = 1;
  const eip1193 = {
    async request({ method, params = [] }: { method: string; params?: unknown[] }) {
      const res = await provider.handleRequest(
        JSON.stringify({ jsonrpc: '2.0', id: reqId++, method, params })
      );
      const payload = typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
      if (payload?.error) {
        throw new Error(payload.error.message || 'EVM RPC error');
      }
      return payload?.result;
    },
  };

  const transport = custom(eip1193);
  const publicClient = createPublicClient({ chain: sepolia, transport, pollingInterval: 10 });
  const ownerWallet = createWalletClient({ account: owner, chain: sepolia, transport, pollingInterval: 10 });
  const stakerWallet = createWalletClient({ account: staker, chain: sepolia, transport, pollingInterval: 10 });

  async function startRpcBridge(): Promise<{ rpcUrl: string; close: () => Promise<void> }> {
    const server = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const ch of req) chunks.push(ch as Buffer);
      const bodyStr = Buffer.concat(chunks).toString('utf8');
      const parsed = JSON.parse(bodyStr);
      let outPayload: unknown;
      if (Array.isArray(parsed)) {
        outPayload = await Promise.all(
          parsed.map(async (item) => {
            const rpcRes = await provider.handleRequest(JSON.stringify(item));
            return typeof rpcRes.data === 'string' ? JSON.parse(rpcRes.data) : rpcRes.data;
          })
        );
      } else {
        const rpcRes = await provider.handleRequest(bodyStr);
        outPayload = typeof rpcRes.data === 'string' ? JSON.parse(rpcRes.data) : rpcRes.data;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(outPayload));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const addr = server.address() as { port: number };
    return {
      rpcUrl: `http://127.0.0.1:${addr.port}`,
      close: () => new Promise<void>((r) => server.close(() => r())),
    };
  }

  return { eip1193, publicClient, ownerWallet, stakerWallet, owner, staker, startRpcBridge };
}

describe('MyloraTestnet Contracts — Compilation, Unit, Reentrancy & Adapter Compatibility Suite', () => {
  beforeAll(() => {
    artifacts = compileContracts();
  });

  it('compiles cleanly and embeds every required MyloraStake adapter function selector', () => {
    const deployedHex = artifacts.MyloraTestnetStaking.deployedBytecode.toLowerCase();
    const requiredSignatures = [
      'function stake(uint256)',
      'function unstake(uint256)',
      'function withdraw(uint256)',
      'function claimRewards()',
      'function getReward()',
      'function balanceOf(address)',
      'function earned(address)',
      'function totalSupply()',
      'function stakingToken()',
      'function rewardsToken()',
      'function lockDuration()',
      'function unlockTime(address)',
      'function stakingStartTime(address)',
      'function minStake()',
      'function paused()',
    ];
    for (const sig of requiredSignatures) {
      const sel = toFunctionSelector(sig).slice(2).toLowerCase();
      const matched =
        deployedHex.includes(sel) || (sel.startsWith('00') && deployedHex.includes(`62${sel.slice(2)}`));
      expect(matched).toBe(true);
    }
  });

  it(
    'supports configurable decimals, controlled minting caps, and Ownable2Step transfers on MyloraTestnetToken',
    async () => {
      const { publicClient, ownerWallet, stakerWallet, owner, staker } = await createLocalSepoliaEvm();
      const tokenArt = artifacts.MyloraTestnetToken;

      const deployHash = await ownerWallet.deployContract({
        abi: tokenArt.abi,
        bytecode: tokenArt.bytecode,
        args: ['Mylora USD Test', 'MUSD', 6, parseUnits('50000', 6)],
      });
      const receipt = await publicClient.waitForTransactionReceipt({ hash: deployHash });
      const tokenAddr = getAddress(receipt.contractAddress!);

      expect(await publicClient.readContract({ address: tokenAddr, abi: tokenArt.abi, functionName: 'decimals' })).toBe(6);
      expect(await publicClient.readContract({ address: tokenAddr, abi: tokenArt.abi, functionName: 'balanceOf', args: [owner.address] })).toBe(parseUnits('50000', 6));

      // Non-owner mint blocked
      await expect(
        stakerWallet.writeContract({ address: tokenAddr, abi: tokenArt.abi, functionName: 'mintTestTokens', args: [staker.address, parseUnits('100', 6)] })
      ).rejects.toThrow();

      // Zero mint & over-cap mint blocked
      await expect(
        ownerWallet.writeContract({ address: tokenAddr, abi: tokenArt.abi, functionName: 'mintTestTokens', args: [staker.address, 0n] })
      ).rejects.toThrow();
      await expect(
        ownerWallet.writeContract({ address: tokenAddr, abi: tokenArt.abi, functionName: 'mintTestTokens', args: [staker.address, parseEther('2000000')] })
      ).rejects.toThrow();

      // Ownable2Step check: transferOwnership does not complete until acceptOwnership
      await publicClient.waitForTransactionReceipt({
        hash: await ownerWallet.writeContract({ address: tokenAddr, abi: tokenArt.abi, functionName: 'transferOwnership', args: [staker.address] }),
      });
      expect(getAddress(String(await publicClient.readContract({ address: tokenAddr, abi: tokenArt.abi, functionName: 'owner' })))).toBe(owner.address);
      await publicClient.waitForTransactionReceipt({
        hash: await stakerWallet.writeContract({ address: tokenAddr, abi: tokenArt.abi, functionName: 'acceptOwnership' }),
      });
      expect(getAddress(String(await publicClient.readContract({ address: tokenAddr, abi: tokenArt.abi, functionName: 'owner' })))).toBe(staker.address);
    },
    25_000
  );

  it(
    'executes full Fixed-Term Staking lifecycle, tracks stakingStartTime, prevents double claims, validates edge cases, and passes live adapter verification',
    async () => {
      const { eip1193, publicClient, ownerWallet, stakerWallet, staker, startRpcBridge } = await createLocalSepoliaEvm();
      const tokenArt = artifacts.MyloraTestnetToken;
      const stakingArt = artifacts.MyloraTestnetStaking;

      const tokenTx = await ownerWallet.deployContract({
        abi: tokenArt.abi,
        bytecode: tokenArt.bytecode,
        args: ['Mylora Sepolia Test', 'MTST', 18, parseEther('100000')],
      });
      const tokenReceipt = await publicClient.waitForTransactionReceipt({ hash: tokenTx });
      const tokenAddr = getAddress(tokenReceipt.contractAddress!);

      await publicClient.waitForTransactionReceipt({
        hash: await ownerWallet.writeContract({ address: tokenAddr, abi: tokenArt.abi, functionName: 'mintTestTokens', args: [staker.address, parseEther('1000')] }),
      });

      const lockSec = BigInt(7 * 86400);
      const minStakeWei = parseEther('10');
      const durSec = BigInt(30 * 86400);
      const stakeDeployTx = await ownerWallet.deployContract({
        abi: stakingArt.abi,
        bytecode: stakingArt.bytecode,
        args: [tokenAddr, tokenAddr, lockSec, minStakeWei, durSec],
      });
      const stakeDeployReceipt = await publicClient.waitForTransactionReceipt({ hash: stakeDeployTx });
      const poolAddr = getAddress(stakeDeployReceipt.contractAddress!);

      // Fund reward vault
      const rewardBudget = parseEther('3000');
      const approveGasReceipt = await publicClient.waitForTransactionReceipt({
        hash: await ownerWallet.writeContract({ address: tokenAddr, abi: tokenArt.abi, functionName: 'approve', args: [poolAddr, rewardBudget] }),
      });
      await publicClient.waitForTransactionReceipt({
        hash: await ownerWallet.writeContract({ address: poolAddr, abi: stakingArt.abi, functionName: 'fundAndNotifyRewardAmount', args: [rewardBudget] }),
      });

      // Invalid admin funding calls rejected
      await expect(ownerWallet.writeContract({ address: poolAddr, abi: stakingArt.abi, functionName: 'fundAndNotifyRewardAmount', args: [0n] })).rejects.toThrow();
      await expect(stakerWallet.writeContract({ address: poolAddr, abi: stakingArt.abi, functionName: 'pause' })).rejects.toThrow();

      // Approve & invalid stakes rejected
      await publicClient.waitForTransactionReceipt({
        hash: await stakerWallet.writeContract({ address: tokenAddr, abi: tokenArt.abi, functionName: 'approve', args: [poolAddr, parseEther('500')] }),
      });
      await expect(stakerWallet.writeContract({ address: poolAddr, abi: stakingArt.abi, functionName: 'stake', args: [0n] })).rejects.toThrow();
      await expect(stakerWallet.writeContract({ address: poolAddr, abi: stakingArt.abi, functionName: 'stake', args: [parseEther('5')] })).rejects.toThrow();

      // Execute valid stake
      const stakeReceipt = await publicClient.waitForTransactionReceipt({
        hash: await stakerWallet.writeContract({ address: poolAddr, abi: stakingArt.abi, functionName: 'stake', args: [parseEther('100')] }),
      });
      expect(stakeReceipt.status).toBe('success');

      const startTs = await publicClient.readContract({ address: poolAddr, abi: stakingArt.abi, functionName: 'stakingStartTime', args: [staker.address] }) as bigint;
      expect(startTs).toBeGreaterThan(0n);

      // Advance 3 days -> test reward accrual + StillLocked enforcement
      await eip1193.request({ method: 'evm_increaseTime', params: [3 * 86400] });
      await eip1193.request({ method: 'evm_mine' });

      // Run ACTUAL MyloraStake backend verifyPoolContractCompatibility + readLivePoolAndUserStats against local EVM!
      const bridge = await startRpcBridge();
      try {
        const compat = await verifyPoolContractCompatibility({
          ecosystem: 'EVM',
          rpcUrl: bridge.rpcUrl,
          contractAddress: poolAddr,
          adapterKey: 'evm_fixed_lock_staking',
          tokenContractAddress: tokenAddr,
          rewardTokenAddress: tokenAddr,
          stakeMethod: 'stake',
          unstakeMethod: 'unstake',
          claimMethod: 'claimRewards',
        });
        if (compat.status !== 'COMPATIBLE') {
          console.error('COMPAT_DEBUG', JSON.stringify(compat, null, 2));
        }
        expect(compat.status).toBe('COMPATIBLE');
        expect(compat.stakingTokenMatchesAsset).toBe(true);
        expect(compat.rewardTokenMatchesConfig).toBe(true);
        expect(compat.detectedLockDurationSec).toBe(604800);
        expect(compat.capabilities.canStake).toBe(true);
        expect(compat.capabilities.canUnstake).toBe(true);
        expect(compat.capabilities.canClaim).toBe(true);
        expect(compat.capabilities.canReadBalance).toBe(true);
        expect(compat.capabilities.canReadRewards).toBe(true);
        expect(compat.capabilities.canReadLockDuration).toBe(true);

        const liveStats = await readLivePoolAndUserStats({
          rpcUrl: bridge.rpcUrl,
          contractAddress: poolAddr,
          adapterKey: 'evm_fixed_lock_staking',
          walletAddress: staker.address,
        });
        expect(liveStats.userStakedRaw).toBe(parseEther('100').toString());
        expect(BigInt(liveStats.userPendingRewardsRaw!)).toBeGreaterThan(parseEther('250'));
        expect(liveStats.userUnlockTimestamp).toBeGreaterThan(0);
      } finally {
        await bridge.close();
      }

      // Lock enforcement + over-balance protection
      await expect(stakerWallet.writeContract({ address: poolAddr, abi: stakingArt.abi, functionName: 'unstake', args: [parseEther('50')] })).rejects.toThrow();

      // Advance past 7 day lock, test unstake & claim + prevent double claim
      await eip1193.request({ method: 'evm_increaseTime', params: [5 * 86400] });
      await eip1193.request({ method: 'evm_mine' });

      await expect(stakerWallet.writeContract({ address: poolAddr, abi: stakingArt.abi, functionName: 'unstake', args: [parseEther('999')] })).rejects.toThrow();

      const unstakeReceipt = await publicClient.waitForTransactionReceipt({
        hash: await stakerWallet.writeContract({ address: poolAddr, abi: stakingArt.abi, functionName: 'unstake', args: [parseEther('100')] }),
      });
      expect(unstakeReceipt.status).toBe('success');
      expect(await publicClient.readContract({ address: poolAddr, abi: stakingArt.abi, functionName: 'stakingStartTime', args: [staker.address] })).toBe(0n);

      const claimReceipt = await publicClient.waitForTransactionReceipt({
        hash: await stakerWallet.writeContract({ address: poolAddr, abi: stakingArt.abi, functionName: 'claimRewards' }),
      });
      const balAfterFirstClaim = await publicClient.readContract({ address: tokenAddr, abi: tokenArt.abi, functionName: 'balanceOf', args: [staker.address] }) as bigint;
      expect(balAfterFirstClaim).toBeGreaterThan(parseEther('1700'));

      // Immediate second claim must transfer 0 additional tokens (no double claim)
      await publicClient.waitForTransactionReceipt({
        hash: await stakerWallet.writeContract({ address: poolAddr, abi: stakingArt.abi, functionName: 'claimRewards' }),
      });
      const balAfterSecondClaim = await publicClient.readContract({ address: tokenAddr, abi: tokenArt.abi, functionName: 'balanceOf', args: [staker.address] }) as bigint;
      expect(balAfterSecondClaim).toBe(balAfterFirstClaim);

      console.log('MEASURED_EVM_GAS', JSON.stringify({
        deployTokenGas: tokenReceipt.gasUsed.toString(),
        deployStakingGas: stakeDeployReceipt.gasUsed.toString(),
        approveGas: approveGasReceipt.gasUsed.toString(),
        stakeGas: stakeReceipt.gasUsed.toString(),
        unstakeGas: unstakeReceipt.gasUsed.toString(),
        claimGas: claimReceipt.gasUsed.toString(),
      }));
    },
    30_000
  );

  it(
    'blocks reentrancy attacks via OpenZeppelin ReentrancyGuard during reward claiming',
    async () => {
      const { eip1193, publicClient, ownerWallet, stakerWallet, staker } = await createLocalSepoliaEvm();
      const malArt = compileReentrantTestToken();
      const tokenArt = artifacts.MyloraTestnetToken;
      const stakingArt = artifacts.MyloraTestnetStaking;

      // Deploy normal staking token & malicious reentrant reward token
      const stakeTokAddr = getAddress(
        (await publicClient.waitForTransactionReceipt({
          hash: await ownerWallet.deployContract({ abi: tokenArt.abi, bytecode: tokenArt.bytecode, args: ['StakeTok', 'STK', 18, parseEther('10000')] }),
        })).contractAddress!
      );
      const malRewAddr = getAddress(
        (await publicClient.waitForTransactionReceipt({
          hash: await ownerWallet.deployContract({ abi: malArt.abi, bytecode: malArt.bytecode, args: [parseEther('10000')] }),
        })).contractAddress!
      );

      const poolAddr = getAddress(
        (await publicClient.waitForTransactionReceipt({
          hash: await ownerWallet.deployContract({ abi: stakingArt.abi, bytecode: stakingArt.bytecode, args: [stakeTokAddr, malRewAddr, 0n, parseEther('1'), BigInt(7 * 86400)] }),
        })).contractAddress!
      );

      // Fund & stake
      await publicClient.waitForTransactionReceipt({
        hash: await ownerWallet.writeContract({ address: malRewAddr, abi: malArt.abi, functionName: 'approve', args: [poolAddr, parseEther('700')] }),
      });
      await publicClient.waitForTransactionReceipt({
        hash: await ownerWallet.writeContract({ address: poolAddr, abi: stakingArt.abi, functionName: 'fundAndNotifyRewardAmount', args: [parseEther('700')] }),
      });
      await publicClient.waitForTransactionReceipt({
        hash: await ownerWallet.writeContract({ address: stakeTokAddr, abi: tokenArt.abi, functionName: 'mintTestTokens', args: [staker.address, parseEther('50')] }),
      });
      await publicClient.waitForTransactionReceipt({
        hash: await stakerWallet.writeContract({ address: stakeTokAddr, abi: tokenArt.abi, functionName: 'approve', args: [poolAddr, parseEther('50')] }),
      });
      await publicClient.waitForTransactionReceipt({
        hash: await stakerWallet.writeContract({ address: poolAddr, abi: stakingArt.abi, functionName: 'stake', args: [parseEther('50')] }),
      });

      await eip1193.request({ method: 'evm_increaseTime', params: [86400] });
      await eip1193.request({ method: 'evm_mine' });

      // Arm reentrancy hook inside MaliciousReentrantRewardToken.transfer()
      await publicClient.waitForTransactionReceipt({
        hash: await ownerWallet.writeContract({ address: malRewAddr, abi: malArt.abi, functionName: 'armAttack', args: [poolAddr, true] }),
      });

      // ReentrancyGuard must revert recursive claimRewards() call!
      await expect(
        stakerWallet.writeContract({ address: poolAddr, abi: stakingArt.abi, functionName: 'claimRewards' })
      ).rejects.toThrow();
    },
    30_000
  );
});
