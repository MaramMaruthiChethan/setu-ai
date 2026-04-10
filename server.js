const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const url = require('url');

const port = Number(process.env.PORT) || 4173;
const host = process.env.HOST || '127.0.0.1';
const root = __dirname;
// Minimal .env reader (avoids extra deps)
const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  const lines = fs.readFileSync(envPath, 'utf8').split('\n');
  lines.forEach(line => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) return;
    const [k, ...rest] = trimmed.split('=');
    if (!process.env[k]) process.env[k] = rest.join('=').trim();
  });
}

const SECRET = process.env.SETUAI_SECRET || 'setuai-demo-secret-change-this';
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || '';
const LOG_DIR = path.join(__dirname, 'logs');
fs.mkdirSync(LOG_DIR, { recursive: true });
const LOG_FILE = path.join(LOG_DIR, 'queries.log');

const mime = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
};

// Load data
const dataPath = path.join(root, 'data', 'sample-data.json');
let records = [];
try {
  const raw = fs.readFileSync(dataPath, 'utf8');
  records = JSON.parse(raw).records || [];
} catch (e) {
  console.error('Failed to read sample data:', e.message);
}

// Seed users (hashed)
function hashPassword(password, salt) {
  const hash = crypto.scryptSync(password, salt, 32);
  return hash.toString('hex');
}
function makeUser(department, password) {
  const salt = crypto.randomBytes(16).toString('hex');
  return { department, salt, hash: hashPassword(password, salt) };
}
const users = [
  makeUser('Agriculture', 'agri123'),
  makeUser('Education', 'edu123'),
  makeUser('Urban Housing', 'house123'),
];

// Token helpers (compact JWT-like)
function signToken(payload) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

function verifyToken(token) {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [h, b, sig] = parts;
  const expected = crypto.createHmac('sha256', SECRET).update(`${h}.${b}`).digest('base64url');
  if (!crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig))) return null;
  const payload = JSON.parse(Buffer.from(b, 'base64url').toString());
  if (payload.exp && Date.now() > payload.exp) return null;
  return payload;
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json', ...defaultHeaders() });
  res.end(JSON.stringify(body));
}

function defaultHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type,Authorization'
  };
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => {
      data += chunk;
      if (data.length > 1e6) {
        req.connection.destroy();
        reject(new Error('Body too large'));
      }
    });
    req.on('end', () => {
      if (!data) return resolve({});
      try {
        resolve(JSON.parse(data));
      } catch (e) {
        reject(new Error('Invalid JSON'));
      }
    });
  });
}

function normalizeKeyword(word) {
  if (!word) return '';
  let w = word.toLowerCase();
  const substitutions = {
    agricultural: 'agriculture',
    subsidies: 'subsidy',
    dues: 'due',
    beneficiaries: 'beneficiary',
    citizens: 'citizen'
  };
  if (substitutions[w]) w = substitutions[w];
  if (w.endsWith('ies')) w = w.slice(0, -3) + 'y';
  else if (w.endsWith('s') && w.length > 3) w = w.slice(0, -1);
  return w;
}

