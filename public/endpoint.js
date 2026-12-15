// Both the form and the gateway accept a single numeric IPv4 destination.
export function validHost(host) {
  if (typeof host !== 'string' || host.length > 15) return false;
  const parts = host.split('.');
  return parts.length === 4 && parts.every(part => /^(0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255)
    && Number(parts[0]) > 0 && Number(parts[0]) < 224
    && !host.startsWith('169.254.') && parts[3] !== '255';
}

export function validPort(port) {
  return Number.isInteger(port) && port > 0 && port <= 65535;
}
