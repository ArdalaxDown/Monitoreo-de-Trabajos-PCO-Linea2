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
  indicator.textContent = hub.connected ? 'Conectando ATS…' : 'Seguimiento compartido';
  controls.insertBefore(indicator, document.getElementById('btn-open-spco-import'));

  const panel = document.createElement('dialog');
  panel.className = 'ats-sync-panel';
  panel.innerHTML = `
    <header><h2>Seguimiento compartido</h2><button type="button" data-close-sync>Cerrar</button></header>
    <form data-signin>
      <label>Correo de acceso <input type="email" name="email" autocomplete="email" required></label>
      <button type="submit">Enviar enlace de acceso</button>
    </form>
    <p role="status" data-sync-status></p>
    <div class="ats-sync-actions">
      <button type="button" data-accept-invitation hidden>Aceptar la invitación</button>
      <button type="button" data-first-sync hidden>Usar seguimiento de este navegador</button>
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
  const seed = get('first-sync');
  const recover = get('recover-sync');
  const retry = get('retry-sync');
  const admin = get('admin-sync');

  function notify(text, blocked = false) {
    get('sync-status').textContent = text;
    close.hidden = blocked;
    if (blocked && !panel.open) panel.showModal();
  }

  function snapshot(keys) {
    const seguimiento = { borradorSPCO: null };
    for (const name of maps) {
      const data = JSON.parse(localStorage.getItem(keys[name]) || 'null');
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
    baseline = JSON.stringify(snapshot(hub.storageKeys));
  }

  function statusReady() {
    indicator.textContent = access.may_write ? 'ATS compartido' : 'ATS compartido · lectura';
    notify(`Seguimiento al día · revisión ${revision}.`);
    seed.hidden = true;
    retry.hidden = true;
    recover.hidden = true;
    admin.hidden = !access.is_admin;
  }

  function restoreControls(error) {
    if (error.code === '40001') {
      conflict = true;
      sessionStorage.setItem('ATS_HUB_RECOVERY_V1', JSON.stringify(pending));
      indicator.textContent = 'ATS · cambios por revisar';
      recover.hidden = false;
      retry.hidden = true;
      notify('Otro puesto guardó una versión más nueva. Esta copia se conserva en este navegador. Carga la versión compartida para continuar.', true);
    } else {
      indicator.textContent = 'ATS · sin sincronizar';
      retry.hidden = false;
      notify(error.status === 401 ? 'Vuelve a iniciar sesión para conectar con el seguimiento.' : 'No se pudo sincronizar. El tablero conserva el último estado local.', true);
    }
  }

  async function refresh() {
    if (busy || conflict || pending) return;
    busy = true;
    try {
      if (!access?.may_read) {
        const firstVisit = !sessionStorage.getItem('ATS_HUB_VISIT_V1');
        [access] = await hub.rpc(firstVisit ? 'ats_register_session' : 'ats_tracking_access');
        sessionStorage.setItem('ATS_HUB_VISIT_V1', '1');
        if (!access?.may_read) {
          indicator.textContent = 'ATS · acceso pendiente';
          notify('La sesión está registrada. El acceso al tablero queda pendiente hasta que el administrador lo habilite.', true);
          return;
        }
      }
      const [remote] = await hub.rpc('ats_read_tracking');
      if (pending) return;
      if (!remote) {
        seed.hidden = !access.may_write;
        notify(access.may_write
          ? 'El espacio compartido está vacío. Puedes cargar la copia local de este navegador.'
          : 'El administrador todavía debe cargar el seguimiento inicial.', true);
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
    if (busy || conflict || !pending) return;
    const desired = pending;
    const initial = !ready;
    busy = true;
    try {
      revision = await hub.rpc('ats_write_tracking', { p_revision: revision, p_snapshot: desired });
      if (initial) localCopy(desired);
      ready = true;
      baseline = JSON.stringify(desired);
      if (pending === desired) pending = null;
      statusReady();
      if (initial && panel.open) panel.close();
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
    const current = snapshot(hub.storageKeys);
    if (JSON.stringify(current) === baseline) return;
    pending = current;
    indicator.textContent = 'ATS · guardando…';
    clearTimeout(timer);
    timer = setTimeout(orderedTick, 150);
  });

  indicator.addEventListener('click', () => { if (!panel.open) panel.showModal(); });
  close.addEventListener('click', () => panel.close());
  panel.addEventListener('cancel', event => { if (close.hidden) event.preventDefault(); });
  get('signin').hidden = hub.connected;
  get('logout-sync').hidden = !hub.connected;
  get('logout-sync').addEventListener('click', () => hub.signOut().catch(() => notify('No se pudo cerrar la sesión.')));
  get('signin').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button');
    button.disabled = true;
    try {
      await hub.signIn(form.elements.email.value.trim());
      notify('Revisa tu correo y abre el enlace para iniciar sesión.');
    } catch (error) {
      notify(error.code === 'email_address_not_authorized'
        ? 'El correo de prueba de Supabase solo envía enlaces al equipo del proyecto.'
        : 'No se pudo enviar el enlace. Revisa el correo o inténtalo de nuevo en unos minutos.');
    } finally {
      button.disabled = false;
    }
  });

  seed.addEventListener('click', () => {
    try {
      pending = snapshot(hub.localKeys);
      void write();
    } catch {
      notify('La copia de este navegador requiere revisión antes de cargarla.', true);
    }
  });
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

  if (hub.pendingInvitation) {
    get('signin').hidden = true;
    get('accept-invitation').hidden = false;
    get('accept-invitation').addEventListener('click', hub.acceptInvitation, { once: true });
    notify('Confirma la invitación individual para entrar al piloto del ATS.', true);
  } else if (hub.connected) {
    notify('Conectando con el seguimiento compartido…', true);
    void refresh();
    setInterval(orderedTick, 5000);
    window.addEventListener('focus', orderedTick);
  } else {
    notify('Modo local. Inicia sesión para ver el seguimiento compartido desde cualquier equipo.');
  }
})();
