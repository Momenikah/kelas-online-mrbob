// Preloaded into the app under test (node --require). It stands in for the internet: a Meta Conversions API call is
// answered with a fake success, any other call to a host outside this machine fails, and both are printed as one
// UJI_KELUAR line of JSON so the test can see exactly what the app tried to send, and prove nothing else left.
const realFetch = globalThis.fetch;
const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);

globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (LOCAL.has(url.hostname)) return realFetch(input, init);
  let body = init.body || null;
  try { body = body ? JSON.parse(body) : null; } catch (err) { /* not JSON, keep the text */ }
  const record = { host: url.hostname, path: url.pathname, query: Object.fromEntries(url.searchParams), body };
  process.stdout.write(`UJI_KELUAR ${JSON.stringify(record)}\n`);
  if (url.hostname === 'graph.facebook.com') {
    return new Response(JSON.stringify({ events_received: 1, fbtrace_id: 'uji' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  throw new Error(`uji: panggilan keluar ke ${url.hostname} diblokir`);
};
