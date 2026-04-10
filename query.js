const presetQueries = [
  'Which citizens have property tax dues over 60 days across any department?',
  'Show agricultural subsidies with any pending property tax dues.',
  'List education beneficiaries who are compliant on property tax.',
  'Show all records in my department.',
];

const nlqInput = document.getElementById('nlq');
const presets = document.getElementById('presets');
const runButton = document.getElementById('run-query');
const exportBtn = document.getElementById('export-csv');
const resultsTable = document.getElementById('results-table');
const resultNote = document.getElementById('result-note');
const statusBar = document.getElementById('status-bar');
const deptLabel = document.getElementById('dept-label');
const logoutBtn = document.getElementById('logout-btn');
let role = null;
let lastResults = [];

// Auth guard & role fetch
async function ensureAuth() {
  const token = localStorage.getItem('setuai-token');
  if (!token) {
    window.location.href = 'login.html';
    return;
  }
  const res = await fetch('/api/auth/me', {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!res.ok) {
    localStorage.removeItem('setuai-token');
    window.location.href = 'login.html';
    return;
  }
  const data = await res.json();
  role = data.role;
  deptLabel.textContent = role;
}

ensureAuth();

logoutBtn.addEventListener('click', () => {
  localStorage.removeItem('setuai-token');
  window.location.href = 'login.html';
});

// Presets
presetQueries.forEach(text => {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = text;
  btn.addEventListener('click', () => {
    nlqInput.value = text;
    runMockQuery(text);
  });
  presets.appendChild(btn);
});

runButton.addEventListener('click', () => runMockQuery(nlqInput.value));
exportBtn.addEventListener('click', () => exportCsv());

async function runMockQuery(nlq) {
  const token = localStorage.getItem('setuai-token');
  if (!token) {
    window.location.href = 'login.html';
    return;
  }
  statusBar.textContent = 'Interpreting query...';
  const res = await fetch('/api/query/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({ nlq })
  });
  if (res.status === 401) {
    localStorage.removeItem('setuai-token');
    window.location.href = 'login.html';
    return;
  }
  const data = await res.json();
  statusBar.textContent = 'Running filters...';
  renderResults(data.results || []);
   lastResults = data.results || [];
  statusBar.textContent = `Done. Parsed intent: ${JSON.stringify(data.structured || {}, null, 0)}`;
}

function renderResults(rows) {
  const existing = resultsTable.querySelectorAll('.row:not(.head)');
  existing.forEach(r => r.remove());

  rows.forEach(r => {
    const row = document.createElement('div');
    row.className = 'row';
    row.innerHTML = `
      <span>${r.citizenId}</span>
      <span>${r.department}</span>
      <span>${r.program}</span>
      <span>${r.taxDueDays} days</span>
      <span>${r.status}</span>
    `;
    resultsTable.appendChild(row);
  });

  if (rows.length === 0) {
    resultNote.textContent = 'No matches in current filters. Showing all in your department.';
    // fallback display all role rows if empty (for UX consistency)
    // Note: API already returns department rows on fallback.
  } else {
    resultNote.textContent = `Showing ${rows.length} record${rows.length === 1 ? '' : 's'} (access filtered by ${role}).`;
  }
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

function exportCsv() {
  if (!lastResults.length) {
    alert('No data to export yet. Run a query first.');
    return;
  }
  const header = ['Citizen ID','Department','Program','Tax Due Days','Status','Region'];
  const rows = lastResults.map(r => [
    r.citizenId, r.department, r.program, r.taxDueDays, r.status, r.region || ''
  ]);
  const csv = [header, ...rows].map(r => r.map(v => `"${String(v).replace(/"/g,'""')}"`).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'setuai-results.csv';
  a.click();
  URL.revokeObjectURL(url);
}
