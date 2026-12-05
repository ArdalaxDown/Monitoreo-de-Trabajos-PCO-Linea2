// Configuración publicable. Las autorizaciones se comprueban en PostgreSQL.
const ATSHubSession = (() => {
  const endpoint = 'https://tsuyezwneftcsxpqooud.supabase.co';
  const publishable = 'sb_publishable_H6vS1yXc1KRS9k8Us7kkHA_L8UeJjYJ';
  const returnUrl = 'https://ardalaxdown.github.io/Monitoreo-de-Trabajos-PCO-Linea2/Simulador%20ATS/';
  const sessionKey = 'ATS_HUB_SESSION_V1';
  const hash = new URLSearchParams(window.location.hash.slice(1));
  const expiredLink = hash.get('error_code') === 'otp_expired';
  const invitationToken = hash.get('ats_invite');
  const invitationType = hash.get('ats_type');
  const pendingInvitation = /^[A-Za-z0-9_-]{30,200}$/.test(invitationToken || '')
    && ['invite', 'magiclink'].includes(invitationType);
  let session = null;
  try {
    if (hash.has('access_token') && hash.has('refresh_token')) {
      session = {
        access_token: hash.get('access_token'),
        refresh_token: hash.get('refresh_token'),
        expires_at: Number(hash.get('expires_at')) || Date.now() / 1000 + Number(hash.get('expires_in') || 3600)
      };
      history.replaceState(null, '', location.pathname + location.search);
      sessionStorage.setItem(sessionKey, JSON.stringify(session));
      sessionStorage.removeItem('ATS_HUB_VISIT_V1');
    } else {
      session = JSON.parse(sessionStorage.getItem(sessionKey) || 'null');
      if (expiredLink) history.replaceState(null, '', location.pathname + location.search);
    }
  } catch { session = null; }

  // El identificador del JWT solo separa cachés locales. El servidor autentica cada llamada.
  let user = '';
  try {
    const payload = session?.access_token.split('.')[1];
    if (payload) user = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))).sub;
  } catch { /* Un token inválido no activa el modo compartido. */ }
  const connected = /^[0-9a-f-]{36}$/i.test(user || '');
  // Las cachés de versiones anteriores no deben volver a cargar trabajos previos al arranque compartido.
  const storagePrefix = `ATS_HUB_V2_${connected ? user : 'SIGNED_OUT'}`;
  const storageKeys = { VP: `${storagePrefix}_VP`, PTSA: `${storagePrefix}_PTSA` };
  const draftKey = `${storagePrefix}_SPCO`;

  async function post(path, body, token) {
    const response = await fetch(endpoint + path, {
      method: 'POST', headers: {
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
  async function accessToken() {
    if (!connected) throw new Error('Inicia sesión en el seguimiento compartido.');
    if (session.expires_at > Date.now() / 1000 + 60) return session.access_token;
    refreshing ||= post('/auth/v1/token?grant_type=refresh_token', { refresh_token: session.refresh_token })
      .then(next => {
        session = next;
        session.expires_at ||= Date.now() / 1000 + next.expires_in;
        sessionStorage.setItem(sessionKey, JSON.stringify(session));
        return session.access_token;
      }).finally(() => { refreshing = null; });
    return refreshing;
  }

  async function rpc(name, body = {}) {
    return post(`/rest/v1/rpc/${name}`, { p_workspace: 'monitoreo', ...body }, await accessToken());
  }

  return {
    connected, storageKeys, draftKey, rpc, pendingInvitation, expiredLink,
    acceptInvitation() {
      if (!pendingInvitation) return;
      const verify = new URL(endpoint + '/auth/v1/verify');
      verify.search = new URLSearchParams({
        token: invitationToken, type: invitationType, redirect_to: returnUrl
      }).toString();
      window.location.replace(verify.href);
    },
    signIn: email => post(`/auth/v1/otp?redirect_to=${encodeURIComponent(returnUrl)}`, { email, create_user: false }),
    async signOut() {
      try {
        if (connected) await post('/auth/v1/logout?scope=local', {}, await accessToken());
      } finally {
        sessionStorage.removeItem(sessionKey);
        sessionStorage.removeItem('ATS_HUB_VISIT_V1');
        location.reload();
      }
    }
  };
})();
