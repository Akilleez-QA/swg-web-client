// The operator supplies the native client. A Memory64 import by itself says
// nothing about which terrain implementation that build includes. Look for
// the complete setting vocabulary and the matching terrain shader together.
// This is a compatibility hint, never a claim that a draw used the program.
export const ENVIRONMENT_TAIL = 4 * 1024 * 1024;

const profile = [
  ['ClientTerrain', {
    distanceFogPercent: 85, outdoorSkyFillPercent: 1, outdoorKeySeparationPercent: 90,
    materialRepeat: 1, keepMaterialVariants: 1, terrainFanNormals: 1, cloudHorizon: 1,
    terrainHexBlend: 1, terrainLandscape: 1, terrainFlightResponse: 1,
    terrainReliefFilter: 1, terrainDetailContinuity: 1, terrainPreserveVariance: 1,
  }],
  ['NextGen/Renderer', { anisotropyLevel: 16 }],
  ['NextGen/Materials', { groundIrradiance: 1, groundFilter: 1, groundFilterMode: 4 }],
];

const markers = profile.flatMap(([section, values]) => [section, ...Object.keys(values)])
  .map(key => key + '\0');
const terrainShader = ['vec2 tileOffset(', 'vec4 terrainValue('];

export function environmentPreset(tail) {
  if (!Buffer.isBuffer(tail) || tail.length > ENVIRONMENT_TAIL ||
      markers.some(key => !tail.includes(key))) return null;
  const index = tail.indexOf(terrainShader[0]);
  if (index < 0) return null;
  const end = tail.indexOf(0, index);
  if (end < 0 || !tail.subarray(index, end).includes(terrainShader[1])) return null;
  // Only these values can reach the launcher. No caller-provided cfg input.
  return profile.map(([section, values]) => '[' + section + ']\n' +
    Object.entries(values).map(([key, value]) => key + '=' + value + '\n').join('')).join('\n');
}
