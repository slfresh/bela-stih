import WsWebSocket from 'ws';

/**
 * For the smokes that seat several players at one PUBLIC table from one
 * machine: colyseus.js, sending an X-Real-IP of the test's choosing. Import
 * the Client from here, never from colyseus.js beside it.
 */

// The address each client claims to come from. Colyseus reads the address off
// both the matchmake HTTP call and the socket upgrade (X-Real-IP first), so the
// header goes on both: colyseus.js posts through the global fetch and opens its
// socket through globalThis.WebSocket - both bound when the SDK loads, which
// is why the swap comes before the import.
let claimedIp = '10.1.0.1';
class SpoofingWebSocket extends WsWebSocket {
  constructor(url: string | URL, protocols?: string | string[] | WsWebSocket.ClientOptions) {
    // ws takes an object second argument as its options: merge the header into whatever the SDK passed.
    const isProto = typeof protocols === 'string' || Array.isArray(protocols);
    const opts = (!isProto && protocols && typeof protocols === 'object' ? protocols : {}) as WsWebSocket.ClientOptions;
    super(url, isProto ? (protocols as string | string[]) : undefined, { ...opts, headers: { ...(opts.headers ?? {}), 'x-real-ip': claimedIp } });
  }
}
(globalThis as { WebSocket: unknown }).WebSocket = SpoofingWebSocket;
const realFetch = globalThis.fetch;
globalThis.fetch = ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
  const headers = new Headers(init?.headers ?? {});
  headers.set('x-real-ip', claimedIp);
  return realFetch(input, { ...init, headers });
}) as typeof fetch;
const { Client } = await import('colyseus.js');

/** Every request and socket from now on claims to come from here. */
export function claimIp(ip: string): void {
  claimedIp = ip;
}

export { Client };
