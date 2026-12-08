-- Add COSMOS ecosystem + chain identifier & Bech32 prefix metadata for Cosmos/Keplr networks
ALTER TYPE "ChainEcosystem" ADD VALUE IF NOT EXISTS 'COSMOS';

ALTER TABLE "staking_networks"
  ADD COLUMN IF NOT EXISTS "chain_identifier" TEXT,
  ADD COLUMN IF NOT EXISTS "bech32_prefix" TEXT;
