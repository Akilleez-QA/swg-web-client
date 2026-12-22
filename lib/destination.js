import { validHost, validPort } from '../public/endpoint.js';
import { relayPolicy } from './udp-relay.js';
import { LoginError } from './login.js';

// The browser selects one numeric SWG host. Never use a host advertised by a galaxy.
export function destination(defaults, selected) {
  if (selected === undefined) selected = defaults;
  if (!selected || typeof selected !== 'object' || Array.isArray(selected) ||
      !Object.hasOwn(selected, 'host') || !Object.hasOwn(selected, 'port')) {
    throw new LoginError('invalidServer');
  }
  const { host, port } = selected;
  if (!validHost(host) || !validPort(port) ||
      (selected !== defaults && Object.keys(selected).some(k => k !== 'host' && k !== 'port'))) {
    throw new LoginError('invalidServer');
  }
  // Retain the port check when connecting to the managed Docker instance.
  if (host === defaults?.host && port === defaults.port) return defaults;
  return { host, port };
}

// NET-24: native connects to the ConnectionServer address a galaxy advertises in
// LoginClusterStatus, which may be another host than the LoginServer. The gateway follows it only
// when it is the login host itself or an address the relay already trusts (loopback, private
// ranges, the operator's SWG_UDP_ALLOW list), so a galaxy cannot point the gateway at an
// arbitrary public host. Anything else (a host name, a public address outside the list) falls
// back to the login host, as before.
export function connectionHost(loginHost, advertised, allowList = []) {
  if (typeof advertised !== 'string') return loginHost;
  const address = advertised.trim();
  if (!address || address === loginHost) return loginHost;
  if (!validHost(address) || !relayPolicy(allowList)(address)) return loginHost;
  return address;
}
