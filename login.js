const form = document.getElementById('login-form');
const dept = document.getElementById('department');
const pwd = document.getElementById('password');
const error = document.getElementById('login-error');

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  error.textContent = '';
  const selected = dept.value;
  const pass = pwd.value.trim();
  if (!selected) {
    error.textContent = 'Select a department.';
    return;
  }
  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ department: selected, password: pass })
    });
    let data = {};
    try { data = await res.json(); } catch { /* non-JSON */ }
    if (!res.ok) throw new Error(data.error || 'Login failed');
    localStorage.setItem('setuai-token', data.token);
    window.location.href = 'query.html';
  } catch (err) {
    error.textContent = err.message;
  }
});

// If already logged in, skip to console
const current = localStorage.getItem('setuai-token');
if (current) {
  window.location.href = 'query.html';
}