function runIntentSearch(nlq, role) {
  const normalized = (nlq || '').toLowerCase();
  let filtered = records;

  // Role-based guard
  filtered = filtered.filter(r => r.department === role);

  const wantsAll = /all|complete list|full list|entire|everything|list all|show all/.test(normalized);

  // Department hints (still intersected with role)
  const deptHints = [];
  if (normalized.includes('agricultur')) deptHints.push('Agriculture');
  if (normalized.includes('education')) deptHints.push('Education');
  if (normalized.includes('housing')) deptHints.push('Urban Housing');
  if (deptHints.length) filtered = filtered.filter(r => deptHints.includes(r.department));

  // Status / compliance intent
  const overMatch = normalized.match(/\b(over|greater than|>)\s*(\d{1,3})/);
  const underMatch = normalized.match(/\b(under|less than|<)\s*(\d{1,3})/);
  if (overMatch) {
    const num = parseInt(overMatch[2], 10);
    filtered = filtered.filter(r => r.taxDueDays > num);
  } else if (underMatch) {
    const num = parseInt(underMatch[2], 10);
    filtered = filtered.filter(r => r.taxDueDays < num);
  } else if (normalized.includes('pending') || normalized.includes('due') || normalized.includes('late')) {
    filtered = filtered.filter(r => r.taxDueDays > 0);
  } else if (normalized.includes('compliant') || normalized.includes('no dues') || normalized.includes('on time')) {
    filtered = filtered.filter(r => r.taxDueDays === 0);
  }

  // Keywords
  const stop = new Set([
    'show','list','which','who','that','have','has','with','and','the','for','over','under','days','greater','than','less','pending','compliant','late',
    'education','agriculture','housing','department','program','beneficiaries','citizens','citizen','property','tax','taxes','any'
  ]);
  const keywords = normalized
    .split(/\W+/)
    .map(normalizeKeyword)
    .filter(Boolean)
    .filter(w => w.length > 2 && !stop.has(w));
  if (keywords.length) {
    filtered = filtered.filter(r => {
      const blob = `${r.citizenId} ${r.department} ${r.program} ${r.region || ''}`.toLowerCase();
      return keywords.some(k => blob.includes(k));
    });
  } else if (wantsAll) {
    // no keyword narrowing if user asked for complete list
    filtered = filtered;
  }

  // If nothing matched after keyword filtering, fall back to role-scoped records
  if (!filtered.length) filtered = records.filter(r => r.department === role);

  return filtered;
}

