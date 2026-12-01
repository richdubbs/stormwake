/** The addresses of this PC that a friend might type. Read from the network adapters only: no outside service. */
import { networkInterfaces, type NetworkInterfaceInfo } from 'node:os';
import { classifyAddress } from '../src/net/room/limits';
import { ALL_INTERFACES, type ListenAddress } from './wsHost';

export interface HostAddresses {
  /** Every other IPv4 address. Usually the home network, but it can be a public one: see isPrivateIPv4. */
  lan: string[];
  /** 100.64.0.0/10: a Tailscale address, or the inside of a provider's carrier-grade NAT. */
  shared: string[];
}

/** 10/8, 172.16/12 and 192.168/16, the private ranges. Only these may be called a home-network address. */
export function isPrivateIPv4(address: string): boolean {
  const [first, second] = address.split('.').map(Number);
  return first === 10 || (first === 172 && second! >= 16 && second! <= 31) || (first === 192 && second === 168);
}

/** What a client accepts in a welcome message. */
const ADDRESS_MAX = 12;
const ADDRESS_LENGTH_MAX = 64;

export function readHostAddresses(
  interfaces: NodeJS.Dict<NetworkInterfaceInfo[]> = networkInterfaces(),
): HostAddresses {
  const lan = new Set<string>();
  const shared = new Set<string>();
  for (const adapter of Object.values(interfaces)) {
    for (const info of adapter ?? []) {
      if (info.family !== 'IPv4' || info.internal || info.address.startsWith('169.254.')) continue;
      const [first, second] = info.address.split('.').map(Number);
      (first === 100 && second! >= 64 && second! <= 127 ? shared : lan).add(info.address);
    }
  }
  return { lan: [...lan], shared: [...shared] };
}

/** The addresses to put in the host's welcome, given where the server listens. At most 12, of at most 64 characters. */
export function advertisedAddresses(listen: ListenAddress, found: HostAddresses): string[] {
  const all = listen === ALL_INTERFACES
    ? [...found.lan, ...found.shared]
    : classifyAddress(listen)?.loopback ? [] : [listen];
  return all.filter((a) => a.length <= ADDRESS_LENGTH_MAX).slice(0, ADDRESS_MAX);
}
