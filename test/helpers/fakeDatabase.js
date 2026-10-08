// Stands in for src/config/database in tests that must not touch PostgreSQL. Require this file BEFORE the code under
// test: it puts a fake module in Node's require cache, so `require('../config/database')` gets this fake instead.
// Tests choose what the fake answers and read back the statements it received.
const { buatKunci, hashKunci } = require('../../src/utils/integrasiKunci');

const target = require.resolve('../../src/config/database');

const state = {
  clients: [], // rows of api_clients: { id, name, key_hash, allowed_ips }
  log: [], // rows written to api_access_log
  statements: [], // every { sql, params } received
  failKeyLookup: false,
};

const query = async (text, params = []) => {
  const sql = String(text);
  state.statements.push({ sql, params });
  if (/FROM api_clients WHERE key_hash/.test(sql)) {
    if (state.failKeyLookup) throw new Error('database tidak bisa dihubungi');
    return { rows: state.clients.filter((c) => c.key_hash === params[0]) };
  }
  if (/INSERT INTO api_access_log/.test(sql)) {
    const [clientId, endpoint, status, rowCount, ip] = params;
    state.log.push({ clientId, endpoint, status, rowCount, ip });
    return { rows: [] };
  }
  if (/SELECT now\(\) AS t/.test(sql)) return { rows: [{ t: new Date() }] };
  return { rows: [] };
};

require.cache[target] = { id: target, filename: target, loaded: true, exports: { query, pool: { end: async () => {} } } };

// Adds a client and returns its plain key, the way scripts/api-client.js hands it out.
const addClient = ({ id, name = `Klien ${id}`, allowedIps = null }) => {
  const key = buatKunci();
  state.clients.push({ id, name, key_hash: hashKunci(key), allowed_ips: allowedIps });
  return key;
};

module.exports = { state, query, addClient };