async function interpretWithLLM(nlq, role) {
  if (!OPENAI_API_KEY) return null;
  const body = {
    model: 'gpt-4.1-mini',
    messages: [
      { role: 'system', content: 'Extract filters for citizen records. Respond JSON with fields: department (string), status ("late"|"pending"|"compliant"|null), overDays (number|null), underDays (number|null), keywords (array of strings).' },
      { role: 'user', content: nlq }
    ],
    response_format: { type: 'json_object' }
  };
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${OPENAI_API_KEY}`
    },
    body: JSON.stringify(body)
  });
  if (!res.ok) return null;
  const json = await res.json();
  try {
    return JSON.parse(json.choices[0].message.content);
  } catch {
    return null;
  }
}

function applyStructuredFilters(structured, role, limit, offset) {
  let filtered = records.filter(r => r.department === role);
  if (structured.department) filtered = filtered.filter(r => r.department.toLowerCase().includes(structured.department.toLowerCase()));
  if (structured.status === 'late' || structured.status === 'pending') filtered = filtered.filter(r => r.taxDueDays > 0);
  if (structured.status === 'compliant') filtered = filtered.filter(r => r.taxDueDays === 0);
  if (Number.isFinite(structured.overDays)) filtered = filtered.filter(r => r.taxDueDays > structured.overDays);
  if (Number.isFinite(structured.underDays)) filtered = filtered.filter(r => r.taxDueDays < structured.underDays);
  if (structured.keywords && structured.keywords.length) {
    filtered = filtered.filter(r => {
      const blob = `${r.citizenId} ${r.department} ${r.program} ${r.region || ''}`.toLowerCase();
      return structured.keywords.some(k => blob.includes(k.toLowerCase()));
    });
  }
  if (!filtered.length) filtered = records.filter(r => r.department === role);
  const start = Math.max(0, offset || 0);
  const end = limit ? start + limit : filtered.length;
  return filtered.slice(start, end);
}

function logQuery(role, nlq, count) {
  const line = `${new Date().toISOString()} | ${role} | ${count} | ${nlq.replace(/\s+/g, ' ').trim()}\n`;
  fs.appendFile(LOG_FILE, line, () => {});
}

const server = http.createServer(async (req, res) => {
  const { pathname } = url.parse(req.url);

  // API: login
  if (pathname === '/api/auth/login' && req.method === 'OPTIONS') {
    res.writeHead(204, defaultHeaders());
    return res.end();
  }
  if (pathname === '/api/auth/login' && req.method === 'POST') {
    try {
      const body = await parseBody(req);
      const { department, password } = body;
      const user = users.find(u => u.department === department);
      if (!user) return sendJson(res, 401, { error: 'Invalid credentials' });
      const hash = hashPassword(password || '', user.salt);
      if (hash !== user.hash) return sendJson(res, 401, { error: 'Invalid credentials' });
      const token = signToken({ dept: department, exp: Date.now() + 4 * 60 * 60 * 1000 }); // 4h
      return sendJson(res, 200, { token, role: department });
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
  }

  // API: me
  if (pathname === '/api/auth/me' && req.method === 'OPTIONS') {
    res.writeHead(204, defaultHeaders());
    return res.end();
  }
  if (pathname === '/api/auth/me' && req.method === 'GET') {
    const auth = req.headers['authorization'] || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
    const payload = verifyToken(token);
    if (!payload) return sendJson(res, 401, { error: 'Unauthorized' });
    return sendJson(res, 200, { role: payload.dept });
  }

  // API: query
  if (pathname === '/api/query' && req.method === 'OPTIONS') {
    res.writeHead(204, defaultHeaders());
    return res.end();
  }
  if (pathname === '/api/query' && req.method === 'POST') {
    const auth = req.headers['authorization'] || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
    const payload = verifyToken(token);
    if (!payload) return sendJson(res, 401, { error: 'Unauthorized' });
    try {
      const body = await parseBody(req);
      const nlq = body.nlq || '';
      const results = runIntentSearch(nlq, payload.dept);
      return sendJson(res, 200, { results });
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
  }

  // API: chat-style interpret+query
  if (pathname === '/api/query/chat' && (req.method === 'POST' || req.method === 'OPTIONS')) {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, defaultHeaders());
      return res.end();
    }
    const auth = req.headers['authorization'] || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
    const payload = verifyToken(token);
    if (!payload) return sendJson(res, 401, { error: 'Unauthorized' });
    try {
      const body = await parseBody(req);
      const nlq = body.nlq || '';
      const { limit = 0, offset = 0 } = body;
      let structured = await interpretWithLLM(nlq, payload.dept);
      if (!structured) {
        // heuristic fallback
        const normalized = nlq.toLowerCase();
        structured = {
          department: null,
          status: normalized.includes('compliant') ? 'compliant' : (normalized.includes('pending') || normalized.includes('late') || normalized.includes('due')) ? 'late' : null,
          overDays: (normalized.match(/\bover\s+(\d{1,3})/) || [])[1] ? parseInt((normalized.match(/\bover\s+(\d{1,3})/) || [])[1], 10) : null,
          underDays: (normalized.match(/\bunder\s+(\d{1,3})/) || [])[1] ? parseInt((normalized.match(/\bunder\s+(\d{1,3})/) || [])[1], 10) : null,
          keywords: normalized.split(/\W+/).filter(w => w.length > 3 && w !== payload.dept.toLowerCase())
        };
      }
      const results = applyStructuredFilters(structured, payload.dept, limit, offset);
      logQuery(payload.dept, nlq, results.length);
      return sendJson(res, 200, { structured, results, total: records.filter(r => r.department === payload.dept).length });
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
  }

  // Static file serving
  const filePath = pathname === '/' ? 'index.html' : pathname.slice(1);
  const resolved = path.join(root, filePath);
  fs.readFile(resolved, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
      return;
    }
    const ext = path.extname(resolved);
    res.writeHead(200, { 'Content-Type': mime[ext] || 'text/plain' });
    res.end(data);
  });
});

server.on('error', (err) => {
  console.error('Server error:', err.message);
  process.exit(1);
});

server.listen(port, host, () => {
  console.log(`SetuAI site + API running at http://${host}:${port}`);
});
