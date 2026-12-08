import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createPublicClient,
  createWalletClient,
  encodeAbiParameters,
  encodeDeployData,
  formatEther,
  http,
  parseEther,
  parseUnits,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { compileContracts } from './compile.mjs';

const __filename = fileURLToPath(import.meta.url);
const rootDir = path.resolve(path.dirname(__filename), '..');
const repoRoot = path.resolve(rootDir, '..');

function loadLocalEnvFiles() {
  for (const envPath of [path.join(repoRoot, '.env'), path.join(rootDir, '.env')]) {
    if (fs.existsSync(envPath) && typeof process.loadEnvFile === 'function') {
      process.loadEnvFile(envPath);
    }
  }
}

/**
 * Safe Ethereum Sepolia deployment script.
 * - Requires explicit CLI flag `--confirm-sepolia-deploy`.
 * - Reads `SEPOLIA_RPC_URL` and `DEPLOYER_PRIVATE_KEY` from local ignored `.env` files.
 * - Hard-aborts if RPC chainId is anything other than 11155111 (Ethereum Sepolia).
 */
async function main() {
  loadLocalEnvFiles();

  if (!process.argv.includes('--confirm-sepolia-deploy')) {
    throw new Error(
      'Deployment halted: pass --confirm-sepolia-deploy only after explicit deployment authorization.'
    );
  }

  const rpcUrl = process.env.SEPOLIA_RPC_URL?.trim();
  const privateKey = process.env.DEPLOYER_PRIVATE_KEY?.trim();
  if (!rpcUrl || !privateKey) {
    throw new Error(
      'Missing SEPOLIA_RPC_URL or DEPLOYER_PRIVATE_KEY in local .env (never pass keys in prompts or Git).'
    );
  }

  const normalizedKey = privateKey.startsWith('0x') ? privateKey : `0x${privateKey}`;
  const account = privateKeyToAccount(normalizedKey);
  const publicClient = createPublicClient({ chain: sepolia, transport: http(rpcUrl) });
  const walletClient = createWalletClient({ account, chain: sepolia, transport: http(rpcUrl) });

  const chainId = await publicClient.getChainId();
  if (chainId !== 11155111) {
    throw new Error(
      `SAFETY ABORT: Target RPC reports chainId=${chainId}. Expected Ethereum Sepolia (11155111). Mainnet/other chains are strictly blocked.`
    );
  }

  const balWei = await publicClient.getBalance({ address: account.address });
  if (balWei < parseEther('0.015')) {
    throw new Error(
      `Insufficient Sepolia test ETH (${formatEther(balWei)} SepoliaETH) on ${account.address}. Fund at least 0.015 SepoliaETH.`
    );
  }

  const artifacts = compileContracts();
  const tokenArt = artifacts.MyloraTestnetToken;
  const stakingArt = artifacts.MyloraTestnetStaking;

  const tokenName = process.env.SEPOLIA_TOKEN_NAME?.trim() || 'Mylora Sepolia Test';
  const tokenSymbol = process.env.SEPOLIA_TOKEN_SYMBOL?.trim() || 'MTST';
  const tokenDecimals = Number(process.env.SEPOLIA_TOKEN_DECIMALS ?? '18');
  const initialSupplyHuman = process.env.SEPOLIA_INITIAL_SUPPLY ?? '1000000';
  const initialSupplyUnits = parseUnits(initialSupplyHuman, tokenDecimals);

  const lockDurationSec = BigInt(process.env.SEPOLIA_LOCK_DURATION_SEC ?? '604800');
  const minStakeHuman = process.env.SEPOLIA_MIN_STAKE ?? '10';
  const minStakeUnits = parseUnits(minStakeHuman, tokenDecimals);
  const rewardsDurationSec = BigInt(process.env.SEPOLIA_REWARDS_DURATION_SEC ?? '2592000');
  const rewardFundHuman = process.env.SEPOLIA_INITIAL_REWARD_FUND ?? '10000';
  const rewardFundUnits = parseUnits(rewardFundHuman, tokenDecimals);

  const tokenArgs = [tokenName, tokenSymbol, tokenDecimals, initialSupplyUnits];
  const estTokenGas = await publicClient.estimateGas({
    account: account.address,
    data: encodeDeployData({ abi: tokenArt.abi, bytecode: tokenArt.bytecode, args: tokenArgs }),
  });

  // 1. Deploy MyloraTestnetToken
  const tokenHash = await walletClient.deployContract({
    abi: tokenArt.abi,
    bytecode: tokenArt.bytecode,
    args: tokenArgs,
  });
  const tokenReceipt = await publicClient.waitForTransactionReceipt({ hash: tokenHash });
  const tokenAddress = tokenReceipt.contractAddress;
  if (!tokenAddress) throw new Error('Token deployment receipt missing contractAddress');

  // 2. Deploy MyloraTestnetStaking
  const stakingArgs = [tokenAddress, tokenAddress, lockDurationSec, minStakeUnits, rewardsDurationSec];
  const estStakingGas = await publicClient.estimateGas({
    account: account.address,
    data: encodeDeployData({ abi: stakingArt.abi, bytecode: stakingArt.bytecode, args: stakingArgs }),
  });

  const stakingHash = await walletClient.deployContract({
    abi: stakingArt.abi,
    bytecode: stakingArt.bytecode,
    args: stakingArgs,
  });
  const stakingReceipt = await publicClient.waitForTransactionReceipt({ hash: stakingHash });
  const stakingAddress = stakingReceipt.contractAddress;
  if (!stakingAddress) throw new Error('Staking deployment receipt missing contractAddress');

  // 3. Optional initial reward vault funding
  let approveHash = null;
  let fundHash = null;
  if (rewardFundUnits > 0n) {
    approveHash = await walletClient.writeContract({
      address: tokenAddress,
      abi: tokenArt.abi,
      functionName: 'approve',
      args: [stakingAddress, rewardFundUnits],
    });
    await publicClient.waitForTransactionReceipt({ hash: approveHash });

    fundHash = await walletClient.writeContract({
      address: stakingAddress,
      abi: stakingArt.abi,
      functionName: 'fundAndNotifyRewardAmount',
      args: [rewardFundUnits],
    });
    await publicClient.waitForTransactionReceipt({ hash: fundHash });
  }

  const tokenConstructorAbi = tokenArt.abi.find((x) => x.type === 'constructor');
  const stakingConstructorAbi = stakingArt.abi.find((x) => x.type === 'constructor');

  const deploymentManifest = {
    network: 'ethereum-sepolia',
    chainId: 11155111,
    deployedAt: new Date().toISOString(),
    deployer: account.address,
    contracts: {
      MyloraTestnetToken: {
        address: tokenAddress,
        txHash: tokenHash,
        estimatedGas: estTokenGas.toString(),
        gasUsed: tokenReceipt.gasUsed.toString(),
        symbol: tokenSymbol,
        name: tokenName,
        decimals: tokenDecimals,
        constructorArgsEncoded: tokenConstructorAbi
          ? encodeAbiParameters(tokenConstructorAbi.inputs, tokenArgs)
          : null,
        explorerUrl: `https://sepolia.etherscan.io/address/${tokenAddress}`,
      },
      MyloraTestnetStaking: {
        address: stakingAddress,
        txHash: stakingHash,
        estimatedGas: estStakingGas.toString(),
        gasUsed: stakingReceipt.gasUsed.toString(),
        stakingToken: tokenAddress,
        rewardsToken: tokenAddress,
        lockDurationSec: Number(lockDurationSec),
        minStakeWei: minStakeUnits.toString(),
        rewardsDurationSec: Number(rewardsDurationSec),
        recommendedAdapter: Number(lockDurationSec) > 0 ? 'evm_fixed_lock_staking' : 'evm_flexible_staking',
        rewardFunding: rewardFundUnits > 0n ? { amount: rewardFundHuman, approveHash, fundHash } : null,
        constructorArgsEncoded: stakingConstructorAbi
          ? encodeAbiParameters(stakingConstructorAbi.inputs, stakingArgs)
          : null,
        explorerUrl: `https://sepolia.etherscan.io/address/${stakingAddress}`,
      },
    },
  };

  fs.writeFileSync(
    path.join(rootDir, 'artifacts', 'sepolia-deployment.json'),
    JSON.stringify(deploymentManifest, null, 2)
  );
  console.log(JSON.stringify(deploymentManifest, null, 2));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
