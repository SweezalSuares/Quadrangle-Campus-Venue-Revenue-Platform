import { api } from '../api.js';
import { saveSession } from '../state.js';

let pickedRole = 'external';

function showNotice(msg, type = 'error') {
  const notice = document.getElementById('auth-error');
  notice.textContent = msg;
  notice.className = msg ? `${type}-msg` : '';
}

export function mountAuth(onSuccess) {
  const tabLogin = document.getElementById('tab-login');
  const tabRegister = document.getElementById('tab-register');
  const panels = {
    login: document.getElementById('login-panel'),
    register: document.getElementById('register-panel'),
    forgot: document.getElementById('forgot-panel'),
    resend: document.getElementById('resend-panel'),
    reset: document.getElementById('reset-panel'),
  };
  let resetToken = '';

  function setTab(mode, tokenOrMessage = '', noticeType = 'error') {
    if (mode === 'reset') resetToken = tokenOrMessage;
    Object.entries(panels).forEach(([name, panel]) => {
      panel.style.display = name === mode ? 'block' : 'none';
    });
    tabLogin.classList.toggle('active', mode === 'login');
    tabRegister.classList.toggle('active', mode === 'register');
    tabLogin.style.display = ['login', 'register'].includes(mode) ? '' : 'none';
    tabRegister.style.display = ['login', 'register'].includes(mode) ? '' : 'none';
    showNotice(mode === 'login' || mode === 'register' ? tokenOrMessage : '', noticeType);
  }
  tabLogin.addEventListener('click', () => setTab('login'));
  tabRegister.addEventListener('click', () => setTab('register'));
  document.querySelectorAll('[data-auth-mode]').forEach((link) => {
    link.addEventListener('click', (event) => {
      event.preventDefault();
      setTab(link.dataset.authMode);
      if (link.dataset.authMode === 'resend') {
        document.getElementById('resend-email').value = document.getElementById('li-email').value.trim();
      }
    });
  });

  document.querySelectorAll('[data-demo]').forEach((a) => {
    a.addEventListener('click', (e) => {
      e.preventDefault();
      const [email, pass] = a.dataset.demo.split(':');
      document.getElementById('li-email').value = email;
      document.getElementById('li-pass').value = pass;
    });
  });

  document.querySelectorAll('.password-toggle').forEach((button) => {
    const passwordInput = document.getElementById(button.getAttribute('aria-controls'));
    button.addEventListener('click', () => {
      const showPassword = passwordInput.type === 'password';
      passwordInput.type = showPassword ? 'text' : 'password';
      button.setAttribute('aria-pressed', String(showPassword));
      button.setAttribute('aria-label', showPassword ? 'Hide password' : 'Show password');
    });
  });

  document.querySelectorAll('.role-pick').forEach((btn) => {
    btn.addEventListener('click', () => {
      pickedRole = btn.dataset.role;
      document.querySelectorAll('.role-pick').forEach((b) => b.classList.toggle('active', b === btn));
    });
  });

  panels.login.addEventListener('submit', async (e) => {
    e.preventDefault();
    showNotice('');
    const email = document.getElementById('li-email').value.trim();
    const pass = document.getElementById('li-pass').value;
    if (!email || !pass) { showNotice('Enter your email and password.'); return; }
    try {
      const { token, user } = await api.auth.login(email, pass);
      saveSession(token, user);
      onSuccess(user);
    } catch (err) {
      showNotice(err.message);
    }
  });

  panels.register.addEventListener('submit', async (e) => {
    e.preventDefault();
    showNotice('');
    const name = document.getElementById('rg-name').value.trim();
    const email = document.getElementById('rg-email').value.trim();
    const password = document.getElementById('rg-pass').value;
    if (!name || !email || !password) { showNotice('Fill in your name, email and a password.'); return; }
    if (password.length < 8) { showNotice('Password should be at least 8 characters.'); return; }
    try {
      const { message } = await api.auth.register({ name, email, password, role: pickedRole });
      setTab('login', message, 'success');
      document.getElementById('li-email').value = email;
    } catch (err) {
      showNotice(err.message);
    }
  });

  panels.forgot.addEventListener('submit', async (e) => {
    e.preventDefault();
    showNotice('');
    try {
      const { message } = await api.auth.forgotPassword(document.getElementById('forgot-email').value.trim());
      setTab('login', message, 'success');
    } catch (err) {
      showNotice(err.message);
    }
  });

  panels.resend.addEventListener('submit', async (e) => {
    e.preventDefault();
    showNotice('');
    try {
      const { message } = await api.auth.resendVerification(document.getElementById('resend-email').value.trim());
      setTab('login', message, 'success');
    } catch (err) {
      showNotice(err.message);
    }
  });

  panels.reset.addEventListener('submit', async (e) => {
    e.preventDefault();
    showNotice('');
    const password = document.getElementById('reset-password').value;
    const confirmation = document.getElementById('reset-password-confirm').value;
    if (password.length < 8) { showNotice('Password should be at least 8 characters.'); return; }
    if (password !== confirmation) { showNotice('The passwords do not match.'); return; }
    try {
      const { message } = await api.auth.resetPassword(resetToken, password);
      resetToken = '';
      setTab('login', message, 'success');
      window.history.replaceState(null, '', window.location.pathname);
    } catch (err) {
      showNotice(err.message);
    }
  });

  return setTab;
}
