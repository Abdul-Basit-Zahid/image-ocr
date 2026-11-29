// Stops the Actor from fetching private or local network addresses (SSRF protection).
// The check runs inside the DNS lookup that the connection itself uses, so the address that is
// checked is the address that is connected to, on the first request and on every redirect.

import dns from 'node:dns';
import net from 'node:net';

const blocked = new net.BlockList();
for (const [address, prefix] of [
    ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
    ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
    ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) blocked.addSubnet(address, prefix, 'ipv4');

// IPv6: only global unicast (2000::/3) is allowed, minus the ranges that can wrap an IPv4 address.
// That leaves out ::1, ::, ::ffff:a.b.c.d (in any spelling), NAT64, link-local and unique-local.
const globalV6 = new net.BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
const wrappedV6 = new net.BlockList();
for (const [address, prefix] of [['2001::', 32], ['2001:db8::', 32], ['2002::', 16]]) wrappedV6.addSubnet(address, prefix, 'ipv6');

export function isPrivateAddress(ip) {
    if (net.isIPv4(ip)) return blocked.check(ip, 'ipv4');
    if (net.isIPv6(ip)) return !globalV6.check(ip, 'ipv6') || wrappedV6.check(ip, 'ipv6');
    return true; // not an IP address at all
}

function refused(host) {
    const error = new Error(`"${host}" points to a private network address, which is not allowed.`);
    error.code = 'PRIVATE_ADDRESS';
    return error;
}

/** Checks everything that can be checked from the text of the URL. Host names are checked by `guardedLookup`. */
export function assertUrl(url, { allowPrivate = false } = {}) {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        const error = new Error(`Only http and https links are supported, got "${url.protocol}".`);
        error.code = 'BAD_URL';
        throw error;
    }
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (!allowPrivate && net.isIP(host) && isPrivateAddress(host)) throw refused(host);
}

/** A drop-in `lookup` for http.request that fails when a name resolves to a private address. */
export function guardedLookup({ allowPrivate = false, resolve = dns.lookup } = {}) {
    return (hostname, options, callback) => {
        resolve(hostname, { ...options, all: true }, (err, addresses) => {
            if (err) return callback(err);
            if (!allowPrivate && addresses.some((a) => isPrivateAddress(a.address))) return callback(refused(hostname));
            if (options.all) return callback(null, addresses);
            return callback(null, addresses[0].address, addresses[0].family);
        });
    };
}
