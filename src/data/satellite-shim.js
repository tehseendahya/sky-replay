// satellite.js 7's entry point also re-exports a WebAssembly build that needs
// Node. The app only needs the pure-JS SGP4 path, so Metro maps 'satellite.js'
// here (see metro.config.js). Node (tests, simulator) uses the real entry.
export { twoline2satrec } from '../../node_modules/satellite.js/dist/io.js';
export { propagate, gstime } from '../../node_modules/satellite.js/dist/propagation.js';
export { degreesToRadians, eciToEcf, ecfToLookAngles } from '../../node_modules/satellite.js/dist/transforms.js';
