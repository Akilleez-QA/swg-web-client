// The operator supplies the native client. A Memory64 import by itself says
// nothing about which terrain implementation that build includes. Look for
// the complete setting vocabulary and the matching terrain shader together.
// This is a compatibility hint, never a claim that a draw used the program.
export const ENVIRONMENT_TAIL = 4 * 1024 * 1024;
export const MAX_PROFILE_BYTES = 1024;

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

const makeMarker = key => {
  const needle = Buffer.from(key + '\0');
  const framed = Buffer.from('\0' + key + '\0');
  return { needle, framed };
};
const hasMarker = (tail, { needle, framed }, requireLeadingNul = false) =>
  (!requireLeadingNul && tail.length >= needle.length && tail.subarray(0, needle.length).equals(needle)) ||
  tail.includes(framed);

const markers = profile.flatMap(([section, values]) => [section, ...Object.keys(values)])
  .map(makeMarker);
const terrainShader = ['vec2 tileOffset(', 'vec4 terrainValue('];

export function environmentPreset(tail, options) {
  if (!Buffer.isBuffer(tail) || tail.length > ENVIRONMENT_TAIL) return null;
  const requireLeadingNul = Boolean(options?.truncated) || tail.length >= ENVIRONMENT_TAIL;
  if (markers.some(marker => !hasMarker(tail, marker, requireLeadingNul))) return null;
  const searchFrom = requireLeadingNul ? tail.indexOf(0) + 1 : 0;
  let index = tail.indexOf(terrainShader[0], searchFrom);
  while (index >= 0) {
    const end = tail.indexOf(0, index);
    if (end < 0) return null;
    const shader = tail.subarray(tail.lastIndexOf(0, index) + 1, end);
    if (shader.includes(terrainShader[1])) break;
    index = tail.indexOf(terrainShader[0], end + 1);
  }
  if (index < 0) return null;
  // Only these values can reach the launcher. No caller-provided cfg input.
  const terrain = profile.map(([section, values]) => '[' + section + ']\n' +
    Object.entries(values).map(([key, value]) => key + '=' + value + '\n').join('')).join('\n');
  if (Buffer.byteLength(terrain) > MAX_PROFILE_BYTES) {
    throw RangeError(`terrain profile exceeds ${MAX_PROFILE_BYTES} bytes`);
  }
  return terrain;
}

// Require the complete lighting chain. Some older clients have just the
// terrain code and several of the same config keys.
const materialSettings = [
  'remasterBump', 'remasterBrdf', 'remasterLighting', 'sceneRadiance',
  'farProgramLighting', 'leafTransmission', 'leafContinuity', 'surfaceResponse',
  'canopyLighting', 'leafProjectedLobe', 'stockMaterialFeatures', 'mipRoughness',
  'surfaceMaskFiltering', 'masonryIrradiance', 'masonryFilter', 'masonryInteriors',
  'windowIrradiance', 'signedMasonrySky', 'masonryRelief', 'masonryLedgeGuard',
  'masonryDistrictTrim', 'masonryDistricts', 'lampEmissionShoulder',
];
const materialMarkerEntries = materialSettings.map(makeMarker);
const materialShader = [
  'float surfaceRoughness(', 'vec3 surfaceSpecular(', 'AK_MASONRY_IRRADIANCE',
  'AK_SCENE_RADIANCE', 'AK_MIP_ROUGHNESS', 'defined(AK_LEAF_CONTINUITY)',
];

export function environmentProfiles(tail, options) {
  const terrain = environmentPreset(tail, options);
  const ordinary = { terrain, materials: null };
  if (!terrain) return ordinary;
  const requireLeadingNul = Boolean(options?.truncated) || tail.length >= ENVIRONMENT_TAIL;
  if (materialMarkerEntries.some(marker => !hasMarker(tail, marker, requireLeadingNul))) return ordinary;
  // Scattered strings from unrelated shaders are insufficient. All markers
  // must occur in the same null-terminated material program.
  const searchFrom = requireLeadingNul ? tail.indexOf(0) + 1 : 0;
  let at = tail.indexOf(materialShader[0], searchFrom);
  let matched = false;
  while (at >= 0) {
    const end = tail.indexOf(0, at);
    if (end < 0) return ordinary;
    const shader = tail.subarray(tail.lastIndexOf(0, at) + 1, end);
    if (materialShader.every(code => shader.includes(code))) {
      matched = true;
      break;
    }
    at = tail.indexOf(materialShader[0], end + 1);
  }
  if (!matched) return ordinary;
  // Append to the final NextGen/Materials section of the terrain profile.
  const materials = terrain + materialSettings.map(k => k + '=1\n').join('');
  if (Buffer.byteLength(materials) > MAX_PROFILE_BYTES) {
    throw RangeError(`materials profile exceeds ${MAX_PROFILE_BYTES} bytes`);
  }
  return { terrain, materials };
}
