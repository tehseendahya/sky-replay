const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

const satelliteShim = path.resolve(__dirname, 'src/data/satellite-shim.js');
const upstream = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === 'satellite.js') return { type: 'sourceFile', filePath: satelliteShim };
  return (upstream ?? context.resolveRequest)(context, moduleName, platform);
};

module.exports = config;
