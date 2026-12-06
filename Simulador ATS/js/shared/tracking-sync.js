(() => {
  const hub = ATSHubSession;
  const maps = ['VP', 'PTSA'];
  const routes = { VP: ['V1', 'V2', 'D1', 'D2'], PTSA: ['TK1', 'TK2', 'TK3', 'TK4', 'TK5', 'TestTrack', 'manual', 'D1', 'D2'] };
  let revision = 0;
  let access = null;
  let ready = false;
  let busy = false;
  let conflict = false;
  let pending = null;
  let timer;
  let baseline = '';

  const controls = document.getElementById('btn-open-spco-import').parentElement;
  const indicator = document.createElement('button');
  indicator.type = 'button';
  indicator.className = 'action-btn';
  const beacon = document.querySelector('.system-vitality-badge');
  function setSyncStatus(label, state, description = label) {
    indicator.textContent = label;
    if (!beacon) return;
    beacon.dataset.state = state;
    beacon.title = description;
    beacon.setAttribute('aria-label', description);
  }
  if (hub.connected) setSyncStatus('Conectando ATS…', 'pending');
  else setSyncStatus('Ingresar al ATS', 'disconnected', 'Sin conexión al ATS');
  controls.insertBefore(indicator, document.getElementById('btn-open-spco-import'));

  const panel = document.createElement('dialog');
  panel.className = 'ats-sync-panel';
  panel.classList.toggle('ats-access-panel', !hub.connected || hub.pendingInvitation || hub.recoveringPassword);
  panel.setAttribute('aria-labelledby', 'ats-sync-title');
  panel.innerHTML = `
    <header><h2 id="ats-sync-title">Ingresar al ATS</h2><button type="button" data-close-sync>Cerrar</button></header>
    <form data-signin>
      <label>Correo de acceso <input type="email" name="email" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>
      <label>Contraseña <input type="password" name="password" autocomplete="current-password" required></label>
      <button type="submit">Ingresar</button>
      <button type="button" data-send-password-reset>Enviar correo para cambiar la contraseña</button>
    </form>
    <form data-new-password hidden>
      <label>Nueva contraseña <input type="password" name="password" autocomplete="new-password" minlength="8" required></label>
      <label>Confirmar contraseña <input type="password" name="confirmation" autocomplete="new-password" minlength="8" required></label>
      <button type="submit">Guardar contraseña</button>
      <button type="button" data-cancel-password-reset>Volver al ingreso</button>
    </form>
    <p role="status" data-sync-status></p>
    <div class="ats-sync-actions">
      <button type="button" data-accept-invitation hidden>Aceptar la invitación</button>
      <button type="button" data-recover-sync hidden>Cargar última versión compartida</button>
      <button type="button" data-retry-sync hidden>Volver a conectar</button>
      <button type="button" data-admin-sync hidden>Administrar accesos y cambios</button>
      <button type="button" data-logout-sync hidden>Cerrar sesión</button>
    </div>
    <section data-sync-admin hidden aria-label="Administración de seguimiento">
      <h3>Usuarios</h3><div data-sync-users></div>
      <h3>Actividad de los últimos 7 días</h3><ol data-sync-audit></ol>
    </section>`;
  document.body.appendChild(panel);
  const get = name => panel.querySelector(`[data-${name}]`);
  const close = get('close-sync');
  const recover = get('recover-sync');
  const retry = get('retry-sync');
  const admin = get('admin-sync');
  const signin = get('signin');
  const newPassword = get('new-password');
  const recoveryButton = get('send-password-reset');

  function notify(text, blocked = false) {
    get('sync-status').textContent = text;
    close.hidden = blocked;
    if (blocked && !panel.open) panel.showModal();
  }

  function snapshot() {
    const seguimiento = { borradorSPCO: null };
    for (const name of maps) {
      const data = JSON.parse(localStorage.getItem(hub.storageKeys[name]) || 'null');
      if (data === null) { seguimiento[name] = null; continue; }
      if (!Array.isArray(data.crews) || !Array.isArray(data.vehicles)) throw new Error('Seguimiento local inválido.');
      seguimiento[name] = Object.fromEntries(
        ['crews', 'vehicles', 'catenary', 'switchesState'].filter(key => data[key] != null).map(key => [key, data[key]])
      );
      if (seguimiento[name].catenary) {
        seguimiento[name].catenary = { deenergizedZones: seguimiento[name].catenary.deenergizedZones || [] };
      }
    }
    return { formato: 'ats-seguimiento-v1', seguimiento };
  }

  function localCopy(remote) {
    for (const name of maps) {
      const data = remote.seguimiento?.[name];
      if (data === null) continue;
      if (!data || !['crews', 'vehicles'].every(kind => Array.isArray(data[kind]) && data[kind].every(job =>
        job && typeof job.id === 'string' && /^[\w-]+$/.test(job.id) && routes[name].includes(job.via) && Array.isArray(job.zones) &&
        job.zones.every(zone => typeof zone === 'string' && /^[\w-]+$/.test(zone))
      ))) throw new Error('El estado compartido contiene una ficha inválida.');
    }
    const changes = [];
    for (const name of maps) {
      const key = hub.storageKeys[name];
      const previous = localStorage.getItem(key);
      const old = JSON.parse(previous || '{}');
      const shared = remote.seguimiento[name] || { crews: [], vehicles: [] };
      const updated = JSON.stringify({ ...old, ...shared });
      if (previous === updated) continue;
      localStorage.setItem(key, updated);
      changes.push({ key, oldValue: previous, newValue: updated });
    }
    for (const change of changes) window.dispatchEvent(new StorageEvent('storage', change));
    baseline = JSON.stringify(snapshot());
  }

  function statusReady() {
    setSyncStatus(access.may_write ? 'ATS compartido' : 'ATS compartido · lectura', 'ready', 'ATS sincronizado');
    notify(`Seguimiento al día · revisión ${revision}.`);
    retry.hidden = true;
    recover.hidden = true;
    admin.hidden = !access.is_admin;
  }

  function restoreControls(error) {
    if (error.code === '40001') {
      conflict = true;
      sessionStorage.setItem('ATS_HUB_RECOVERY_V1', JSON.stringify(pending));
      setSyncStatus('ATS · cambios por revisar', 'error');
      recover.hidden = false;
      retry.hidden = true;
      notify('Otro puesto guardó una versión más nueva. Esta copia se conserva en este navegador. Carga la versión compartida para continuar.', true);
    } else {
      setSyncStatus('ATS · sin sincronizar', 'error');
      retry.hidden = false;
      notify(error.status === 401 ? 'Vuelve a iniciar sesión para conectar con el seguimiento.' : 'No se pudo sincronizar. El tablero conserva el último estado local.', true);
    }
  }

  async function refresh() {
    if (busy || conflict || pending) return;
    busy = true;
    try {
      if (!access?.may_read) {
        const firstVisit = sessionStorage.getItem('ATS_HUB_VISIT_V1') !== hub.user;
        [access] = await hub.rpc(firstVisit ? 'ats_register_session' : 'ats_tracking_access');
        sessionStorage.setItem('ATS_HUB_VISIT_V1', hub.user);
        if (!access?.may_read) {
          setSyncStatus('ATS · acceso pendiente', 'pending');
          notify('La sesión está registrada. El acceso al tablero queda pendiente hasta que el administrador lo habilite.', true);
          return;
        }
      }
      const [remote] = await hub.rpc('ats_read_tracking');
      if (pending) return;
      if (!remote) {
        ready = false;
        setSyncStatus('ATS · sin seguimiento', 'error');
        retry.hidden = false;
        notify('El seguimiento compartido aún no está disponible. Vuelve a conectar o avisa al administrador.', true);
        return;
      }
      const initial = !ready;
      if (initial || revision !== remote.revision) localCopy(remote.snapshot);
      revision = remote.revision;
      ready = true;
      statusReady();
      if (initial && panel.open) panel.close();
    } catch (error) {
      if (error.code === '42501') access = null;
      restoreControls(error);
    } finally {
      busy = false;
    }
  }

  async function write() {
    if (busy || conflict || !ready || !pending) return;
    const desired = pending;
    busy = true;
    try {
      revision = await hub.rpc('ats_write_tracking', { p_revision: revision, p_snapshot: desired });
      baseline = JSON.stringify(desired);
      if (pending === desired) pending = null;
      statusReady();
    } catch (error) {
      restoreControls(error);
    } finally {
      busy = false;
    }
  }

  function orderedTick() {
    if (pending) return write();
    return refresh();
  }

  window.addEventListener('ats-tracking-saved', () => {
    if (!hub.connected || !ready || conflict) return;
    if (!access?.may_write) {
      ready = false;
      notify('Esta cuenta solo puede consultar el seguimiento.', true);
      void refresh();
      return;
    }
    const current = snapshot();
    if (!pending && JSON.stringify(current) === baseline) return;
    pending = current;
    setSyncStatus('ATS · guardando…', 'pending');
    clearTimeout(timer);
    timer = setTimeout(orderedTick, 150);
  });

  indicator.addEventListener('click', () => { if (!panel.open) panel.showModal(); });
  close.addEventListener('click', () => panel.close());
  panel.addEventListener('cancel', event => { if (close.hidden) event.preventDefault(); });
  signin.hidden = hub.connected || hub.pendingInvitation || hub.recoveringPassword;
  get('logout-sync').hidden = !hub.connected || hub.recoveringPassword;
  get('logout-sync').addEventListener('click', () => hub.signOut().catch(() => notify('No se pudo cerrar la sesión.')));

  signin.addEventListener('submit', async event => {
    event.preventDefault();
    const { email, password } = signin.elements;
    const button = signin.querySelector('[type="submit"]');
    button.disabled = true;
    recoveryButton.disabled = true;
    notify('Verificando el acceso…', true);
    try {
      await hub.signIn(email.value.trim(), password.value);
    } catch (error) {
      notify(error.code === 'invalid_credentials'
        ? 'Revisa el correo y la contraseña.'
        : error.status === 429 ? 'Espera unos minutos antes de volver a intentar.'
          : 'No se pudo iniciar sesión. Intenta nuevamente.', true);
    } finally {
      password.value = '';
      button.disabled = false;
      recoveryButton.disabled = false;
    }
  });

  recoveryButton.addEventListener('click', async () => {
    const email = signin.elements.email;
    if (!email.reportValidity()) return;
    recoveryButton.disabled = true;
    try {
      await hub.sendPasswordRecovery(email.value.trim());
      notify('Si tu cuenta está registrada, recibirás un correo para cambiar la contraseña. Revisa también el correo no deseado.', true);
    } catch (error) {
      notify(error.status === 429 ? 'Se alcanzó el límite de envíos. Intenta más tarde.'
        : 'El servicio de correo no pudo procesar la recuperación. Comunícate con el administrador del ATS.', true);
    } finally {
      recoveryButton.disabled = false;
    }
  });

  newPassword.addEventListener('submit', async event => {
    event.preventDefault();
    const { password, confirmation } = newPassword.elements;
    if (password.value !== confirmation.value) {
      notify('Las dos contraseñas deben coincidir.', true);
      confirmation.focus();
      return;
    }
    const button = newPassword.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      await hub.updatePassword(password.value);
    } catch (error) {
      notify(error.code === 'weak_password' ? 'Elige una contraseña más segura.'
        : error.code === 'same_password' ? 'Elige una contraseña diferente a la actual.'
          : error.code === 'otp_expired' || error.status === 401
            ? 'La recuperación venció. Vuelve al ingreso y pide un correo nuevo.'
            : 'No se pudo guardar la contraseña. Intenta nuevamente.', true);
    } finally {
      button.disabled = false;
    }
  });
  get('cancel-password-reset').addEventListener('click', hub.cancelPasswordRecovery);

  recover.addEventListener('click', () => {
    conflict = false;
    pending = null;
    ready = false;
    void refresh();
  });
  retry.addEventListener('click', orderedTick);

  async function showAdmin() {
    const [users, audit] = await Promise.all([hub.rpc('ats_admin_users'), hub.rpc('ats_admin_audit')]);
    const usersBox = get('sync-users');
    usersBox.replaceChildren();
    for (const user of users) {
      const row = document.createElement('div');
      row.className = 'ats-sync-user';
      const name = document.createElement('span');
      name.textContent = `${user.email} · ${new Date(user.last_seen).toLocaleString('es-PE')}`;
      row.appendChild(name);
      const role = document.createElement('select');
      role.setAttribute('aria-label', `Acceso de ${user.email}`);
      for (const value of ['pendiente', 'lectura', 'operador', 'admin']) role.add(new Option(value, value));
      role.value = user.access;
      role.disabled = user.access === 'admin';
      role.options[3].disabled = true;
      role.addEventListener('change', async () => {
        role.disabled = true;
        try {
          await hub.rpc('ats_admin_change_access', { p_user: user.user_id, p_access: role.value });
          await showAdmin();
        } catch {
          role.value = user.access;
          role.disabled = false;
          notify('No se pudo actualizar el acceso.');
        }
      });
      row.appendChild(role);
      usersBox.appendChild(row);
    }
    const auditList = get('sync-audit');
    auditList.replaceChildren();
    for (const entry of audit) {
      const item = document.createElement('li');
      const changes = entry.details?.fichas?.map(change => `${change.action} ${change.map} ${change.permit || change.id}`).join(', ');
      item.textContent = `${new Date(entry.occurred_at).toLocaleString('es-PE')} · ${entry.actor} · ${entry.event}${changes ? ` · ${changes}` : ''}`;
      auditList.appendChild(item);
    }
    get('sync-admin').hidden = false;
  }
  admin.addEventListener('click', () => showAdmin().catch(() => notify('No se pudo cargar la administración.')));

  if (hub.recoveringPassword) {
    panel.querySelector('h2').textContent = 'Cambiar contraseña';
    newPassword.hidden = false;
    notify('Elige una contraseña de al menos 8 caracteres.', true);
  } else if (hub.pendingInvitation) {
    get('accept-invitation').hidden = false;
    get('accept-invitation').addEventListener('click', hub.acceptInvitation, { once: true });
    notify('Confirma la invitación individual para entrar al piloto del ATS.', true);
  } else if (hub.connected) {
    panel.querySelector('h2').textContent = 'Seguimiento compartido';
    notify('Conectando con el seguimiento compartido…', true);
    void refresh();
    setInterval(orderedTick, 5000);
    window.addEventListener('focus', orderedTick);
    window.addEventListener('online', orderedTick);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) void orderedTick();
    });
  } else {
    notify(hub.expiredLink
      ? 'El enlace venció o ya se utilizó. Ingresa con tu contraseña o solicita otro correo para cambiarla.'
      : 'Usa el correo registrado para ingresar a Vía Principal y Patio Taller.', true);
  }
})();
