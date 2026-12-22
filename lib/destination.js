import { validHost, validPort } from '../public/endpoint.js';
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
