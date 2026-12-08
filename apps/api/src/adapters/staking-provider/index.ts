import { env } from '../../config/env';
import { HttpStakingProviderAdapter } from './http-provider.adapter';
import type { IStakingProviderAdapter } from './provider.interface';
import { SandboxStakingProviderAdapter } from './sandbox-provider.adapter';

export * from './provider.interface';

export const stakingProviderAdapter: IStakingProviderAdapter =
  env.ADAPTER_MODE === 'sandbox'
    ? new SandboxStakingProviderAdapter()
    : new HttpStakingProviderAdapter();
