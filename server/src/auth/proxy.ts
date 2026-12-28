import { BlockList, isIP } from "node:net";
import type { FieldError } from "../api/problem.ts";
import type { Documents } from "../settings/documents.ts";

/** Reverse-proxy login. */
export interface ReverseProxy {
  enabled: boolean;
  /** Addresses or CIDR ranges whose X-Forwarded-* headers are believed, whether or not `enabled` is on. */
  trusted_proxies: string[];
  header: string;
}

export const reverseProxyKey = "reverse_proxy";

export function reverseProxy(documents: Documents): ReverseProxy {
  return (
    documents.get<ReverseProxy>(reverseProxyKey) ?? {
      enabled: false,
      trusted_proxies: [],
      header: "Remote-User",
    }
  );
}

// An IPv4 address as a dual-stack socket names it is that IPv4 address.
const unmapped = (ip: string) =>
  ip.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, "");
const familyOf = (ip: string) => (isIP(ip) === 6 ? "ipv6" : "ipv4");

function parseRange(
  entry: string,
): { address: string; prefix: number | null } | null {
  const [address = "", prefix, ...rest] = entry.split("/");
  const version = isIP(address);
  if (!version || rest.length) return null;
  if (prefix === undefined) return { address, prefix: null };
  return /^\d{1,3}$/.test(prefix) &&
    Number(prefix) <= (version === 4 ? 32 : 128)
    ? { address, prefix: Number(prefix) }
    : null;
}

export function trusts(proxy: ReverseProxy, ip: string): boolean {
  const address = unmapped(ip);
  if (!isIP(address)) return false;
  const family = familyOf(address);
  const list = new BlockList();
  for (const entry of proxy.trusted_proxies) {
    const range = parseRange(entry);
    if (!range) continue;
    const base =
      range.prefix === null ? unmapped(range.address) : range.address;
    // BlockList reads an IPv4 address as an IPv6 one too, so a short IPv6 range would take in every IPv4 client.
    if (familyOf(base) !== family) continue;
    if (range.prefix === null) list.addAddress(base, family);
    else list.addSubnet(base, range.prefix, family);
  }
  return list.check(address, family);
}

/** The socket's address, or behind a trusted proxy the right-most X-Forwarded-For address that is not one itself. */
export function clientIp(
  proxy: ReverseProxy,
  socket: string,
  forwardedFor: string | null,
): string {
  if (!forwardedFor || !trusts(proxy, socket)) return socket;
  const hops = forwardedFor.split(",").map((hop) => hop.trim());
  return (
    hops.findLast((hop) => isIP(unmapped(hop)) && !trusts(proxy, hop)) ?? socket
  );
}

export function checkReverseProxy(proxy: ReverseProxy): FieldError[] {
  if (!/^[A-Za-z0-9-]+$/.test(proxy.header))
    return [
      {
        field: "header",
        code: "invalid",
        message: "header must be a plain header name such as Remote-User",
      },
    ];
  if (proxy.enabled && !proxy.trusted_proxies.length)
    return [
      {
        field: "trusted_proxies",
        code: "required",
        message: "name at least one trusted proxy address before enabling",
      },
    ];
  const bad = proxy.trusted_proxies.find((entry) => !parseRange(entry));
  return bad === undefined
    ? []
    : [
        {
          field: "trusted_proxies",
          code: "invalid",
          message: `${bad} is not an IP address or CIDR range`,
        },
      ];
}
