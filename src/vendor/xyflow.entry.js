import cssText from '@xyflow/react/dist/style.css';

let cachedXyFlow = null;

function initXyFlow(React, ReactDOM) {
  if (React && typeof globalThis !== 'undefined' && !globalThis.React) {
    try { globalThis.React = React; } catch (_) {}
  }
  if (!cachedXyFlow) {
    cachedXyFlow = require('@xyflow/react');
  }
  return { ...cachedXyFlow, cssText };
}

module.exports = initXyFlow;
module.exports.default = initXyFlow;
module.exports.initXyFlow = initXyFlow;
