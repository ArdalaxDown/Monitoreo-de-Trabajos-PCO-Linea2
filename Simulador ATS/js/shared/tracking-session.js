// Configuración publicable. Las autorizaciones se comprueban en PostgreSQL.
const ATSHubSession = (() => {
  const endpoint = 'https://tsuyezwneftcsxpqooud.supabase.co';
  const publishable = 'sb_publishable_H6vS1yXc1KRS9k8Us7kkHA_L8UeJjYJ';
  const returnUrl = 'https://ardalaxdown.github.io/Monitoreo-de-Trabajos-PCO-Linea2/Simulador%20ATS/';
  const sessionKey = 'ATS_HUB_REMEMBERED_SESSION_V1';
  const legacyKey = 'ATS_HUB_SESSION_V1';
  const visitKey = 'ATS_HUB_VISIT_V1';
  const recoveryKey = 'ATS_HUB_PASSWORD_RECOVERY_V1';
  const hash = new URLSearchParams(window.location.hash.slice(1));
  const expiredLink = hash.get('error_code') === 'otp_expired';
  const invitationToken = hash.get('ats_invite');
  const invitationType = hash.get('ats_type');
  const pendingInvitation = /^[A-Za-z0-9_-]{30,200}$/.test(invitationToken || '')
    && ['invite', 'magiclink'].includes(invitationType);
  // El identificador del JWT solo separa cachés locales. El servidor autentica cada llamada.
  function accountOf(session) {
    try {
      const payload = session.access_token.split('.')[1];
      const { sub } = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
      return /^[0-9a-f-]{36}$/i.test(sub) ? sub : '';
    } catch {
      return '';
    }
  }

  function readSession(storage, key) {
    try {
      const value = JSON.parse(storage.getItem(key));
      return accountOf(value) && value.refresh_token ? value : null;
    } catch {
      return null;
    }
  }

  function remember(value) {
    const data = JSON.stringify(value);
    try {
      localStorage.setItem(sessionKey, data);
      sessionStorage.removeItem(legacyKey);
    } catch {
      sessionStorage.setItem(legacyKey, data);
    }
  }

  function currentSession() {
    return readSession(localStorage, sessionKey) || readSession(sessionStorage, legacyKey);
  }

  const returningWithLink = hash.has('access_token') && hash.has('refresh_token');
  if (returningWithLink || expiredLink) {
    history.replaceState(null, '', location.pathname + location.search);
  }
  if (returningWithLink) {
    const granted = {
      access_token: hash.get('access_token'),
      refresh_token: hash.get('refresh_token'),
      expires_at: Number(hash.get('expires_at')) || Date.now() / 1000 + Number(hash.get('expires_in') || 3600)
    };
    if (accountOf(granted) && granted.refresh_token) {
      if (hash.get('type') === 'recovery') {
        sessionStorage.setItem(recoveryKey, JSON.stringify(granted));
      } else {
        remember(granted);
        sessionStorage.removeItem(recoveryKey);
        sessionStorage.removeItem(visitKey);
      }
    }
  } else {
    const existing = readSession(sessionStorage, legacyKey);
    if (existing && !readSession(localStorage, sessionKey)) remember(existing);
  }

  const user = accountOf(currentSession());
  const connected = Boolean(user);
  const recovery = readSession(sessionStorage, recoveryKey);
  const recoveringPassword = Boolean(recovery);
  // Las cachés de versiones anteriores no deben volver a cargar trabajos previos al arranque compartido.
  const storagePrefix = `ATS_HUB_V2_${connected ? user : 'SIGNED_OUT'}`;
  const storageKeys = { VP: `${storagePrefix}_VP`, PTSA: `${storagePrefix}_PTSA` };
  const draftKey = `${storagePrefix}_SPCO`;

  window.addEventListener('storage', event => {
    if (event.key !== sessionKey && event.key !== null) return;
    sessionStorage.removeItem(legacyKey);
    if (accountOf(currentSession()) === user) return;
    sessionStorage.removeItem(visitKey);
    if (!pendingInvitation) location.reload();
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted && accountOf(currentSession()) !== user) location.reload();
  });
  window.addEventListener('hashchange', () => {
    const callback = new URLSearchParams(location.hash.slice(1));
    if (callback.has('ats_invite') || callback.has('access_token') || callback.has('error_code')) {
      location.reload();
    }
  });

  async function request(path, body, token, method = 'POST') {
    const response = await fetch(endpoint + path, {
      method, headers: {
        apikey: publishable, 'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000)
    });
    if (response.status === 204) return null;
    const result = await response.json();
    if (!response.ok) {
      const error = new Error('No se pudo completar la operación en Supabase.');
      error.code = result?.code || result?.error_code;
      error.status = response.status;
      throw error;
    }
    return result;
  }

  let refreshing;

  async function renewSession() {
    // Leer después de tomar el bloqueo evita reutilizar un token rotado en otra pestaña.
    const value = currentSession();
    if (!value || accountOf(value) !== user) throw new Error('Inicia sesión en el ATS.');
    if (value.expires_at > Date.now() / 1000 + 60) return value.access_token;
    let next;
    try {
      next = await request('/auth/v1/token?grant_type=refresh_token', { refresh_token: value.refresh_token });
    } catch (error) {
      if (['refresh_token_not_found', 'refresh_token_already_used', 'session_not_found'].includes(error.code)
          && currentSession()?.refresh_token === value.refresh_token) {
        localStorage.removeItem(sessionKey);
        sessionStorage.removeItem(legacyKey);
        sessionStorage.removeItem(visitKey);
        location.reload();
      }
      throw error;
    }
    if (currentSession()?.refresh_token === value.refresh_token) {
      next.expires_at ||= Date.now() / 1000 + next.expires_in;
      remember(next);
    }
    const current = currentSession();
    if (!current || accountOf(current) !== user) throw new Error('Inicia sesión en el ATS.');
    return current.access_token;
  }

  async function accessToken() {
    const value = currentSession();
    if (!value || accountOf(value) !== user) throw new Error('Inicia sesión en el ATS.');
    if (value.expires_at > Date.now() / 1000 + 60) return value.access_token;
    refreshing ||= (navigator.locks ? navigator.locks.request(sessionKey, renewSession) : renewSession())
      .finally(() => { refreshing = null; });
    return refreshing;
  }

  async function rpc(name, body = {}) {
    return request(`/rest/v1/rpc/${name}`, { p_workspace: 'monitoreo', ...body }, await accessToken());
  }

  function finishSignIn(session) {
    if (!accountOf(session) || !session.refresh_token) throw new Error('Sesión de acceso inválida.');
    session.expires_at ||= Date.now() / 1000 + session.expires_in;
    remember(session);
    sessionStorage.removeItem(recoveryKey);
    sessionStorage.removeItem(visitKey);
    location.reload();
  }

  return {
    connected, user, storageKeys, draftKey, rpc, pendingInvitation, expiredLink, recoveringPassword,
    async signIn(email, password) {
      finishSignIn(await request('/auth/v1/token?grant_type=password', { email, password }));
    },
    sendPasswordRecovery(email) {
      return request(`/auth/v1/recover?redirect_to=${encodeURIComponent(returnUrl)}`, { email });
    },
    async updatePassword(password) {
      if (!recovery || recovery.expires_at <= Date.now() / 1000) {
        const error = new Error('Sesión de recuperación vencida.');
        error.code = 'otp_expired';
        throw error;
      }
      await request('/auth/v1/user', { password }, recovery.access_token, 'PUT');
      finishSignIn(recovery);
    },
    cancelPasswordRecovery() {
      sessionStorage.removeItem(recoveryKey);
      location.reload();
    },
    acceptInvitation() {
      if (!pendingInvitation) return;
      const verify = new URL(endpoint + '/auth/v1/verify');
      verify.search = new URLSearchParams({
        token: invitationToken, type: invitationType, redirect_to: returnUrl
      }).toString();
      window.location.replace(verify.href);
    },
    async signOut() {
      try {
        if (connected) await request('/auth/v1/logout?scope=local', {}, await accessToken());
      } finally {
        if (accountOf(readSession(localStorage, sessionKey)) === user) localStorage.removeItem(sessionKey);
        sessionStorage.removeItem(legacyKey);
        sessionStorage.removeItem(visitKey);
        location.reload();
      }
    }
  };
})();
