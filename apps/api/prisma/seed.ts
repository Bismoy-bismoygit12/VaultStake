/**
 * Development & Sandbox Seed Script.
 * Seeds initial staking networks, providers, validators, assets, CMS pages,
 * help articles, FAQs, and dev admin roles.
 *
 * WARNING: Never seed fake customer balances or fake reward payouts into production.
 */
import path from 'node:path';
import dotenv from 'dotenv';
import {
  AdminRoleType,
  CmsStatus,
  PrismaClient,
  RewardDestination,
  StakingType,
  ValidatorHealth,
} from '@prisma/client';
import { hashPassword } from '../src/config/password';

dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config({ override: true });

const prisma = new PrismaClient();

async function main() {
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_PROD_SEED !== 'true') {
    throw new Error('Refusing to run dev seed in production without ALLOW_PROD_SEED=true');
  }

  // 1. Networks
  const ethNet = await prisma.stakingNetwork.upsert({
    where: { code: 'ETHEREUM' },
    update: {},
    create: {
      code: 'ETHEREUM',
      name: 'Ethereum',
      explorerTxUrlTemplate: 'https://etherscan.io/tx/{txHash}',
    },
  });

  const solNet = await prisma.stakingNetwork.upsert({
    where: { code: 'SOLANA' },
    update: {},
    create: {
      code: 'SOLANA',
      name: 'Solana',
      explorerTxUrlTemplate: 'https://solscan.io/tx/{txHash}',
    },
  });

  const dotNet = await prisma.stakingNetwork.upsert({
    where: { code: 'POLKADOT' },
    update: { networkType: 'POLKADOT', nativeCurrencyName: 'Polkadot', nativeCurrencySymbol: 'DOT', nativeDecimals: 10 },
    create: {
      code: 'POLKADOT',
      name: 'Polkadot',
      networkType: 'POLKADOT',
      nativeCurrencyName: 'Polkadot',
      nativeCurrencySymbol: 'DOT',
      nativeDecimals: 10,
      explorerTxUrlTemplate: 'https://polkadot.subscan.io/extrinsic/{txHash}',
    },
  });

  const atomNet = await prisma.stakingNetwork.upsert({
    where: { code: 'COSMOS' },
    update: {},
    create: {
      code: 'COSMOS',
      name: 'Cosmos Hub',
      chainIdentifier: 'cosmoshub-4',
      bech32Prefix: 'cosmos',
      networkType: 'COSMOS',
      nativeCurrencyName: 'Cosmos ATOM',
      nativeCurrencySymbol: 'ATOM',
      nativeDecimals: 6,
      supportedWalletsJson: ['keplr'],
      explorerTxUrlTemplate: 'https://www.mintscan.io/cosmos/tx/{txHash}',
    },
  });

  // 2. Staking Provider
  const institutionalProvider = await prisma.stakingProvider.upsert({
    where: { code: 'INSTITUTIONAL_VALIDATOR_PARTNER' },
    update: {},
    create: {
      code: 'INSTITUTIONAL_VALIDATOR_PARTNER',
      name: 'Kiln / Institutional Custody Validator',
      custodyModel: 'CUSTODIAL_EXCHANGE_MANAGED',
      custodyNotes:
        'Assets remain under exchange custody and are delegated via HSM-backed institutional validators.',
      isActive: true,
      healthStatus: 'HEALTHY',
    },
  });

  // 3. Validators
  const ethVal = await prisma.validator.upsert({
    where: { operatorAddress: '0xeth_validator_operator_01' },
    update: {},
    create: {
      networkId: ethNet.id,
      providerId: institutionalProvider.id,
      name: 'Apex Institutional ETH-01',
      operatorAddress: '0xeth_validator_operator_01',
      uptimePct: '99.98',
      commissionBps: 800,
      totalDelegated: '4250.000000000000000000',
      healthStatus: ValidatorHealth.HEALTHY,
      allowNewDelegations: true,
      isDefault: true,
    },
  });

  const solVal = await prisma.validator.upsert({
    where: { operatorAddress: 'SolValidatorOperatorPubkey01' },
    update: {},
    create: {
      networkId: solNet.id,
      providerId: institutionalProvider.id,
      name: 'Apex Institutional SOL-01',
      operatorAddress: 'SolValidatorOperatorPubkey01',
      uptimePct: '99.95',
      commissionBps: 700,
      totalDelegated: '68400.000000000000000000',
      healthStatus: ValidatorHealth.HEALTHY,
      allowNewDelegations: true,
      isDefault: true,
    },
  });

  const dotVal = await prisma.validator.upsert({
    where: { operatorAddress: '1DotValidatorOperatorAddr01' },
    update: {},
    create: {
      networkId: dotNet.id,
      providerId: institutionalProvider.id,
      name: 'Apex Institutional DOT-01',
      operatorAddress: '1DotValidatorOperatorAddr01',
      uptimePct: '99.92',
      commissionBps: 1000,
      totalDelegated: '125000.000000000000000000',
      healthStatus: ValidatorHealth.HEALTHY,
      allowNewDelegations: true,
      isDefault: true,
    },
  });

  const atomVal = await prisma.validator.upsert({
    where: { operatorAddress: 'cosmosvaloper1atomvalidator01' },
    update: {},
    create: {
      networkId: atomNet.id,
      providerId: institutionalProvider.id,
      name: 'Apex Institutional ATOM-01',
      operatorAddress: 'cosmosvaloper1atomvalidator01',
      uptimePct: '99.97',
      commissionBps: 500,
      totalDelegated: '94000.000000000000000000',
      healthStatus: ValidatorHealth.HEALTHY,
      allowNewDelegations: true,
      isDefault: true,
    },
  });

  // 4. Staking Assets (Version 1: Native Flexible Only)
  const assetConfigs = [
    {
      networkId: ethNet.id,
      providerId: institutionalProvider.id,
      ticker: 'ETH',
      name: 'Ethereum',
      logoUrl: '/assets/eth.svg',
      description:
        'Stake ETH to help secure Ethereum proof-of-stake consensus and earn protocol rewards.',
      minStake: '0.050000000000000000',
      maxStake: '500.000000000000000000',
      unbondingHours: 120,
      partialUnstakeAllowed: true,
      rewardAccrualUnbonding: false,
      rewardPayoutFrequency: 'Daily',
      rewardDestination: RewardDestination.EXCHANGE_WALLET,
      platformFeeBps: 500,
      grossApyBps: 380,
      netApyBps: 332,
      referenceUsdPrice: '3250.00000000',
      slashingRiskSummary:
        'Ethereum applies slashing penalties if a validator double-signs or stays offline during finality.',
      priceRiskSummary:
        'The USD value of ETH fluctuates with market conditions independently of staking rewards.',
      liquidityRiskSummary:
        'Unstaked ETH enters the Ethereum exit queue (typically 3-5 days depending on queue depth).',
      valCommissionBps: ethVal.commissionBps,
    },
    {
      networkId: solNet.id,
      providerId: institutionalProvider.id,
      ticker: 'SOL',
      name: 'Solana',
      logoUrl: '/assets/sol.svg',
      description:
        'Delegate SOL to high-uptime institutional validators with epoch-based reward compounding.',
      minStake: '0.500000000000000000',
      maxStake: '25000.000000000000000000',
      unbondingHours: 72,
      partialUnstakeAllowed: true,
      rewardAccrualUnbonding: false,
      rewardPayoutFrequency: 'Every 2-3 days (per epoch)',
      rewardDestination: RewardDestination.PROTOCOL_COMPOUND,
      platformFeeBps: 500,
      grossApyBps: 720,
      netApyBps: 636,
      referenceUsdPrice: '185.00000000',
      slashingRiskSummary:
        'Validators must maintain high vote accuracy and uptime; institutional failover reduces downtime risk.',
      priceRiskSummary:
        'SOL market price volatility affects fiat valuation regardless of token reward accruals.',
      liquidityRiskSummary:
        'Deactivating SOL stake completes at the end of the current Solana epoch (~2-3 days).',
      valCommissionBps: solVal.commissionBps,
    },
    {
      networkId: dotNet.id,
      providerId: institutionalProvider.id,
      ticker: 'DOT',
      name: 'Polkadot',
      logoUrl: '/assets/dot.svg',
      description:
        'Nominate verified Polkadot validators while retaining flexible unbonding initiation.',
      minStake: '10.000000000000000000',
      maxStake: '100000.000000000000000000',
      unbondingHours: 672,
      partialUnstakeAllowed: true,
      rewardAccrualUnbonding: false,
      rewardPayoutFrequency: 'Daily',
      rewardDestination: RewardDestination.EXCHANGE_WALLET,
      platformFeeBps: 500,
      grossApyBps: 1380,
      netApyBps: 1180,
      referenceUsdPrice: '7.40000000',
      slashingRiskSummary:
        'Polkadot enforces proportional slashing for equivocation or severe validator unavailability.',
      priceRiskSummary:
        'DOT market value can drop faster than staking rewards accumulate.',
      liquidityRiskSummary:
        'Polkadot requires a strict 28-day (672-hour) unbonding period before principal returns.',
      valCommissionBps: dotVal.commissionBps,
    },
    {
      networkId: atomNet.id,
      providerId: institutionalProvider.id,
      ticker: 'ATOM',
      name: 'Cosmos Hub',
      tokenDecimals: 6,
      logoUrl: '/assets/atom.svg',
      description:
        'Delegate ATOM to secure the Cosmos Hub and receive regular protocol rewards.',
      minStake: '1.000000000000000000',
      maxStake: '50000.000000000000000000',
      unbondingHours: 504,
      partialUnstakeAllowed: true,
      rewardAccrualUnbonding: false,
      rewardPayoutFrequency: 'Daily',
      rewardDestination: RewardDestination.EXCHANGE_WALLET,
      platformFeeBps: 500,
      grossApyBps: 1520,
      netApyBps: 1372,
      referenceUsdPrice: '9.80000000',
      slashingRiskSummary:
        'Cosmos Hub applies a 5% slash for double-signing and 0.01% for extended downtime.',
      priceRiskSummary:
        'Token price changes affect USD value independently of ATOM staking yield.',
      liquidityRiskSummary:
        'Cosmos Hub enforces a 21-day (504-hour) unbonding period during which rewards do not accrue.',
      valCommissionBps: atomVal.commissionBps,
    },
  ];

  for (const cfg of assetConfigs) {
    const nativeIdentifier = `NATIVE:${cfg.ticker.toUpperCase()}`;
    const asset = await prisma.stakingAsset.upsert({
      where: {
        networkId_normalizedIdentifier: {
          networkId: cfg.networkId,
          normalizedIdentifier: nativeIdentifier,
        },
      },
      update: { isPublished: true },
      create: {
        networkId: cfg.networkId,
        providerId: cfg.providerId,
        ticker: cfg.ticker,
        normalizedIdentifier: nativeIdentifier,
        name: cfg.name,
        isPublished: true,
        isVerified: true,
        logoUrl: cfg.logoUrl,
        description: cfg.description,
        stakingType: StakingType.FLEXIBLE,
        minStake: cfg.minStake,
        maxStake: cfg.maxStake,
        unbondingHours: cfg.unbondingHours,
        partialUnstakeAllowed: cfg.partialUnstakeAllowed,
        rewardAccrualUnbonding: cfg.rewardAccrualUnbonding,
        rewardPayoutFrequency: cfg.rewardPayoutFrequency,
        rewardDestination: cfg.rewardDestination,
        platformFeeBps: cfg.platformFeeBps,
        grossApyBps: cfg.grossApyBps,
        netApyBps: cfg.netApyBps,
        referenceUsdPrice: cfg.referenceUsdPrice,
        slashingRiskSummary: cfg.slashingRiskSummary,
        priceRiskSummary: cfg.priceRiskSummary,
        liquidityRiskSummary: cfg.liquidityRiskSummary,
      },
    });

    const existingHistory = await prisma.apyHistory.count({ where: { assetId: asset.id } });
    if (existingHistory === 0) {
      const now = Date.now();
      const historyPoints = [0, -15, -30, -60, -90];
      for (const dayOffset of historyPoints) {
        const variance = (dayOffset % 2 === 0 ? 1 : -1) * 15;
        await prisma.apyHistory.create({
          data: {
            assetId: asset.id,
            grossApyBps: cfg.grossApyBps + variance,
            providerCommissionBps: cfg.valCommissionBps,
            platformFeeBps: cfg.platformFeeBps,
            netApyBps: cfg.netApyBps + variance,
            source: 'SEEDED_BASELINE',
            recordedAt: new Date(now + dayOffset * 86400 * 1000),
          },
        });
      }
    }
  }

  // 5. Restricted Countries (Sample configurable rules)
  await prisma.restrictedCountry.upsert({
    where: { countryCode: 'KP' },
    update: {},
    create: {
      countryCode: 'KP',
      countryName: 'Democratic People’s Republic of Korea',
      reason: 'Sanctions compliance restriction.',
      isActive: true,
    },
  });
  await prisma.restrictedCountry.upsert({
    where: { countryCode: 'IR' },
    update: {},
    create: {
      countryCode: 'IR',
      countryName: 'Iran',
      reason: 'Sanctions compliance restriction.',
      isActive: true,
    },
  });

  // 6. Admin Users & Authorized Primary Account
  const initialAdminEmail = (
    process.env.INITIAL_ADMIN_EMAIL ?? 'bismoybalaxyz@gmail.com'
  ).toLowerCase();
  const initialAdminPass = process.env.INITIAL_ADMIN_PASSWORD;

  const primaryAdmin = await prisma.adminUser.findUnique({
    where: { email: initialAdminEmail },
  });
  if (!primaryAdmin) {
    await prisma.adminUser.create({
      data: {
        email: initialAdminEmail,
        fullName: 'MyloraStake Primary Super Admin',
        externalSub: 'admin-primary-001',
        role: AdminRoleType.SUPER_ADMIN,
        permissionsJson: ['ALL'],
        ...(initialAdminPass ? { passwordHash: hashPassword(initialAdminPass) } : {}),
      },
    });
  } else if (!primaryAdmin.passwordHash && initialAdminPass) {
    await prisma.adminUser.update({
      where: { id: primaryAdmin.id },
      data: { passwordHash: hashPassword(initialAdminPass) },
    });
  }

  const admins = [
    {
      email: 'superadmin@vaultstake.local',
      fullName: 'Ariana Rahman (Super Admin)',
      externalSub: 'admin-super-001',
      role: AdminRoleType.SUPER_ADMIN,
    },
    {
      email: 'ops@vaultstake.local',
      fullName: 'Tariq Hasan (Ops & Finance)',
      externalSub: 'admin-ops-001',
      role: AdminRoleType.OPS_FINANCE,
    },
    {
      email: 'support@vaultstake.local',
      fullName: 'Nadia Karim (Support & Content)',
      externalSub: 'admin-support-001',
      role: AdminRoleType.SUPPORT_CONTENT,
    },
  ];
  for (const a of admins) {
    await prisma.adminUser.upsert({
      where: { email: a.email },
      update: {},
      create: a,
    });
  }

  // 7. Public & Legal CMS Pages (7 required pages, EN + BN)
  const cmsPages = [
    {
      slug: 'about',
      titleEn: 'About Staking Platform',
      titleBn: 'স্টেকিং প্ল্যাটফর্ম সম্পর্কে',
      bodyEn:
        'Our staking platform connects directly with your verified exchange account so you can participate in Proof-of-Stake network validation without managing private keys or validator nodes.',
      bodyBn:
        'আমাদের স্টেকিং প্ল্যাটফর্ম আপনার যাচাইকৃত এক্সচেঞ্জ অ্যাকাউন্টের সাথে সরাসরি যুক্ত হয়ে প্রাইভেট কী বা ভ্যালিডেটর নোড পরিচালনার ঝামেলা ছাড়াই প্রুফ-অফ-স্টেক নেটওয়ার্কে অংশগ্রহণের সুযোগ দেয়।',
    },
    {
      slug: 'how-staking-works',
      titleEn: 'How Staking Works',
      titleBn: 'স্টেকিং কীভাবে কাজ করে',
      bodyEn:
        '1. Log in with your exchange account.\n2. Choose an eligible asset and review APY, fees, and unbonding time.\n3. Confirm with Exchange 2FA.\n4. Track earned rewards automatically.',
      bodyBn:
        '১. আপনার এক্সচেঞ্জ অ্যাকাউন্ট দিয়ে লগইন করুন।\n২. যোগ্য সম্পদ নির্বাচন করে APY, ফি এবং আনবন্ডিং সময় পর্যালোচনা করুন।\n৩. এক্সচেঞ্জ 2FA দিয়ে নিশ্চিত করুন।\n৪. স্বয়ংক্রিয়ভাবে অর্জিত পুরস্কার পর্যবেক্ষণ করুন।',
    },
    {
      slug: 'supported-assets',
      titleEn: 'Supported Staking Assets',
      titleBn: 'সমর্থিত স্টেকিং সম্পদসমূহ',
      bodyEn:
        'Version 1 supports native flexible staking for Ethereum (ETH), Solana (SOL), Polkadot (DOT), and Cosmos Hub (ATOM) via institutional validators.',
      bodyBn:
        'সংস্করণ ১-এ প্রাতিষ্ঠানিক ভ্যালিডেটরের মাধ্যমে Ethereum (ETH), Solana (SOL), Polkadot (DOT) এবং Cosmos Hub (ATOM)-এর জন্য নমনীয় স্টেকিং সমর্থিত।',
    },
    {
      slug: 'security',
      titleEn: 'Custody & Security Architecture',
      titleBn: 'কাস্টডি ও নিরাপত্তা কাঠামো',
      bodyEn:
        'Assets remain within the exchange custody perimeter and HSM-backed validator infrastructure. We never ask for seed phrases or private keys, and all stake/unstake actions require exchange 2FA.',
      bodyBn:
        'সম্পদসমূহ এক্সচেঞ্জ কাস্টডি এবং HSM-সুরক্ষিত ভ্যালিডেটর অবকাঠামোর মধ্যে সুরক্ষিত থাকে। আমরা কখনোই সিড ফ্রেজ বা প্রাইভেট কী চাই না এবং প্রতিটি স্টেক/আনস্টেকের জন্য এক্সচেঞ্জ 2FA প্রয়োজন।',
    },
    {
      slug: 'staking-terms',
      titleEn: 'Staking Terms of Service',
      titleBn: 'স্টেকিং সেবার শর্তাবলী',
      bodyEn:
        'By staking, you authorize internal transfer of eligible exchange assets to institutional staking delegation. Estimated APYs are variable and not guaranteed. Unbonding durations are governed by underlying blockchain protocols.',
      bodyBn:
        'স্টেক করার মাধ্যমে আপনি যোগ্য এক্সচেঞ্জ সম্পদ প্রাতিষ্ঠানিক স্টেকিং ডেলিগেশনে স্থানান্তরের অনুমতি দিচ্ছেন। আনুমানিক APY পরিবর্তনশীল এবং নিশ্চিত নয়। আনবন্ডিং সময়কাল ব্লকচেইন প্রোটোকল দ্বারা নির্ধারিত হয়।',
      isLegal: true,
    },
    {
      slug: 'risk-disclosure',
      titleEn: 'Staking Risk Disclosure',
      titleBn: 'স্টেকিং ঝুঁকি বিবৃতি',
      bodyEn:
        'Staking involves slashing risk (validator penalties), market price risk (token value changes), and liquidity risk (unbonding wait times during which assets typically do not earn rewards).',
      bodyBn:
        'স্টেকিংয়ের সাথে স্ল্যাশিং ঝুঁকি (ভ্যালিডেটর জরিমানা), বাজারমূল্যের ঝুঁকি (টোকেনের মূল্য পরিবর্তন) এবং তারল্য ঝুঁকি (আনবন্ডিং সময়ে অপেক্ষা ও পুরস্কার বন্ধ থাকা) জড়িত।',
      isLegal: true,
    },
    {
      slug: 'privacy-policy',
      titleEn: 'Privacy Policy',
      titleBn: 'গোপনীয়তা নীতি',
      bodyEn:
        'We synchronize only necessary identity, KYC, country, and balance attributes from your exchange account to enforce regulatory eligibility and maintain immutable financial records.',
      bodyBn:
        'আইনি যোগ্যতা যাচাই এবং অপরিবর্তনীয় আর্থিক রেকর্ড বজায় রাখতে আমরা শুধুমাত্র প্রয়োজনীয় পরিচয়, KYC, দেশ এবং ব্যালেন্স তথ্য আপনার এক্সচেঞ্জ অ্যাকাউন্ট থেকে সিঙ্ক করি।',
      isLegal: true,
    },
    {
      slug: 'cookie-policy',
      titleEn: 'Cookie Policy',
      titleBn: 'কুকি নীতি',
      bodyEn:
        'MyloraStake uses strictly necessary session and CSRF cookies to protect authenticated sessions and user interface preferences.',
      bodyBn:
        'MyloraStake নিরাপদ সেশন ও ভাষা/থিম পছন্দ সংরক্ষণের জন্য প্রয়োজনীয় কুকি ব্যবহার করে।',
      isLegal: true,
    },
    {
      slug: 'platform-disclaimer',
      titleEn: 'Platform Disclaimer',
      titleBn: 'প্ল্যাটফর্ম দায়মুক্তি',
      bodyEn:
        'Estimated staking yields are protocol-dependent and variable. MyloraStake does not guarantee future returns or token market prices.',
      bodyBn:
        'প্রদর্শিত স্টেকিং হার পরিবর্তনশীল এবং প্রোটোকলের ওপর নির্ভরশীল। MyloraStake নিশ্চিত রিটার্ন বা বাজারমূল্যের নিশ্চয়তা দেয় না।',
      isLegal: true,
    },
  ];

  for (const page of cmsPages) {
    await prisma.cmsPage.upsert({
      where: { slug: page.slug },
      update: { isLegal: Boolean((page as { isLegal?: boolean }).isLegal) },
      create: {
        ...page,
        isLegal: Boolean((page as { isLegal?: boolean }).isLegal),
        version: '1.0',
        status: CmsStatus.PUBLISHED,
        publishedAt: new Date(),
      },
    });
  }

  // 8. Help Articles (7 required beginner-friendly articles)
  const helpArticles = [
    {
      slug: 'what-is-staking',
      category: 'Basics',
      titleEn: 'What is staking?',
      titleBn: 'স্টেকিং কী?',
      summaryEn: 'Learn how Proof-of-Stake networks reward participants for helping secure the blockchain.',
      summaryBn: 'প্রুফ-অফ-স্টেক নেটওয়ার্ক কীভাবে ব্লকচেইন সুরক্ষায় অংশগ্রহণকারীদের পুরস্কৃত করে জানুন।',
      contentEn:
        'Staking locks or delegates Proof-of-Stake cryptocurrencies to validators that confirm transactions. In return, the protocol issues staking rewards, minus validator commission and platform fees.',
      contentBn:
        'স্টেকিং হলো প্রুফ-অফ-স্টেক ক্রিপ্টোকারেন্সি ভ্যালিডেটরদের কাছে ডেলিগেট করা, যারা লেনদেন নিশ্চিত করে। বিনিময়ে প্রোটোকল ভ্যালিডেটর কমিশন ও প্ল্যাটফর্ম ফি বাদে পুরস্কার প্রদান করে।',
      sortOrder: 1,
    },
    {
      slug: 'how-to-stake',
      category: 'Getting Started',
      titleEn: 'How to stake',
      titleBn: 'কীভাবে স্টেক করবেন',
      summaryEn: 'Step-by-step guide from Explore Staking to 2FA confirmation.',
      summaryBn: 'এক্সপ্লোর স্টেকিং থেকে 2FA নিশ্চিতকরণ পর্যন্ত ধাপে ধাপে নির্দেশিকা।',
      contentEn:
        'Ensure your exchange account is KYC-verified and holds an eligible asset. Open Explore Staking, select an asset, enter an amount above the minimum, review fees and risks, and confirm with your exchange 2FA.',
      contentBn:
        'আপনার এক্সচেঞ্জ অ্যাকাউন্ট KYC-যাচাইকৃত এবং যোগ্য সম্পদ আছে কিনা নিশ্চিত করুন। স্টেকিং দেখুন পেজ থেকে সম্পদ বেছে পরিমাণ লিখুন, ফি ও ঝুঁকি দেখে 2FA দিয়ে নিশ্চিত করুন।',
      sortOrder: 2,
    },
    {
      slug: 'how-rewards-are-calculated',
      category: 'Rewards',
      titleEn: 'How rewards are calculated',
      titleBn: 'পুরস্কার কীভাবে গণনা করা হয়',
      summaryEn: 'Understand gross protocol yield, validator commission, platform fee, and net APY.',
      summaryBn: 'মোট প্রোটোকল ফলন, ভ্যালিডেটর কমিশন, প্ল্যাটফর্ম ফি এবং নিট APY সম্পর্কে জানুন।',
      contentEn:
        'Protocol rewards depend on network inflation, total staked supply, and validator uptime. Net rewards equal gross protocol rewards minus validator commission and the transparent platform fee.',
      contentBn:
        'প্রোটোকল পুরস্কার নেটওয়ার্কের হার এবং ভ্যালিডেটরের আপটাইমের ওপর নির্ভর করে। নিট পুরস্কার হলো মোট পুরস্কার থেকে ভ্যালিডেটর কমিশন এবং প্ল্যাটফর্ম ফি বাদ দেওয়ার পর অবশিষ্ট অংশ।',
      sortOrder: 3,
    },
    {
      slug: 'what-is-unbonding-period',
      category: 'Unstaking',
      titleEn: 'What is an unbonding period?',
      titleBn: 'আনবন্ডিং সময়কাল কী?',
      summaryEn: 'Why unstaked funds wait before returning to your exchange wallet.',
      summaryBn: 'আনস্টেক করা অর্থ এক্সচেঞ্জ ওয়ালেটে ফিরতে কেন অপেক্ষা করতে হয়।',
      contentEn:
        'Most Proof-of-Stake networks enforce a cooldown (unbonding period) after you request unstaking. During unbonding, funds cannot be transferred and typically stop earning rewards until they automatically return to your exchange wallet.',
      contentBn:
        'বেশিরভাগ প্রুফ-অফ-স্টেক নেটওয়ার্ক আনস্টেকের অনুরোধের পর একটি নির্দিষ্ট অপেক্ষমাণ সময় নির্ধারণ করে। এই সময়ে সাধারণত পুরস্কার পাওয়া যায় না এবং সময় শেষে অর্থ স্বয়ংক্রিয়ভাবে এক্সচেঞ্জ ওয়ালেটে ফিরে আসে।',
      sortOrder: 4,
    },
    {
      slug: 'what-is-apr-and-apy',
      category: 'Rewards',
      titleEn: 'What is APR and APY?',
      titleBn: 'APR এবং APY কী?',
      summaryEn: 'The difference between simple annual rate and compounded annual yield.',
      summaryBn: 'সাধারণ বার্ষিক হার এবং কম্পাউন্ডিংসহ বার্ষিক ফলনের পার্থক্য।',
      contentEn:
        'APR is the annualized rate without compounding. APY includes compounding effects when rewards are reinvested. Both are variable estimates based on current network conditions.',
      contentBn:
        'APR হলো কম্পাউন্ডিং ছাড়া বার্ষিক হার। APY-তে পুরস্কার পুনরায় বিনিয়োগের প্রভাব অন্তর্ভুক্ত থাকে। উভয়ই নেটওয়ার্কের অবস্থার ওপর ভিত্তি করে পরিবর্তনশীল অনুমান।',
      sortOrder: 5,
    },
    {
      slug: 'understanding-staking-risks',
      category: 'Risk & Security',
      titleEn: 'Understanding staking risks',
      titleBn: 'স্টেকিং ঝুঁকি বোঝা',
      summaryEn: 'Slashing, market price movement, and unbonding liquidity explained simply.',
      summaryBn: 'স্ল্যাশিং, বাজারমূল্যের ওঠানামা এবং আনবন্ডিং তারল্যের সহজ ব্যাখ্যা।',
      contentEn:
        'Staking does not protect against token price drops. Validators can be penalized (slashed) for misbehavior, and unbonding locks your tokens for the protocol cooldown duration.',
      contentBn:
        'স্টেকিং টোকেনের বাজারমূল্য কমে যাওয়া থেকে সুরক্ষা দেয় না। ভ্যালিডেটর ত্রুটি করলে স্ল্যাশিং জরিমানা হতে পারে এবং আনবন্ডিং সময়ে টোকেন লক থাকে।',
      sortOrder: 6,
    },
    {
      slug: 'why-reward-not-arrived',
      category: 'Rewards',
      titleEn: 'Why a reward may not have arrived yet',
      titleBn: 'পুরস্কার এখনো না আসার কারণ কী হতে পারে',
      summaryEn: 'Warm-up epochs, payout schedules, and unbonding exclusions.',
      summaryBn: 'ওয়ার্ম-আপ ইপক, বিতরণ সময়সূচি এবং আনবন্ডিংয়ের নিয়মাবলী।',
      contentEn:
        'New stakes often wait one protocol epoch/activation window before accruing rewards. Additionally, payouts follow each asset’s schedule (daily or every 2–3 days) and pause once unbonding begins.',
      contentBn:
        'নতুন স্টেকিং শুরু হওয়ার পর সাধারণত একটি অ্যাক্টিভেশন উইন্ডো অতিক্রম করতে হয়। এছাড়া প্রতিটি সম্পদের নির্দিষ্ট বিতরণ সময়সূচি থাকে এবং আনবন্ডিং শুরু হলে পুরস্কার বন্ধ হয়ে যায়।',
      sortOrder: 7,
    },
  ];

  for (const article of helpArticles) {
    await prisma.helpArticle.upsert({
      where: { slug: article.slug },
      update: {},
      create: { ...article, status: CmsStatus.PUBLISHED },
    });
  }

  // 9. FAQs (12 common questions)
  const existingFaqs = await prisma.faqItem.count();
  if (existingFaqs === 0) {
    const faqs = [
      {
        category: 'Account',
        questionEn: 'Do I need a separate account or wallet to stake?',
        questionBn: 'স্টেক করার জন্য কি আমার আলাদা অ্যাকাউন্ট বা ওয়ালেট লাগবে?',
        answerEn: 'No. Log in via Exchange SSO and stake directly from your eligible exchange wallet balances.',
        answerBn: 'না। এক্সচেঞ্জ SSO দিয়ে লগইন করুন এবং আপনার এক্সচেঞ্জ ওয়ালেটের ব্যালেন্স থেকেই সরাসরি স্টেক করুন।',
        sortOrder: 1,
      },
      {
        category: 'Eligibility',
        questionEn: 'Why can I browse assets but not click Confirm Stake?',
        questionBn: 'আমি সম্পদ দেখতে পারছি কিন্তু স্টেক নিশ্চিত করতে পারছি না কেন?',
        answerEn: 'Staking requires Verified KYC status, a permitted country, and an unrestricted exchange account.',
        answerBn: 'স্টেক করার জন্য যাচাইকৃত KYC, অনুমোদিত দেশ এবং সচল এক্সচেঞ্জ অ্যাকাউন্ট প্রয়োজন।',
        sortOrder: 2,
      },
      {
        category: 'Rewards',
        questionEn: 'Do I need to manually claim staking rewards?',
        questionBn: 'আমাকে কি ম্যানুয়ালি স্টেকিং পুরস্কার ক্লেইম করতে হবে?',
        answerEn: 'No. Rewards are automatically distributed to your exchange wallet or compounded by the protocol.',
        answerBn: 'না। পুরস্কার স্বয়ংক্রিয়ভাবে আপনার এক্সচেঞ্জ ওয়ালেটে জমা হয় অথবা প্রোটোকলে কম্পাউন্ড হয়।',
        sortOrder: 3,
      },
      {
        category: 'Rewards',
        questionEn: 'Are the displayed APY percentages guaranteed?',
        questionBn: 'প্রদর্শিত APY শতাংশ কি নিশ্চিত?',
        answerEn: 'No. All APY figures are variable estimates based on live protocol conditions and fees.',
        answerBn: 'না। প্রদর্শিত সকল APY নেটওয়ার্কের অবস্থার ওপর ভিত্তি করে পরিবর্তনশীল অনুমান।',
        sortOrder: 4,
      },
      {
        category: 'Unstaking',
        questionEn: 'How do my tokens return after unbonding finishes?',
        questionBn: 'আনবন্ডিং শেষ হলে আমার টোকেন কীভাবে ফেরত আসবে?',
        answerEn: 'Principal is automatically credited back to your exchange wallet—no manual claim required.',
        answerBn: 'মূল অর্থ স্বয়ংক্রিয়ভাবে আপনার এক্সচেঞ্জ ওয়ালেটে ফেরত আসবে—কোনো ম্যানুয়াল ক্লেইম লাগবে না।',
        sortOrder: 5,
      },
      {
        category: 'Unstaking',
        questionEn: 'Do I earn rewards while unbonding?',
        questionBn: 'আনবন্ডিং চলার সময় কি পুরস্কার অর্জিত হয়?',
        answerEn: 'In general, assets stop earning staking rewards as soon as unbonding is requested.',
        answerBn: 'সাধারণত আনস্টেক অনুরোধ করার পর থেকেই সম্পদে আর পুরস্কার অর্জিত হয় না।',
        sortOrder: 6,
      },
      {
        category: 'Fees',
        questionEn: 'What fees apply to staking?',
        questionBn: 'স্টেকিংয়ে কী কী ফি প্রযোজ্য?',
        answerEn: 'Validator commission and the platform service fee are deducted from gross rewards and shown transparently before you stake.',
        answerBn: 'ভ্যালিডেটর কমিশন ও প্ল্যাটফর্ম ফি মোট পুরস্কার থেকে কাটা হয় এবং স্টেক করার আগেই স্পষ্টভাবে দেখানো হয়।',
        sortOrder: 7,
      },
      {
        category: 'Security',
        questionEn: 'Why does staking require Exchange 2FA?',
        questionBn: 'স্টেক ও আনস্টেকে এক্সচেঞ্জ 2FA কেন লাগে?',
        answerEn: 'Step-up 2FA protects every fund movement so unauthorized sessions cannot stake or unstake your assets.',
        answerBn: 'প্রতিটি তহবিল স্থানান্তর সুরক্ষিত রাখতে এক্সচেঞ্জ 2FA যাচাইকরণ বাধ্যতামূলক।',
        sortOrder: 8,
      },
      {
        category: 'Validators',
        questionEn: 'Can I choose my own validator?',
        questionBn: 'আমি কি নিজে ভ্যালিডেটর বেছে নিতে পারি?',
        answerEn: 'In Version 1, the platform selects vetted institutional validators and displays their uptime and commission transparently.',
        answerBn: 'সংস্করণ ১-এ প্ল্যাটফর্ম যাচাইকৃত প্রাতিষ্ঠানিক ভ্যালিডেটর নির্বাচন করে এবং তাদের আপটাইম ও কমিশন প্রদর্শন করে।',
        sortOrder: 9,
      },
      {
        category: 'Balances',
        questionEn: 'Why are my balances split into Available, Staked, and Unbonding?',
        questionBn: 'আমার ব্যালেন্স Available, Staked ও Unbonding-এ আলাদা দেখানো হয় কেন?',
        answerEn: 'Separating each bucket prevents confusion between liquid exchange funds, active staked tokens, and tokens awaiting unbonding.',
        answerBn: 'ব্যবহারযোগ্য অর্থ, সক্রিয় স্টেক এবং আনবন্ডিংয়ে থাকা অর্থের স্বচ্ছতা বজায় রাখতে প্রতিটি ব্যালেন্স আলাদা দেখানো হয়।',
        sortOrder: 10,
      },
      {
        category: 'Failures',
        questionEn: 'What happens if a stake request fails or times out?',
        questionBn: 'কোনো স্টেক অনুরোধ ব্যর্থ বা টাইমআউট হলে কী হয়?',
        answerEn: 'Our state machine marks ambiguous states for reconciliation and clearly indicates whether funds moved—never retry blindly.',
        answerBn: 'আমাদের সিস্টেম অস্পষ্ট লেনদেন রিকনসিলিয়েশনের জন্য চিহ্নিত করে এবং অর্থ স্থানান্তর হয়েছে কিনা স্পষ্টভাবে জানায়।',
        sortOrder: 11,
      },
      {
        category: 'Support',
        questionEn: 'How do I contact support about a transaction?',
        questionBn: 'কোনো লেনদেন নিয়ে সাপোর্টে যোগাযোগ করব কীভাবে?',
        answerEn: 'Use Contact Support on Help & Settings or inside any transaction detail modal to open the exchange ticket system with your ID prefilled.',
        answerBn: 'সহায়তা ও সেটিংস বা লেনদেনের বিস্তারিত থেকে Contact Support বাটনে ক্লিক করলে আপনার আইডিসহ এক্সচেঞ্জ টিকিট সিস্টেম খুলবে।',
        sortOrder: 12,
      },
    ];
    await prisma.faqItem.createMany({
      data: faqs.map((f) => ({ ...f, status: CmsStatus.PUBLISHED })),
    });
  }

  // 10. MyloraStake Global Site Settings, Homepage & Navigation
  await prisma.siteSettings.upsert({
    where: { id: 'default' },
    update: {},
    create: {
      id: 'default',
      siteName: 'MyloraStake',
      contactEmail: 'support@mylorastake.com',
      socialLinksJson: {
        twitter: 'https://x.com/mylorastake',
        telegram: 'https://t.me/mylorastake',
        discord: 'https://discord.gg/mylorastake',
      },
      footerInfo: '© 2026 MyloraStake. Institutional custodial staking integrated with your exchange.',
      maintenanceEnabled: false,
      maintenanceNotice: null,
      seoTitleDefault: 'MyloraStake — Custodial Crypto Staking Platform',
      seoDescriptionDefault:
        'Stake eligible exchange cryptocurrencies transparently with institutional validators.',
      sessionTtlMinutes: 480,
      requireAdmin2fa: false,
    },
  });

  await prisma.cmsHomepageConfig.upsert({
    where: { id: 'default' },
    update: {},
    create: {
      id: 'default',
      heroTitle: 'Simple, Transparent Crypto Staking Inside Your Exchange Custody',
      heroDescription:
        'Earn protocol staking rewards on eligible exchange assets with institutional validators, clear fee disclosures, and automatic principal return.',
      ctaText: 'Explore Staking',
      ctaLink: '/explore',
      sectionsJson: [
        {
          title: 'Exchange Custody & 2FA',
          description: 'No separate passwords or seed phrases. Every stake requires exchange 2FA.',
        },
        {
          title: 'Automatic Reward Tracking',
          description: 'Protocol rewards are synchronized from institutional validators.',
        },
        {
          title: 'Clear Conditions & Risks',
          description: 'Review unbonding durations, slashing risk, and net APY estimates.',
        },
      ],
      featuredJson: ['ETH', 'SOL', 'DOT', 'ATOM'],
      statsJson: [
        { label: 'Supported Networks', value: '4' },
        { label: 'Custody Model', value: 'Exchange HSM' },
        { label: 'Reward Distribution', value: 'Automated' },
      ],
      footerText: 'Security Notice: MyloraStake will never ask for private keys or seed phrases.',
    },
  });

  const navCount = await prisma.cmsNavigationItem.count();
  if (navCount === 0) {
    await prisma.cmsNavigationItem.createMany({
      data: [
        { location: 'HEADER', label: 'Dashboard', href: '/dashboard', sortOrder: 1, isVisible: true },
        { location: 'HEADER', label: 'Explore Staking', href: '/explore', sortOrder: 2, isVisible: true },
        { location: 'HEADER', label: 'My Staking', href: '/staking', sortOrder: 3, isVisible: true },
        { location: 'HEADER', label: 'Rewards', href: '/rewards', sortOrder: 4, isVisible: true },
        { location: 'FOOTER', label: 'About', href: '/about', sortOrder: 1, isVisible: true },
        { location: 'FOOTER', label: 'Security', href: '/security', sortOrder: 2, isVisible: true },
        { location: 'FOOTER', label: 'Transparency', href: '/transparency', sortOrder: 3, isVisible: true },
        { location: 'FOOTER', label: 'Terms', href: '/staking-terms', sortOrder: 4, isVisible: true },
      ],
    });
  }

  console.log('Seed completed successfully.');
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
