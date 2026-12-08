import { env } from '../../config/env';
import type { IExchangeAdapter } from './exchange.interface';
import { HttpExchangeAdapter } from './http-exchange.adapter';
import { SandboxExchangeAdapter } from './sandbox-exchange.adapter';

export * from './exchange.interface';

export const exchangeAdapter: IExchangeAdapter =
  env.ADAPTER_MODE === 'sandbox' ? new SandboxExchangeAdapter() : new HttpExchangeAdapter();
