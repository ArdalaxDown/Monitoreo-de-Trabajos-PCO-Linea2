// Cada tablero conserva sus fichas. El otro muestra una proyección de solo lectura.
const BranchWork = (() => {
  const branches = ['D1', 'D2'];
  const keys = { VP: 'ATS_REPLICA_VP_V7_ULTIMATE', PTSA: 'ATS_PTSA_STATE_V1' };
  const ns = 'http://www.w3.org/2000/svg';
  let origin;
  let target;
  let records = [];
  let lastSnapshot;

  const yardStorageKey = keys.PTSA;

  function readYard() {
    try {
      return JSON.parse(localStorage.getItem(yardStorageKey) || '{}') || {};
    } catch {
      return {};
    }
  }

  function saveYardImports(imports) {
    if (!imports.crews.length && !imports.vehicles.length) return;
    const yard = JSON.parse(localStorage.getItem(yardStorageKey) || '{}') || {};
    for (const list of ['crews', 'vehicles']) {
      yard[list] = [...(yard[list] || []), ...imports[list]];
    }
    localStorage.setItem(yardStorageKey, JSON.stringify(yard));
  }

  function read() {
    try {
      const snapshot = localStorage.getItem(keys[origin]);
      if (snapshot === lastSnapshot) return;
      const data = JSON.parse(snapshot || '{}') || {};
      lastSnapshot = snapshot;
      records = [];
      for (const [list, type] of [['crews', 'crew'], ['vehicles', 'vehicle']]) {
        for (const item of Array.isArray(data[list]) ? data[list] : []) {
          for (const branch of branches) {
            if (item.via === branch || item.zones?.includes('Z-RAMAL-' + branch)) {
              records.push({ ...item, type, branch });
            }
          }
        }
      }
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
          'data-origin': origin, 'data-branch': branch, class: item.pendingStart ? 'pending-activity' : '' });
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
      if (event.key === keys[origin] || event.key === null) refresh();
    });
    window.addEventListener('pageshow', refresh);
    window.addEventListener('ats-sprites-ready', draw);
  }

  // Una VAF detenida mantiene la exclusividad entre vehículos.
  function vehicleBlocks(item, incomingType) {
    return incomingType === 'vehicle' || !item.vehicleStopped;
  }

  function yardConflict(trackId, type, occupancy) {
    if (trackId === 'manual') return { conflict: false, reason: '' };
    const sameTrack = item => item.via === trackId || item.zones?.includes(trackId);
    const vehicle = occupancy.vehicles.find(item => sameTrack(item) && vehicleBlocks(item, type));
    if (vehicle) {
      return { conflict: true, reason: `${trackId} · ${vehicle.vehicleType || 'VAF'} ${vehicle.vehicleStopped ? 'detenida' : 'en maniobra'}. ${type === 'vehicle' ? 'El sector ya tiene un vehículo auxiliar.' : 'El personal a pie solo puede ingresar cuando la VAF esté detenida.'}` };
    }
    const crew = type === 'vehicle' && occupancy.crews.find(item => sameTrack(item) && !item.inSafeZone);
    if (crew) return { conflict: true, reason: `${trackId} · ${crew.responsible} está en vía. Repliega la cuadrilla a zona segura antes de iniciar la maniobra.` };
    return { conflict: false, reason: '' };
  }

  function conflict(branch, type) {
    read();
    const blocking = records.find(item => item.branch === branch && !item.pendingStart &&
      (item.type === 'vehicle' ? vehicleBlocks(item, type) : (type === 'vehicle' && !item.inSafeZone)));
    return blocking ? { conflict: true, reason: `${branch} ocupado desde ${origin} por ${blocking.responsible || blocking.vehicleType || blocking.id}.` } : null;
  }

  return { init, conflict, yardConflict, yardStorageKey, readYard, saveYardImports };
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
