// Cada tablero conserva sus fichas. Los ramales se consultan desde ambos mapas.
const BranchWork = (() => {
  const branches = ['D1', 'D2'];
  const keys = ATSHubSession.storageKeys;
  const ns = 'http://www.w3.org/2000/svg';
  let origin;
  let target;
  let records = [];
  let lastSnapshot;

  const yardStorageKey = keys.PTSA;

  function readMap(map) {
    try {
      return JSON.parse(localStorage.getItem(keys[map]) || '{}') || {};
    } catch {
      return {};
    }
  }

  function saveMap(map, data) {
    localStorage.setItem(keys[map], JSON.stringify(data));
    window.dispatchEvent(new Event('ats-tracking-saved'));
  }

  function saveImports(importsByMap) {
    const changes = [];
    for (const [map, imports] of Object.entries(importsByMap)) {
      if (!imports.crews.length && !imports.vehicles.length) continue;
      const original = localStorage.getItem(keys[map]);
      const state = JSON.parse(original || '{}') || {};
      const lists = map === 'VP' ? ['crews', 'vehicles', 'historyLog'] : ['crews', 'vehicles'];
      for (const list of lists) state[list] = [...(state[list] || []), ...imports[list]];
      changes.push({ map, original, state });
    }
    const saved = [];
    try {
      for (const change of changes) {
        localStorage.setItem(keys[change.map], JSON.stringify(change.state));
        saved.push(change);
      }
    } catch (error) {
      for (const { map, original } of saved.reverse()) {
        if (original === null) localStorage.removeItem(keys[map]);
        else localStorage.setItem(keys[map], original);
      }
      throw error;
    }
    if (saved.length) window.dispatchEvent(new Event('ats-tracking-saved'));
  }

  function branchOf(item) {
    return branches.includes(item.via) ? item.via : branches.find(branch => item.zones?.includes('Z-RAMAL-' + branch));
  }

  function branchJobs(state) {
    const jobs = [];
    for (const list of ['crews', 'vehicles']) {
      const type = list === 'crews' ? 'crew' : 'vehicle';
      for (const item of Array.isArray(state[list]) ? state[list] : []) {
        const branch = branchOf(item);
        if (branch) jobs.push({ ...item, type, branch });
      }
    }
    return jobs;
  }

  function read() {
    try {
      const snapshot = localStorage.getItem(keys[origin]);
      if (snapshot === lastSnapshot) return;
      const data = JSON.parse(snapshot || '{}') || {};
      lastSnapshot = snapshot;
      records = branchJobs(data);
    } catch (error) {
      console.warn('No se pudo leer la ocupación de los ramales de ' + origin, error);
    }
  }

  function svg(name, attributes) {
    const node = document.createElementNS(ns, name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    return node;
  }

  function draw() {
    const layer = document.getElementById('other-map-work');
    layer.replaceChildren();
    const yard = target === 'PTSA';
    const scale = yard ? PTSA_DRAW_SCALE : 1;
    for (const branch of branches) {
      const jobs = records.filter(item => item.branch === branch);
      if (!jobs.length) continue;
      const id = branch.toLowerCase();
      const path = document.querySelector(yard ? '#yard-' + id : '#ramal-ptsa-' + id + ' path');
      const activos = jobs.filter(item => !item.pendingStart);
      const color = activos.some(item => item.type === 'vehicle') ? '#38bdf8'
        : !activos.length ? '#94a3b8' : activos.every(item => item.inSafeZone) ? '#14b8a6' : '#f59e0b';
      const span = svg('path', { d: path.getAttribute('d'), transform: 'scale(' + scale + ')',
        fill: 'none', stroke: color, 'stroke-opacity': 0.45, 'stroke-width': yard ? 8 : 12 });
      layer.appendChild(span);
      jobs.forEach((item, i) => {
        const pt = path.getPointAtLength(path.getTotalLength() * (i + 1) / (jobs.length + 1));
        const name = String(item.responsible || item.vehicleType || item.id);
        const group = svg('g', { transform: `translate(${pt.x * scale} ${pt.y * scale + (item.inSafeZone ? (yard ? 24 : -12) : 0)})`,
          'data-origin': origin, 'data-branch': branch, 'data-work-id': item.id, class: item.pendingStart ? 'pending-activity' : '' });
        const title = svg('title', {});
        title.textContent = [origin, branch, name, item.ot, item.pendingStart ? 'En espera' : item.inSafeZone ? 'Zona segura' : item.vehicleStopped ? 'VAF detenida' : 'En vía'].filter(Boolean).join(' · ');
        const vehicle = item.type === 'vehicle';
        const actor = svg('g', {class: (vehicle ? 'veh-visual' : 'crew-visual') + ' sprite-pilot-active'});
        const art = vehicle ? renderVehicleSpritePilot(item) : renderCrewSpritePilot(item);
        if (art) {
          actor.innerHTML = art;
          if (yard) {
            const size = vehicle ? PTSA_VAF_DRAW_SIZE : PTSA_CREW_DRAW_SIZE;
            actor.setAttribute('transform', `scale(${size}) translate(0 -15)`);
          }
        } else actor.appendChild(svg('circle', {cy: -6, r: 7, fill: color}));
        const label = svg('text', { class: 'work-map-label', y: yard && art ? (vehicle ? -88 : -83) : -39, fill: '#f8fafc', stroke: '#081323', 'stroke-width': 4,
          'paint-order': 'stroke', 'font-size': yard ? 18 : 12, 'font-weight': 750, 'text-anchor': 'middle' });
        label.textContent = origin + ' · ' + name + (item.pendingStart ? ' [En espera]' : item.inSafeZone ? ' [Andén Seguro]' : item.vehicleStopped ? ' [VAF detenida]' : '');
        if (item.inSafeZone && !item.pendingStart) {
          label.setAttribute('fill', '#5eead4');
          const atlas = crewSpriteAtlasKey(item);
          if (atlas && art && !SPRITE_PILOT.prefReduced) animateSafe(group, atlas);
        }
        group.append(title, actor, label);
        layer.appendChild(group);
      });
    }
  }

  function animateSafe(group, atlas) {
    const state = SPRITE_PILOT.manifest.assets[atlas].states.safe;
    const start = performance.now();
    function tick(now) {
      if (!group.isConnected) return;
      const index = Math.min(Math.floor((now - start) * (state.fps || 12) / 1000), state.frames.length - 1);
      spritePilotSetFrame(group, atlas, state.frames[index]);
      if (index < state.frames.length - 1) requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }

  function refresh() { read(); draw(); }

  function init(map) {
    target = map;
    origin = map === 'VP' ? 'PTSA' : 'VP';
    refresh();
    window.addEventListener('storage', event => {
      if (event.key === keys[origin] || event.key === null) {
        refresh();
        window.dispatchEvent(new Event('ats-branch-work-changed'));
      }
    });
    window.addEventListener('pageshow', event => {
      refresh();
      if (event.persisted) window.dispatchEvent(new Event('ats-branch-work-changed'));
    });
    window.addEventListener('ats-sprites-ready', draw);
  }

  // Una VAF detenida mantiene la exclusividad entre vehículos.
  function vehicleBlocks(item, incomingType) {
    return incomingType === 'vehicle' || !item.vehicleStopped;
  }

  function responsibleKey(name) {
    return normalizarIdentidadVisual(name).replace(/[\s/]+$/, '');
  }

  function crewBlocksVehicle(crew, stoppedVehicle) {
    if (crew.inSafeZone) return false;
    if (!stoppedVehicle) return true;
    const name = responsibleKey(stoppedVehicle.driver || stoppedVehicle.responsible);
    return !name || name !== responsibleKey(crew.responsible);
  }

  function activeOccupancy(state, ignoreId) {
    const active = item => !item.pendingStart && item.id !== ignoreId;
    return {
      crews: (state.crews || []).filter(active),
      vehicles: (state.vehicles || []).filter(active)
    };
  }

  function planStart(items, occupancy, validate) {
    const stopped = new Set();
    for (const item of items) {
      const result = item.inSafeZone ? null : validate(item, occupancy);
      if (result?.conflict) {
        if (item.type !== 'vehicle' || validate(item, occupancy, item).conflict) return result;
        stopped.add(item.id);
      }
      const list = item.type === 'crew' ? 'crews' : 'vehicles';
      occupancy[list].push(stopped.has(item.id) ? { ...item, vehicleStopped: true } : item);
    }
    return { conflict: false, stopped };
  }

  function confirmStopped(plan) {
    return !plan.stopped.size || window.confirm(
      'Hay personal a pie del mismo responsable. Confirma que la VAF está detenida para registrar el inicio en ese estado.'
    );
  }

  function yardConflict(trackId, type, occupancy, stoppedVehicle) {
    if (trackId === 'manual') return { conflict: false, reason: '' };
    const sameTrack = item => item.via === trackId || item.zones?.includes(trackId);
    const vehicle = occupancy.vehicles.find(item => sameTrack(item) && vehicleBlocks(item, type));
    if (vehicle) {
      return { conflict: true, reason: `${trackId} · ${vehicle.vehicleType || 'VAF'} ${vehicle.vehicleStopped ? 'detenida' : 'en maniobra'}. ${type === 'vehicle' ? 'El sector ya tiene un vehículo auxiliar.' : 'El personal a pie solo puede ingresar cuando la VAF esté detenida.'}` };
    }
    const crew = type === 'vehicle' && occupancy.crews.find(item => sameTrack(item) && crewBlocksVehicle(item, stoppedVehicle));
    if (crew) return { conflict: true, reason: `${trackId} · ${crew.responsible} está en vía. Repliega la cuadrilla a zona segura antes de iniciar la maniobra.` };
    return { conflict: false, reason: '' };
  }

  function conflict(branch, type, map = target, stoppedVehicle, ignoreJob) {
    const other = map === 'VP' ? 'PTSA' : 'VP';
    if (other === origin) read();
    const jobs = other === origin ? records : branchJobs(readMap(other));
    const blocking = jobs.find(item => item.branch === branch && !item.pendingStart && !ignoreJob?.(item) &&
      (item.type === 'vehicle' ? vehicleBlocks(item, type) : (type === 'vehicle' && crewBlocksVehicle(item, stoppedVehicle))));
    return blocking ? { conflict: true, reason: `${branch} ocupado desde ${other} por ${blocking.responsible || blocking.vehicleType || blocking.id}.` } : null;
  }

  return { init, refresh, conflict, yardConflict, yardStorageKey, vpStorageKey: keys.VP,
    readMap, saveMap, saveImports, branchOf, branchJobs, activeOccupancy, responsibleKey,
    crewBlocksVehicle, planStart, confirmStopped };
})();

function initWorkDock() {
  const dock = document.getElementById('bottom-dock');
  const toggle = document.getElementById('btn-toggle-dock');
  const close = document.getElementById('btn-close-dock');
  function show(open) {
    dock.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    if (open) close.focus();
    else toggle.focus();
  }
  toggle.addEventListener('click', () => show(dock.hidden));
  close.addEventListener('click', () => show(false));
  dock.addEventListener('keydown', event => {
    if (event.key === 'Escape') show(false);
  });
}

function filasBitacoraPorEstado(state) {
  const terminadas = state.activeTab === 'completed';
  const tipo = document.getElementById('dock-type-filter').value;
  const trabajos = terminadas ? state.completedJobs : [...state.crews, ...state.vehicles]
    .filter(item => !!item.pendingStart === (state.activeTab === 'imported'));
  return trabajos.filter(item => !tipo || item.type === tipo)
    .map(item => ({ ...item, isCompleted: terminadas }));
}

function mensajeBitacoraVacia(state) {
  if (state.searchQuery || document.getElementById('dock-type-filter').value) {
    return 'No hay trabajos que coincidan con los filtros.';
  }
  if (state.activeTab === 'completed') return 'Todavía no hay actividades terminadas.';
  if (state.activeTab === 'imported') return 'No hay actividades importadas en espera de inicio.';
  return 'No hay actividades en curso.';
}

function anexarFilaBitacora(tbody, fila) {
  const encabezados = tbody.parentElement.tHead.rows[0].cells;
  fila.setAttribute('role', 'row');
  Array.from(fila.cells).forEach((celda, indice) => {
    celda.setAttribute('role', 'cell');
    celda.dataset.label = encabezados[indice].textContent;
  });
  tbody.appendChild(fila);
}
