import { Networks, SorobanRpc, StrKey } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import { EscrowContract } from './escrow';
import {
  FACILPAY_NETWORKS,
  resolveNetworkPassphrase,
  resolveRpcUrl,
  type FacilPayNetwork,
} from './network';
import { PaymentContract } from './payment';
import { RefundContract } from './refund';

const CONTRACT_ID = StrKey.encodeContract(Buffer.alloc(32));
const CUSTOM_RPC = 'https://rpc.example.com';
const CUSTOM_PASSPHRASE = 'Custom Network ; 2026';

const EXPECTED: Record<FacilPayNetwork, { passphrase: string; rpcUrl?: string }> = {
  mainnet: { passphrase: Networks.PUBLIC },
  testnet: { passphrase: Networks.TESTNET, rpcUrl: 'https://soroban-testnet.stellar.org' },
  futurenet: { passphrase: Networks.FUTURENET, rpcUrl: 'https://rpc-futurenet.stellar.org' },
  local: { passphrase: Networks.STANDALONE, rpcUrl: 'http://localhost:8000/soroban/rpc' },
};

const NETWORKS = Object.keys(EXPECTED) as FacilPayNetwork[];

describe('shared network config', () => {
  it.each(NETWORKS)('%s has the expected passphrase and default RPC URL', (network) => {
    expect(FACILPAY_NETWORKS[network].networkPassphrase).toBe(EXPECTED[network].passphrase);
    expect(FACILPAY_NETWORKS[network].defaultRpcUrl).toBe(EXPECTED[network].rpcUrl);
  });

  it('prefers explicit overrides', () => {
    expect(resolveNetworkPassphrase('testnet', CUSTOM_PASSPHRASE)).toBe(CUSTOM_PASSPHRASE);
    expect(resolveRpcUrl('mainnet', CUSTOM_RPC)).toBe(CUSTOM_RPC);
  });

  it('throws a clear error when mainnet has no rpcUrl', () => {
    expect(() => resolveRpcUrl('mainnet')).toThrow(/No default Soroban RPC URL for network "mainnet"/);
  });

  it('throws on an unknown network', () => {
    expect(() => resolveNetworkPassphrase('moonnet' as FacilPayNetwork)).toThrow(/Unknown network/);
  });
});

const CONTRACTS = [
  ['PaymentContract', PaymentContract],
  ['RefundContract', RefundContract],
  ['EscrowContract', EscrowContract],
] as const;

describe.each(CONTRACTS)('%s network resolution', (_name, Ctor) => {
  const defaultNetworks = NETWORKS.filter((n) => EXPECTED[n].rpcUrl !== undefined);

  it.each(defaultNetworks)('uses the %s defaults when rpcUrl is omitted', (network) => {
    const contract = new Ctor({ contractId: CONTRACT_ID, network });
    expect(contract.network).toBe(network);
    expect(contract.rpcUrl).toBe(EXPECTED[network].rpcUrl);
    expect(contract.networkPassphrase).toBe(EXPECTED[network].passphrase);
  });

  it('throws on mainnet without rpcUrl', () => {
    expect(() => new Ctor({ contractId: CONTRACT_ID, network: 'mainnet' })).toThrow(
      /Pass `rpcUrl`/,
    );
  });

  it('uses the mainnet passphrase with a custom rpcUrl', () => {
    const contract = new Ctor({ contractId: CONTRACT_ID, network: 'mainnet', rpcUrl: CUSTOM_RPC });
    expect(contract.rpcUrl).toBe(CUSTOM_RPC);
    expect(contract.networkPassphrase).toBe(Networks.PUBLIC);
  });

  it('accepts a networkPassphrase override', () => {
    const contract = new Ctor({
      contractId: CONTRACT_ID,
      network: 'testnet',
      networkPassphrase: CUSTOM_PASSPHRASE,
    });
    expect(contract.networkPassphrase).toBe(CUSTOM_PASSPHRASE);
  });
});

describe('EscrowContract', () => {
  it('defaults to testnet', () => {
    const escrow = new EscrowContract({ contractId: CONTRACT_ID });
    expect(escrow.network).toBe('testnet');
    expect(escrow.networkPassphrase).toBe(Networks.TESTNET);
  });

  it('does not require rpcUrl on mainnet when a server is given', () => {
    const server = new SorobanRpc.Server(CUSTOM_RPC);
    const escrow = new EscrowContract({ contractId: CONTRACT_ID, network: 'mainnet', server });
    expect(escrow.rpcUrl).toBeUndefined();
    expect(escrow.networkPassphrase).toBe(Networks.PUBLIC);
  });
});
