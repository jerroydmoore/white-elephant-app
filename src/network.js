import { networkInterfaces } from 'node:os';

/** This computer's address on the local network, or null when offline. */
export function lanAddress(interfaces = networkInterfaces()) {
  const candidates = Object.entries(interfaces).flatMap(([name, addresses]) =>
    addresses
      .filter((a) => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.'))
      .map((a) => ({ name, address: a.address })),
  );
  // Prefer real Wi-Fi/Ethernet adapters over VPN and virtual machine ones.
  const physical = candidates.find(({ name }) => /^(en|eth|wl|wi-?fi)/i.test(name));
  return (physical ?? candidates[0])?.address ?? null;
}
