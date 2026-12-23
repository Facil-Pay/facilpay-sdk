import { Networks, SorobanRpc } from '@stellar/stellar-sdk';

/**
 * Shared network configuration for the FacilPay contract bindings.
 *
 * Every contract (`PaymentContract`, `EscrowContract`, `RefundContract`)
 * resolves its network passphrase and Soroban RPC endpoint through this
 * module, so the settings for one network can never leak into another.
 */

export type FacilPayNetwork = 'mainnet' | 'testnet' | 'futurenet' | 'local';

export interface FacilPayNetworkConfig {
  /** Stellar network passphrase used to sign and decode transactions. */
  networkPassphrase: string;
  /**
   * Public Soroban RPC endpoint used when no `rpcUrl` is passed. `undefined`
   * when there is no public default, in which case `rpcUrl` is required.
   */
  defaultRpcUrl?: string;
}

/**
 * Passphrase and default RPC endpoint per network.
 *
 * `mainnet` has no default: the Stellar Development Foundation does not run a
 * public mainnet Soroban RPC endpoint, so pass the `rpcUrl` of your provider.
 */
export const FACILPAY_NETWORKS: Readonly<Record<FacilPayNetwork, FacilPayNetworkConfig>> = {
  mainnet: {
    networkPassphrase: Networks.PUBLIC,
  },
  testnet: {
    networkPassphrase: Networks.TESTNET,
    defaultRpcUrl: 'https://soroban-testnet.stellar.org',
  },
  futurenet: {
    networkPassphrase: Networks.FUTURENET,
    defaultRpcUrl: 'https://rpc-futurenet.stellar.org',
  },
  local: {
    networkPassphrase: Networks.STANDALONE,
    defaultRpcUrl: 'http://localhost:8000/soroban/rpc',
  },
};

function getNetworkConfig(network: FacilPayNetwork): FacilPayNetworkConfig {
  const config = Object.prototype.hasOwnProperty.call(FACILPAY_NETWORKS, network)
    ? FACILPAY_NETWORKS[network]
    : undefined;
  if (!config) {
    throw new Error(
      `Unknown network "${String(network)}". Expected one of: ${Object.keys(FACILPAY_NETWORKS).join(', ')}.`,
    );
  }
  return config;
}

/** Returns `override` when given, otherwise the passphrase of `network`. */
export function resolveNetworkPassphrase(network: FacilPayNetwork, override?: string): string {
  const config = getNetworkConfig(network);
  return override ?? config.networkPassphrase;
}

/**
 * Returns `override` when given, otherwise the default RPC endpoint of
 * `network`. Throws when the network has no public default.
 */
export function resolveRpcUrl(network: FacilPayNetwork, override?: string): string {
  const config = getNetworkConfig(network);
  const rpcUrl = override ?? config.defaultRpcUrl;
  if (!rpcUrl) {
    throw new Error(
      `No default Soroban RPC URL for network "${network}". Pass \`rpcUrl\` with the endpoint of your RPC provider.`,
    );
  }
  return rpcUrl;
}

/** Creates a Soroban RPC client, allowing plain HTTP for `http://` endpoints (e.g. `local`). */
export function createRpcServer(rpcUrl: string): SorobanRpc.Server {
  return new SorobanRpc.Server(rpcUrl, { allowHttp: rpcUrl.startsWith('http://') });
}
