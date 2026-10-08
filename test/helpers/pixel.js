// Runs the Meta Pixel snippet from a rendered page in an isolated sandbox and returns the fbq calls it made, in order.
// fbevents.js is never downloaded, so every call stays in fbq.queue where the test can read it. Running the script
// also proves it is valid JavaScript.
const vm = require('node:vm');

const pixelScript = (html) => {
  const blocks = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  return blocks.find((code) => code.includes('fbevents.js')) || null;
};

const runPixelScript = (html) => {
  const code = pixelScript(html);
  if (!code) return null;
  const loaded = [];
  const sandbox = {
    document: {
      createElement: (tag) => ({ tag }),
      getElementsByTagName: () => [{ parentNode: { insertBefore: (el) => loaded.push(el.src) } }],
    },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  // JSON round trip turns sandbox objects into plain objects of this realm, so deepStrictEqual can compare them.
  const calls = JSON.parse(JSON.stringify(sandbox.fbq.queue.map((args) => Array.from(args))));
  return { calls, loaded: JSON.parse(JSON.stringify(loaded)) };
};

module.exports = { pixelScript, runPixelScript };
