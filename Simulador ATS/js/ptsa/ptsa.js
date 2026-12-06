/**
 * ==============================================================================
 * SIMULADOR ATS — PATIO TALLER SANTA ANITA (PTSA)
 * PCO LÍNEA 2 · ESQUEMA DE TRABAJO
 * Esquema basado en PTSA Plano a mano.pdf
 * ==============================================================================
 */

// BLOQUEO ABSOLUTO DEL MENÚ CONTEXTUAL DEL NAVEGADOR
window.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  e.stopPropagation();
  return false;
}, { capture: true });

// ------------------------------------------------------------------------------
// 1. CATÁLOGO DE VÍAS TK Y SECTORES DE PATIO TALLER SANTA ANITA (PTSA)
// ------------------------------------------------------------------------------
// Las zonas reutilizan los ejes dibujados en ptsa.html y el contorno de Zona Manual.
const PTSA_DRAW_SCALE = 3;
const PTSA_TRACK_HALF_WIDTH = 6.5;
const PTSA_WORK_ZONES = ['TK1', 'TK2', 'TK3', 'TK4', 'TK5', 'TestTrack'].map(id => ({
  id,
  label: id,
  name: `${id} · Zona Automática`,
  pathId: `yard-${id.toLowerCase()}`
}));
for (const id of ['D1', 'D2']) {
  PTSA_WORK_ZONES.push({ id, label: id, name: 'Ramal ' + id + ' hacia VP',
    pathId: 'yard-' + id.toLowerCase(), isBranch: true });
}
PTSA_WORK_ZONES.push({
  id: 'manual',
  label: 'Zona Manual',
  name: 'Zona Manual',
  pathId: 'yard-manual-zone',
  anchor: { x: 600, y: 209 }
});

const PTSA_PLAN_WIDTH = 3234;
const PTSA_PLAN_HEIGHT = 1446;

// Seccionamiento mostrado por el tablero PTSA. VP conserva su propio estado.
const ZONAS_CATENARIA_PTSA = [
  { id: 'A', label: 'Zona A', coverage: 'TK1 a TK5 · D1 / D2', tracks: ['TK1', 'TK2', 'TK3', 'TK4', 'TK5', 'D1', 'D2'] },
  { id: 'B', label: 'Zona B', coverage: 'Zona Manual', tracks: ['manual'] },
  { id: 'C', label: 'Zona C', coverage: 'TestTrack', tracks: ['TestTrack'] }
];
const PTSA_LEGACY_CATENARY = {
  'Z-101': 'A', 'Z-102': 'A', 'Z-103': 'B', 'Z-104': 'B', 'Z-105': 'C'
};

function restoreCatenaryPTSA(saved) {
  const savedCuts = Array.isArray(saved.deenergizedZones) ? saved.deenergizedZones : [];
  const cuts = new Set(savedCuts.map(id => PTSA_LEGACY_CATENARY[id] ?? id));
  return {
    ...ptsaState.catenary,
    ...saved,
    deenergizedZones: ZONAS_CATENARIA_PTSA.filter(zone => cuts.has(zone.id)).map(zone => zone.id)
  };
}

// ------------------------------------------------------------------------------
// 2. ESTADO GLOBAL PTSA
// ------------------------------------------------------------------------------
const ptsaState = {
  crews: [],
  vehicles: [],
  completedJobs: [],
  historyLog: [],
  activeTab: 'active',
  searchQuery: '',
  selectedTokenForQuickEdit: null,
  mapSelection: null,
  
  catenary: {
    deenergizedZones: [],
    interactiveMode: false
  },
  
  isDraggingPegman: false,
  draggedType: null,
  hoveredTrackId: null,
  draggedZonesSet: new Set(),
  isCurrentHoverForbidden: false,
  forbiddenReason: '',
  reassigningEntity: null,
  
  audioEnabled: true,
  audioCtx: null,
  
  pdfOrientation: false,
  viewBox: { x: 0, y: 0, width: PTSA_PLAN_WIDTH, height: PTSA_PLAN_HEIGHT },
  isPanning: false,
  startPan: { x: 0, y: 0 },
  
  STORAGE_KEY: BranchWork.yardStorageKey
};

// ------------------------------------------------------------------------------
// 3. SINTETIZADOR DE AUDIO
// ------------------------------------------------------------------------------
function getAudioContext() {
  if (!ptsaState.audioCtx) {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (AudioContext) ptsaState.audioCtx = new AudioContext();
  }
  if (ptsaState.audioCtx && ptsaState.audioCtx.state === 'suspended') {
    ptsaState.audioCtx.resume();
  }
  return ptsaState.audioCtx;
}

function playSound(type) {
  if (!ptsaState.audioEnabled) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    
    if (type === 'coin' || type === 'drop') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(987.77, now);
      osc.frequency.setValueAtTime(1318.51, now + 0.08);
      gain.gain.setValueAtTime(0.1, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.35);
    } else if (type === 'jump') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(160, now);
      osc.frequency.exponentialRampToValueAtTime(680, now + 0.12);
      gain.gain.setValueAtTime(0.09, now);
      gain.gain.linearRampToValueAtTime(0.001, now + 0.12);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.12);
    } else if (type === 'forbidden' || type === 'hazard') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(840, now);
      osc.frequency.linearRampToValueAtTime(160, now + 0.14);
      gain.gain.setValueAtTime(0.16, now);
      gain.gain.linearRampToValueAtTime(0.001, now + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.28);
    } else if (type === '1up' || type === 'finish') {
      const notes = [783.99, 739.99, 622.25, 440.00, 659.25, 830.61, 1046.50];
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + idx * 0.07);
        gain.gain.setValueAtTime(0.1, now + idx * 0.07);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.07 + 0.07);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.07);
        osc.stop(now + idx * 0.07 + 0.07);
      });
    }
  } catch (e) {
    console.warn('Audio no disponible', e);
  }
}

// ------------------------------------------------------------------------------
// 4. INICIALIZACIÓN
// ------------------------------------------------------------------------------
document.addEventListener('DOMContentLoaded', () => {
  initClock();
  initSoundToggle();
  initQuickNav();
  initWorkZonesPTSA();
  initPanZoomControls();
  initPegmanDragDropPTSA();
  initQuickEditCardPTSA();
  initModalsPTSA();
  initDockTabsAndSearchPTSA();
  initYardLayoutPTSA();
  initCatenaryControlPTSA();
  initDailySheetModalPTSA();
  
  BranchWork.init('PTSA');
  window.addEventListener('ats-sprites-ready', renderYardContextPTSA);
  window.addEventListener('ats-branch-work-changed', () => {
    renderTablePTSA();
    updateCountersPTSA();
    renderYardContextPTSA();
  });
  loadPersistedStatePTSA();
  renderAllPTSA();
  initAnimationEnginePTSA();
  window.addEventListener('storage', event => {
    if (event.key !== ptsaState.STORAGE_KEY) return;
    loadPersistedStatePTSA();
    renderAllPTSA();
  });
  
});

function initClock() {
  const clockEl = document.getElementById('clock-display');
  function update() {
    const now = new Date();
    const h = String(now.getHours()).padStart(2, '0');
    const m = String(now.getMinutes()).padStart(2, '0');
    const s = String(now.getSeconds()).padStart(2, '0');
    clockEl.textContent = `${h}:${m}:${s}`;
  }
  update();
  setInterval(update, 1000);
}

function initSoundToggle() {
  const btn = document.getElementById('btn-sound-toggle');
  const icon = document.getElementById('sound-icon');
  const text = document.getElementById('sound-text');
  
  btn.addEventListener('click', () => {
    ptsaState.audioEnabled = !ptsaState.audioEnabled;
    if (ptsaState.audioEnabled) {
      btn.classList.add('sound-on');
      icon.textContent = '🔊';
      text.textContent = 'Audio ATS';
      playSound('coin');
      showToast('Audio ATS activado en PTSA', 'success');
    } else {
      btn.classList.remove('sound-on');
      icon.textContent = '🔇';
      text.textContent = 'Silenciado';
      showToast('Audio silenciado', 'info');
    }
    persistStatePTSA();
  });
}

function initQuickNav() {
  document.querySelectorAll('#station-quicknav .nav-pill').forEach(pill => {
    pill.addEventListener('click', () => {
      const targetX = parseFloat(pill.getAttribute('data-x'));
      const targetY = parseFloat(pill.getAttribute('data-y')) || 500;
      if (!isNaN(targetX)) {
        smoothGlideToPoint(targetX, targetY);
        playSound('jump');
      }
    });
  });
}

let ptsaGlideFrame;

function smoothGlideToPoint(targetX, targetY) {
  cancelAnimationFrame(ptsaGlideFrame);
  if (ptsaState.pdfOrientation) {
    [targetX, targetY] = [PTSA_PLAN_HEIGHT - targetY, targetX];
  }
  const bounds = ptsaPlanBounds();
  const windowWidth = 1000;
  const windowHeight = 520;
  const targetViewX = Math.max(0, Math.min(bounds.width - windowWidth, targetX - windowWidth / 2));
  const targetViewY = Math.max(0, Math.min(bounds.height - windowHeight, targetY - windowHeight / 2));
  
  const startX = ptsaState.viewBox.x;
  const startY = ptsaState.viewBox.y;
  const startTime = performance.now();
  const duration = 400;
  
  function step(time) {
    const elapsed = time - startTime;
    const progress = Math.min(elapsed / duration, 1);
    const eased = 1 - Math.pow(1 - progress, 3);
    
    ptsaState.viewBox.x = startX + (targetViewX - startX) * eased;
    ptsaState.viewBox.y = startY + (targetViewY - startY) * eased;
    ptsaState.viewBox.width = windowWidth;
    ptsaState.viewBox.height = windowHeight;
    
    const svg = document.getElementById('ptsa-track-svg');
    svg.setAttribute('viewBox', `${ptsaState.viewBox.x} ${ptsaState.viewBox.y} ${ptsaState.viewBox.width} ${ptsaState.viewBox.height}`);
    
    if (progress < 1) ptsaGlideFrame = requestAnimationFrame(step);
  }
  ptsaGlideFrame = requestAnimationFrame(step);
}

// ------------------------------------------------------------------------------
// 5. ENCLAVAMIENTO DE SEGURIDAD EN PATIO TALLER (PTSA)
// ------------------------------------------------------------------------------
function checkPTSAConflict(trackId, entityType, ignoreEntityId = null) {
  if (!trackId) return { conflict: false, reason: '' };
  
  if (trackId === 'D1' || trackId === 'D2') {
    const remoteConflict = BranchWork.conflict(trackId, entityType);
    if (remoteConflict) return remoteConflict;
  }
  const activos = items => items.filter(item => !item.pendingStart && item.id !== ignoreEntityId);
  return BranchWork.yardConflict(trackId, entityType, {
    crews: activos(ptsaState.crews),
    vehicles: activos(ptsaState.vehicles)
  });
}

// ------------------------------------------------------------------------------
// 6. ARRASTRE Y COLOCACIÓN PEGMAN EN VÍAS TK DE PTSA
// ------------------------------------------------------------------------------
function initPegmanDragDropPTSA() {
  const ghost = document.getElementById('pegman-drag-ghost');
  const ghostEmoji = document.getElementById('ghost-emoji');
  const ghostViaBadge = document.getElementById('ghost-via-badge');
  const prohibitionHud = document.getElementById('prohibition-hud');
  const prohibitionText = document.getElementById('prohibition-text');
  
  const chipCrew = document.getElementById('chip-crew');
  const chipVehicle = document.getElementById('chip-vehicle');
  let hoverConflict = null;
  
  function startDragging(type, clientX, clientY, reassigning = null) {
    ptsaState.isDraggingPegman = true;
    ptsaState.reassigningEntity = reassigning;
    ptsaState.draggedType = type;
    ptsaState.hoveredTrackId = null;
    ptsaState.draggedZonesSet.clear();
    ptsaState.isCurrentHoverForbidden = false;
    ptsaState.forbiddenReason = '';
    
    ghostEmoji.textContent = type === 'crew' ? '👷' : '🚜';
    ghostViaBadge.textContent = 'ZONA DE TRABAJO PTSA';
    ghostViaBadge.className = 'ghost-via-badge via-v2';
    
    ghost.style.display = 'flex';
    ghost.style.left = `${clientX}px`;
    ghost.style.top = `${clientY}px`;
    
    playSound('jump');
  }
  
  if (chipCrew) {
    chipCrew.addEventListener('mousedown', (e) => {
      if (e.button === 0) { e.preventDefault(); startDragging('crew', e.clientX, e.clientY); }
    });
  }
  if (chipVehicle) {
    chipVehicle.addEventListener('mousedown', (e) => {
      if (e.button === 0) { e.preventDefault(); startDragging('vehicle', e.clientX, e.clientY); }
    });
  }

  document.addEventListener('click', event => {
    const button = event.target.closest('[data-ptsa-move], #quickcard-btn-move');
    if (!button) return;
    const item = button.id === 'quickcard-btn-move' ? ptsaState.selectedTokenForQuickEdit : {
      id: button.dataset.ptsaMove,
      type: button.dataset.workType,
      fromVP: button.dataset.fromVp === 'true'
    };
    if (!item) return;
    const dock = document.getElementById('bottom-dock');
    if (!dock.hidden) document.getElementById('btn-close-dock').click();
    document.getElementById('token-quickcard').style.display = 'none';
    ptsaState.isPanning = false;
    startDragging(item.type, event.clientX, event.clientY, { id: item.id, fromVP: item.fromVP });
    showToast(item.fromVP
      ? 'Selecciona D1 o D2 en el plano. Esc para cancelar.'
      : 'Selecciona el destino en el plano. Esc para cancelar.', 'info');
  });

  const map = document.getElementById('ptsa-track-svg');
  window.addEventListener('storage', () => { hoverConflict = null; });
  map.addEventListener('click', event => {
    if (!ptsaState.reassigningEntity) return;
    event.preventDefault();
    event.stopPropagation();
    finalizeDropPTSA(event.clientX, event.clientY);
  }, true);

  window.addEventListener('keydown', event => {
    if (event.key === 'Escape' && ptsaState.reassigningEntity) {
      clearDragPTSA();
      showToast('Reubicación cancelada.', 'info');
    }
  });

  function checkDestination(zone) {
    const moving = ptsaState.reassigningEntity;
    if (moving?.fromVP) {
      if (!zone.isBranch) return { conflict: true, reason: 'El trabajo de VP se puede reubicar entre D1 y D2.' };
      return conflictoEnViaPrincipal(
        ['Z-RAMAL-' + zone.id], zone.id, ptsaState.draggedType, moving.id,
        BranchWork.activeOccupancy(BranchWork.readMap('VP'), moving.id));
    }
    return checkPTSAConflict(zone.id, ptsaState.draggedType, moving?.id);
  }
  
  window.addEventListener('mousemove', (e) => {
    if (!ptsaState.isDraggingPegman) return;
    ghost.style.left = `${e.clientX}px`;
    ghost.style.top = `${e.clientY}px`;
    
    const svgPoint = getSvgPointPTSA(e.clientX, e.clientY);
    const hitTrack = findWorkZonePTSA(svgPoint);
    
    ghostViaBadge.className = 'ghost-via-badge via-v2';
    if (hitTrack) {
      if (ptsaState.hoveredTrackId !== hitTrack.id || !hoverConflict) {
        hoverConflict = checkDestination(hitTrack);
      }
      ptsaState.hoveredTrackId = hitTrack.id;
      ghostViaBadge.textContent = hitTrack.label;
      
      if (hoverConflict.conflict) {
        if (!ptsaState.isCurrentHoverForbidden) playSound('forbidden');
        ptsaState.isCurrentHoverForbidden = true;
        ptsaState.forbiddenReason = hoverConflict.reason;
        
        prohibitionHud.style.display = 'flex';
        prohibitionHud.style.left = `${e.clientX}px`;
        prohibitionHud.style.top = `${e.clientY - 50}px`;
        prohibitionText.textContent = hoverConflict.reason;
        ghostViaBadge.className = 'ghost-via-badge via-forbidden';
      } else {
        clearForbiddenPTSA();
      }
      renderDragSpanPTSA(hitTrack);
    } else {
      ptsaState.hoveredTrackId = null;
      clearForbiddenPTSA();
      clearDragSpanPTSA();
      ghostViaBadge.textContent = 'ZONA DE TRABAJO PTSA';
    }
  });
  
  function clearForbiddenPTSA() {
    ptsaState.isCurrentHoverForbidden = false;
    ptsaState.forbiddenReason = '';
    prohibitionHud.style.display = 'none';
  }

  function clearDragPTSA() {
    ghost.style.display = 'none';
    ptsaState.isDraggingPegman = false;
    ptsaState.reassigningEntity = null;
    clearForbiddenPTSA();
    clearDragSpanPTSA();
  }
  
  window.addEventListener('mouseup', (e) => {
    if (!ptsaState.isDraggingPegman || ptsaState.reassigningEntity) return;
    finalizeDropPTSA(e.clientX, e.clientY);
  });
  
  function finalizeDropPTSA(clientX, clientY) {
    if (!ptsaState.isDraggingPegman) return;
    
    const svgPoint = getSvgPointPTSA(clientX, clientY);
    const hitTrack = findWorkZonePTSA(svgPoint);
    
    if (!hitTrack) {
      if (!ptsaState.reassigningEntity) clearDragPTSA();
      return;
    }
    
    const conflict = checkDestination(hitTrack);
    if (conflict.conflict) {
      playSound('hazard');
      showToast(`🚫 BLOQUEADO: ${conflict.reason}`, 'danger');
      if (!ptsaState.reassigningEntity) clearDragPTSA();
      return;
    }
    
    clearForbiddenPTSA();
    clearDragSpanPTSA();
    playSound('coin');
    
    const curTime = new Date().toLocaleTimeString('es-PE', { hour12: false, hour: '2-digit', minute: '2-digit' });
    const destination = positionInZonePTSA(hitTrack, svgPoint);
    
    if (ptsaState.reassigningEntity) {
      const { id, fromVP } = ptsaState.reassigningEntity;
      if (fromVP) {
        if (actuarRamalVP(id, 'mover', { via: hitTrack.id })) clearDragPTSA();
        return;
      }
      const existing = [...ptsaState.crews, ...ptsaState.vehicles].find(item => item.id === id);
      clearDragPTSA();
      if (!existing) {
        showToast('El trabajo ya no está disponible para moverlo.', 'warning');
        return;
      }
      existing.via = hitTrack.id;
      existing.zones = [hitTrack.id];
      existing.zoneLabel = hitTrack.name;
      Object.assign(existing, destination);
      manualPatrolCursorsPTSA.delete(existing);
      
      ptsaState.historyLog.push({
        timestamp: new Date().toISOString(),
        action: 'REUBICACION_PTSA',
        detail: `${existing.responsible || existing.vehicleType} reubicado en ${hitTrack.name}.`
      });
      showToast(`✔ ${existing.responsible || existing.vehicleType} reubicado en ${hitTrack.name}.`, 'success');
      
      persistStatePTSA();
      renderAllPTSA();
      return;
    }
    
    if (ptsaState.draggedType === 'crew') {
      const count = ptsaState.crews.length + 1;
      const newCrew = {
        id: `CRW-P${Date.now().toString().slice(-4)}`,
        type: 'crew',
        responsible: `Cuadrilla Taller #${count}`,
        company: 'Taller Material Rodante',
        count: 4,
        radio: `Ch-01 / Maniobras`,
        via: hitTrack.id,
        zones: [hitTrack.id],
        zoneLabel: hitTrack.name,
        ...destination,
        speed: 12,
        dir: 1,
        isWorking: true,
        inSafeZone: false,
        timeIn: curTime,
        timeOut: '',
        notes: 'Mantenimiento preventivo en nave de talleres'
      };
      ptsaState.crews.push(newCrew);
      showToast(`👷 ${newCrew.responsible} asignada a ${hitTrack.label}.`, 'success');
    } else {
      const count = ptsaState.vehicles.length + 1;
      const newVeh = {
        id: `VEH-P${Date.now().toString().slice(-4)}`,
        type: 'vehicle',
        vehicleType: `Dresina Patio D-P0${Math.min(count, 9)}`,
        driver: `Operador Taller ${count}`,
        leader: `Jefe de Maniobras PTSA`,
        company: 'Vía y Catenaria PTSA',
        radio: `Ch-01 / Maniobras`,
        via: hitTrack.id,
        zones: [hitTrack.id],
        zoneLabel: hitTrack.name,
        ...destination,
        speed: 18,
        dir: 1,
        timeIn: curTime,
        timeOut: '',
        notes: 'Maniobra interna en cocheras PTSA'
      };
      ptsaState.vehicles.push(newVeh);
      showToast(`🚜 ${newVeh.vehicleType} en maniobra sobre ${hitTrack.label}.`, 'success');
    }
    
    clearDragPTSA();
    persistStatePTSA();
    renderAllPTSA();
  }
}

// Proyecta el puntero sobre segmentos cortos precalculados del eje SVG.
function closestPointOnTrackPTSA(zone, point) {
  let best = { distanceSquared: Infinity, trackDistance: 0 };
  for (let i = 1; i < zone.samples.length; i++) {
    const start = zone.samples[i - 1];
    const end = zone.samples[i];
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const offsetX = point.x - start.x;
    const offsetY = point.y - start.y;
    const projection = (offsetX * dx + offsetY * dy) / (dx * dx + dy * dy);
    const fraction = Math.max(0, Math.min(1, projection));
    const distanceSquared = (offsetX - fraction * dx) ** 2 + (offsetY - fraction * dy) ** 2;
    if (distanceSquared < best.distanceSquared) {
      best = { distanceSquared, trackDistance: (i - 1 + fraction) * zone.sampleStep };
    }
  }
  return best;
}

function findWorkZonePTSA(point) {
  const localPoint = new DOMPoint(point.x / PTSA_DRAW_SCALE, point.y / PTSA_DRAW_SCALE);
  let closest = null;
  let minDistanceSquared = PTSA_TRACK_HALF_WIDTH ** 2;
  for (const zone of PTSA_WORK_ZONES) {
    if (zone.anchor) {
      if (zone.path.isPointInFill(localPoint)) return zone;
      continue;
    }
    const { distanceSquared } = closestPointOnTrackPTSA(zone, localPoint);
    if (distanceSquared < minDistanceSquared) {
      minDistanceSquared = distanceSquared;
      closest = zone;
    }
  }
  return closest;
}

function positionInZonePTSA(zone, point) {
  const localPoint = point && new DOMPoint(point.x / PTSA_DRAW_SCALE, point.y / PTSA_DRAW_SCALE);
  if (zone.anchor) {
    const position = localPoint && zone.path.isPointInFill(localPoint) ? localPoint : zone.anchor;
    return { x: position.x * PTSA_DRAW_SCALE, y: position.y * PTSA_DRAW_SCALE, trackDistance: null };
  }
  const trackDistance = localPoint ? closestPointOnTrackPTSA(zone, localPoint).trackDistance : zone.length / 2;
  const position = zone.path.getPointAtLength(trackDistance);
  return { x: position.x * PTSA_DRAW_SCALE, y: position.y * PTSA_DRAW_SCALE, trackDistance };
}

function createZoneHighlightPTSA(zone, color, opacity) {
  const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  shape.setAttribute('d', zone.path.getAttribute('d'));
  shape.setAttribute('transform', `scale(${PTSA_DRAW_SCALE})`);
  shape.setAttribute('class', 'ptsa-zone-highlight');
  shape.setAttribute('data-work-zone', zone.id);
  shape.setAttribute('stroke', color);
  shape.setAttribute('stroke-width', zone.anchor ? 1.6 : 2 * PTSA_TRACK_HALF_WIDTH);
  shape.setAttribute('fill', zone.anchor ? color : 'none');
  shape.setAttribute(zone.anchor ? 'fill-opacity' : 'stroke-opacity', opacity);
  return shape;
}

function renderDragSpanPTSA(zone) {
  const layer = document.getElementById('drag-selection-layer');
  const color = ptsaState.isCurrentHoverForbidden ? '#ef4444' : ptsaState.draggedType === 'crew' ? '#f59e0b' : '#38bdf8';
  const highlight = layer.firstElementChild;
  if (highlight?.dataset.workZone === zone.id && highlight.getAttribute('stroke') === color) return;
  layer.replaceChildren(createZoneHighlightPTSA(zone, color, 0.42));
}

function clearDragSpanPTSA() {
  const spanLayer = document.getElementById('drag-selection-layer');
  if (spanLayer) spanLayer.innerHTML = '';
}

function getSvgPointPTSA(clientX, clientY) {
  const svg = document.getElementById('ptsa-track-svg');
  const pt = svg.createSVGPoint();
  pt.x = clientX;
  pt.y = clientY;
  return pt.matrixTransform(document.getElementById('ptsa-plan').getScreenCTM().inverse());
}

// ------------------------------------------------------------------------------
// 7. HITBOXES Y TRAMOS DE VÍAS TK EN SVG
// ------------------------------------------------------------------------------
function initWorkZonesPTSA() {
  const labels = document.getElementById('yard-track-labels');
  labels.replaceChildren();
  PTSA_WORK_ZONES.forEach(trk => {
    trk.path = document.getElementById(trk.pathId);
    if (trk.anchor) return;
    trk.length = trk.path.getTotalLength();
    const segments = Math.ceil(trk.length / 5);
    trk.sampleStep = trk.length / segments;
    trk.samples = Array.from({ length: segments + 1 }, (_, index) => trk.path.getPointAtLength(index * trk.sampleStep));

    if (trk.isBranch) return; // Los enlaces D1/D2 ya llevan placa propia.
    // Los rótulos quedan sobre las rectas, fuera de las agujas.
    const ns = 'http://www.w3.org/2000/svg';
    const badge = document.createElementNS(ns, 'g');
    badge.setAttribute('class', 'yard-track-badge');
    const labelX = ['TK1', 'TK2'].includes(trk.id) ? 640 : 574;
    const label = positionInZonePTSA(trk, { x: labelX * PTSA_DRAW_SCALE, y: (labelX === 640 ? 54 : 365) * PTSA_DRAW_SCALE });
    badge.setAttribute('transform', `translate(${labelX} ${label.y / PTSA_DRAW_SCALE})`);
    const plate = document.createElementNS(ns, 'rect');
    const width = trk.id === 'TestTrack' ? 74 : 37;
    plate.setAttribute('x', -width / 2);
    plate.setAttribute('y', -7.5);
    plate.setAttribute('width', width);
    plate.setAttribute('height', 15);
    plate.setAttribute('rx', 3);
    const text = document.createElementNS(ns, 'text');
    text.setAttribute('y', 3.6);
    text.textContent = trk.id;
    badge.append(plate, text);
    labels.appendChild(badge);
  });
}

// ------------------------------------------------------------------------------
// 8. CONTROLES DE ZOOM Y PANEO
// ------------------------------------------------------------------------------
function ptsaPlanBounds() {
  return ptsaState.pdfOrientation
    ? { x: 0, y: 0, width: PTSA_PLAN_HEIGHT, height: PTSA_PLAN_WIDTH }
    : { x: 0, y: 0, width: PTSA_PLAN_WIDTH, height: PTSA_PLAN_HEIGHT };
}

function initPanZoomControls() {
  const svg = document.getElementById('ptsa-track-svg');
  const container = document.getElementById('svg-pan-zoom-container');
  
  function applyViewBox() {
    svg.setAttribute('viewBox', `${ptsaState.viewBox.x} ${ptsaState.viewBox.y} ${ptsaState.viewBox.width} ${ptsaState.viewBox.height}`);
  }
  
  document.getElementById('btn-zoom-in').addEventListener('click', () => { zoomByFactor(0.85); });
  document.getElementById('btn-zoom-out').addEventListener('click', () => { zoomByFactor(1.18); });
  function fitPlan() {
    cancelAnimationFrame(ptsaGlideFrame);
    ptsaState.viewBox = ptsaPlanBounds();
    applyViewBox();
    playSound('coin');
  }
  document.getElementById('btn-zoom-reset').addEventListener('click', fitPlan);
  document.getElementById('btn-zoom-fit').addEventListener('click', fitPlan);
  document.getElementById('ptsa-orientation').addEventListener('click', (event) => {
    ptsaState.pdfOrientation = !ptsaState.pdfOrientation;
    const plan = document.getElementById('ptsa-plan');
    if (ptsaState.pdfOrientation) plan.setAttribute('transform', `translate(${PTSA_PLAN_HEIGHT} 0) rotate(90)`);
    else plan.removeAttribute('transform');
    event.currentTarget.setAttribute('aria-pressed', String(ptsaState.pdfOrientation));
    fitPlan();
  });

  function zoomByFactor(factor) {
    const nw = ptsaState.viewBox.width * factor;
    const nh = ptsaState.viewBox.height * factor;
    if (nw >= 600 && nw <= 6000) {
      ptsaState.viewBox.x -= (nw - ptsaState.viewBox.width) / 2;
      ptsaState.viewBox.y -= (nh - ptsaState.viewBox.height) / 2;
      ptsaState.viewBox.width = nw;
      ptsaState.viewBox.height = nh;
      applyViewBox();
    }
  }
  
  container.addEventListener('wheel', (e) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 0.88 : 1.14;
    zoomByFactor(factor);
  }, { passive: false });
  
  container.addEventListener('mousedown', (e) => {
    if (ptsaState.isDraggingPegman || e.target.closest('.modal-overlay') || e.target.closest('.action-btn')) return;
    if (e.button === 0) {
      ptsaState.isPanning = true;
      ptsaState.startPan = { x: e.clientX, y: e.clientY };
    }
  });
  
  window.addEventListener('mousemove', (e) => {
    if (!ptsaState.isPanning) return;
    const dx = (e.clientX - ptsaState.startPan.x) * (1 / svg.getScreenCTM().a);
    const dy = (e.clientY - ptsaState.startPan.y) * (1 / svg.getScreenCTM().d);
    ptsaState.viewBox.x -= dx;
    ptsaState.viewBox.y -= dy;
    ptsaState.startPan = { x: e.clientX, y: e.clientY };
    applyViewBox();
  });
  
  window.addEventListener('mouseup', () => { ptsaState.isPanning = false; });
}

// ------------------------------------------------------------------------------
// 9. RENDERIZADO VISUAL COMPLETO EN PTSA
// ------------------------------------------------------------------------------
function initYardLayoutPTSA() {
  initWorkDock();
  document.getElementById('ptsa-context-clear').addEventListener('click', () => selectYardFocusPTSA(null));
}

function selectYardFocusPTSA(selection) {
  ptsaState.mapSelection = selection;
  renderYardContextPTSA();
}

function renderYardContextPTSA() {
  const { mapSelection, crews, vehicles } = ptsaState;
  const item = mapSelection?.id && (mapSelection.fromVP
    ? BranchWork.branchJobs(BranchWork.readMap('VP')).find(job => job.id === mapSelection.id)
    : [...crews, ...vehicles].find(job => job.id === mapSelection.id));
  if (mapSelection?.id && !item) ptsaState.mapSelection = null;
  const zoneId = item?.via ?? (mapSelection?.id ? null : mapSelection?.zone);
  const zone = PTSA_WORK_ZONES.find(work => work.id === zoneId);
  const name = document.getElementById('ptsa-context-title');
  const route = document.getElementById('ptsa-context-route');
  const status = document.getElementById('ptsa-context-status');
  name.textContent = item ? item.responsible || item.driver || item.vehicleType || 'Trabajo en PTSA' : zone?.label ?? 'Patio Taller';
  route.hidden = !item || !zone;
  route.textContent = route.hidden ? '' : zone.label;
  document.getElementById('ptsa-context-clear').hidden = !zone;

  if (item) {
    status.textContent = item.pendingStart ? 'En espera de inicio' : item.inSafeZone ? 'Zona segura' : item.vehicleStopped ? 'VAF detenida' : item.type === 'vehicle' ? 'Vehículo auxiliar en patio' : 'Cuadrilla en vía';
    status.dataset.status = item.pendingStart ? 'pending' : item.inSafeZone ? 'safe' : item.type;
  } else {
    const localCrews = crews.filter(job => !job.pendingStart && (!zone || job.via === zone.id));
    const localVehicles = vehicles.filter(job => !job.pendingStart && (!zone || job.via === zone.id));
    const safeCount = localCrews.filter(job => job.inSafeZone).length;
    status.textContent = `${localCrews.length - safeCount} en vía · ${safeCount} en zona segura · ${localVehicles.length} VAF`;
    delete status.dataset.status;
  }

  document.querySelectorAll('#work-span-layer [data-work-zone]').forEach(span => {
    span.classList.toggle('vp-span-selected', span.dataset.workZone === zoneId);
  });
  const capa = mapSelection?.fromVP ? 'other-map-work' : 'dynamic-entities-layer';
  document.querySelector('#ptsa-plan .yard-token-selected')?.classList.remove('yard-token-selected');
  if (item) {
    document.querySelector(`#${capa} [data-work-id="${CSS.escape(String(item.id))}"]`)?.classList.add('yard-token-selected');
  }
  document.querySelectorAll('#work-table-body tr[data-work-id]').forEach(row => {
    const selected = !!item && row.dataset.workId === item.id && (row.dataset.fromVp === 'true') === !!mapSelection.fromVP;
    if (selected) row.setAttribute('aria-current', 'true');
    else row.removeAttribute('aria-current');
  });
}

function renderAllPTSA() {
  renderWorkSpansPTSA();
  renderEntitiesDOMPTSA();
  updateCountersPTSA();
  renderTablePTSA();
  renderCatenaryMapPTSA();
  renderYardContextPTSA();
}

function renderWorkSpansPTSA() {
  const layer = document.getElementById('work-span-layer');
  layer.replaceChildren();
  const visibleJobs = new Map();
  for (const item of [...ptsaState.crews, ...ptsaState.vehicles]) {
    if (item.pendingStart) continue;
    const visible = visibleJobs.get(item.via);
    if (visible && !visible.inSafeZone && item.inSafeZone) continue;
    visibleJobs.set(item.via, item);
  }
  for (const item of visibleJobs.values()) {
    const zone = PTSA_WORK_ZONES.find(zone => zone.id === item.via);
    if (!zone) continue;
    const color = item.type === 'vehicle' ? '#38bdf8' : item.inSafeZone ? '#14b8a6' : '#f59e0b';
    const highlight = createZoneHighlightPTSA(zone, color, 0.3);
    highlight.addEventListener('click', (event) => {
      event.stopPropagation();
      openQuickEditPTSA(item, event.clientX, event.clientY);
    });
    layer.appendChild(highlight);
  }
}

function renderEntitiesDOMPTSA() {
  const layer = document.getElementById('dynamic-entities-layer');
  asignarVariantesSprite(ptsaState.crews, getCrewModel, 'crew');
  asignarVariantesSprite(ptsaState.vehicles, getVehicleModel, 'vehicle');
  const tokens = document.createDocumentFragment();
  for (const item of [...ptsaState.crews, ...ptsaState.vehicles]) {
    const zone = PTSA_WORK_ZONES.find(zone => zone.id === item.via);
    if (zone) tokens.appendChild(createYardTokenPTSA(item, zone));
  }
  layer.replaceChildren(tokens);
}

// ------------------------------------------------------------------------------
// 10. MOTOR DE ANIMACIÓN EN PTSA
// ------------------------------------------------------------------------------
function initAnimationEnginePTSA() {
  let previous = performance.now();
  function tick(timestamp) {
    const dt = Math.min((timestamp - previous) / 1000, 0.1);
    previous = timestamp;
    for (const items of [ptsaState.crews, ptsaState.vehicles]) {
      for (const item of items) {
        const view = yardSpriteNodesPTSA.get(item);
        if (!view || item.pendingStart) continue;
        if (yardMotionPreferencePTSA.matches) {
          view.body.removeAttribute('transform');
          continue;
        }
        const crew = item.type === 'crew';
        const speed = item.inSafeZone || item.vehicleStopped ? 0 : Math.abs(item.speed ?? (crew ? 10 : 16));
        const zone = view.zone;
        const startX = item.x;
        const startY = item.y;
        if (speed > 0 && zone.anchor) {
          advanceManualPatrolPTSA(item, speed * dt);
        } else if (speed > 0) {
          manualPatrolCursorsPTSA.delete(item);
          const distance = item.trackDistance + speed * (item.dir || 1) * dt / PTSA_DRAW_SCALE;
          item.trackDistance = Math.max(0, Math.min(zone.length, distance));
          if (distance >= zone.length) item.dir = -1;
          if (distance <= 0) item.dir = 1;
          const index = Math.min(Math.floor(item.trackDistance / zone.sampleStep), zone.samples.length - 2);
          const start = zone.samples[index];
          const end = zone.samples[index + 1];
          const fraction = item.trackDistance / zone.sampleStep - index;
          item.x = (start.x + (end.x - start.x) * fraction) * PTSA_DRAW_SCALE;
          item.y = (start.y + (end.y - start.y) * fraction) * PTSA_DRAW_SCALE;
        }
        const dx = item.x - startX;
        if (Math.abs(dx) > 0.005 && Math.sign(dx) !== view.direction) {
          view.direction = Math.sign(dx);
          view.facing.setAttribute('transform', `scale(${view.direction} 1)`);
        }
        if (speed > 0 && (item.x !== startX || item.y !== startY)) {
          view.token.setAttribute('transform', `translate(${item.x.toFixed(2)} ${item.y.toFixed(2)})`);
        }
        if (!crew && speed > 0) {
          const gain = Math.min(speed / 24, 1);
          const suspension = (Math.sin(timestamp / 95) * .55 * gain).toFixed(2);
          const pitch = (Math.sin(timestamp / 155) * .47 * gain).toFixed(2);
          view.body.setAttribute('transform', `translate(0 ${suspension}) rotate(${pitch})`);
        } else if (!crew && view.body.hasAttribute('transform')) {
          view.body.removeAttribute('transform');
        }
        if (view.atlasKey) {
          let state = speed ? 'drive' : 'idle';
          if (crew) state = speed ? 'walk' : spritePilotStateForCrew(item);
          const walkDistance = Math.hypot(dx, item.y - startY) / PTSA_CREW_DRAW_SIZE;
          const frame = item.vehicleStopped
            ? SPRITE_PILOT.manifest.assets[view.atlasKey].states.idle.frames[0]
            : advanceSpritePilotFrame(item, view.atlasKey, state, dt, false, walkDistance)?.frame;
          if (frame != null && frame !== view.lastFrame) {
            spritePilotSetFrame(view.token, view.atlasKey, frame);
            view.lastFrame = frame;
          }
        }
        if (crew && !item.inSafeZone && typeof CrewArcade !== 'undefined') {
          CrewArcade.tick(view.token, timestamp);
        }
      }
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
}

// ------------------------------------------------------------------------------
// 11. MODAL Y EDICIÓN RÁPIDA EN PTSA
// ------------------------------------------------------------------------------
function initQuickEditCardPTSA() {
  const viaSelect = document.getElementById('quickcard-via');
  if (viaSelect) {
    viaSelect.innerHTML = '';
    PTSA_WORK_ZONES.forEach(t => {
      const opt = document.createElement('option');
      opt.value = t.id;
      opt.textContent = `${t.id}: ${t.name}`;
      viaSelect.appendChild(opt);
    });
  }
  
  const card = document.getElementById('token-quickcard');
  const btnClose = document.getElementById('quickcard-close');
  const btnSave = document.getElementById('quickcard-btn-save');
  const btnSafe = document.getElementById('quickcard-btn-safezone');
  const btnStop = document.getElementById('quickcard-btn-vaf-stop');
  btnSafe.addEventListener('click', () => {
    const item = ptsaState.selectedTokenForQuickEdit;
    const changed = item?.fromVP ? actuarRamalVP(item.id, 'estado') : cambiarEstadoTrabajoPTSA(item);
    if (changed) card.style.display = 'none';
  });
  btnStop.addEventListener('click', () => {
    const item = ptsaState.selectedTokenForQuickEdit;
    const changed = item?.fromVP ? actuarRamalVP(item.id, 'estado') : cambiarEstadoTrabajoPTSA(item);
    if (changed) card.style.display = 'none';
  });
  const btnFinish = document.getElementById('quickcard-btn-finish');
  const btnDel = document.getElementById('quickcard-btn-del');
  
  if (btnClose) btnClose.addEventListener('click', () => { card.style.display = 'none'; });
  
  if (btnSave) {
    btnSave.addEventListener('click', () => {
      if (!ptsaState.selectedTokenForQuickEdit) return;
      const tok = ptsaState.selectedTokenForQuickEdit;
      const respInput = document.getElementById('quickcard-resp');
      const compSelect = document.getElementById('quickcard-company');
      const radioInput = document.getElementById('quickcard-radio');
      const countInput = document.getElementById('quickcard-count');
      const notesInput = document.getElementById('quickcard-notes');
      
      if (tok.fromVP) {
        if (actuarRamalVP(tok.id, 'editar', {
          name: respInput.value.trim(),
          company: compSelect.value.trim(),
          radio: radioInput.value.trim(),
          notes: notesInput.value.trim(),
          count: parseInt(countInput.value, 10),
          protectedWorkZone: document.getElementById('quickcard-protected-zone').value.trim(),
          via: viaSelect.value
        })) card.style.display = 'none';
        return;
      }

      const newVia = viaSelect.value || tok.via;
      const conflict = newVia !== tok.via && checkPTSAConflict(newVia, tok.type, tok.id);
      if (conflict?.conflict) {
        playSound('hazard');
        showToast('🚫 ' + conflict.reason, 'danger');
        return;
      }
      
      const trk = PTSA_WORK_ZONES.find(t => t.id === newVia);
      if (trk && tok.via !== newVia) Object.assign(tok, positionInZonePTSA(trk));
      tok.via = newVia;
      tok.zones = [newVia];
      tok.zoneLabel = trk ? trk.name : newVia;
      
      const responsable = tok.type === 'vehicle' ? 'driver' : 'responsible';
      tok[responsable] = respInput.value.trim() || tok[responsable];
      tok.company = compSelect.value.trim();
      tok.radio = radioInput.value.trim() || tok.radio;
      tok.notes = notesInput.value.trim() || tok.notes;
      tok.protectedWorkZone = document.getElementById('quickcard-protected-zone').value.trim();
      if (tok.type === 'crew') tok.count = parseInt(countInput.value, 10) || 4;
      
      card.style.display = 'none';
      playSound('coin');
      persistStatePTSA();
      renderAllPTSA();
      showToast(`✔ Trabajo actualizado en ${tok.zoneLabel}.`, 'success');
    });
  }
  
  if (btnFinish) {
    btnFinish.addEventListener('click', () => {
      if (!ptsaState.selectedTokenForQuickEdit) return;
      const item = ptsaState.selectedTokenForQuickEdit;
      if (item.fromVP) actuarRamalVP(item.id, 'concluir');
      else concludeJobPTSA(item.id);
      card.style.display = 'none';
    });
  }
  
  if (btnDel) {
    btnDel.addEventListener('click', () => {
      if (!ptsaState.selectedTokenForQuickEdit) return;
      const item = ptsaState.selectedTokenForQuickEdit;
      if (item.fromVP) actuarRamalVP(item.id, 'despejar');
      else removeEntityPTSA(item.id);
      card.style.display = 'none';
    });
  }
}

function openQuickEditPTSA(item, clientX, clientY) {
  ptsaState.selectedTokenForQuickEdit = item;
  selectYardFocusPTSA({ id: item.id, fromVP: !!item.fromVP });
  const card = document.getElementById('token-quickcard');
  const title = document.getElementById('quickcard-title');
  const respInput = document.getElementById('quickcard-resp');
  const compSelect = document.getElementById('quickcard-company');
  const radioInput = document.getElementById('quickcard-radio');
  const countInput = document.getElementById('quickcard-count');
  const countBox = document.getElementById('quickcard-count-box');
  const viaSelect = document.getElementById('quickcard-via');
  const notesInput = document.getElementById('quickcard-notes');
  const seguro = document.getElementById('quickcard-btn-safezone');
  const detener = document.getElementById('quickcard-btn-vaf-stop');
  seguro.hidden = item.type !== 'crew';
  detener.hidden = item.type !== 'vehicle' || !!item.pendingStart;
  seguro.textContent = item.inSafeZone ? 'Volver a vía' : 'Zona segura';
  detener.textContent = item.vehicleStopped ? 'Reanudar VAF' : 'Detener VAF';
  
  title.innerHTML = `<span>${item.type === 'crew' ? '👷' : '🚜'}</span> Editar trabajo ${item.fromVP ? 'de VP' : 'en PTSA'} <span style="cursor:pointer;" id="quickcard-close">✕</span>`;
  respInput.value = (item.type === 'vehicle' ? item.driver || item.responsible : item.responsible) || item.vehicleType;
  compSelect.value = item.company || 'Taller Material Rodante';
  radioInput.value = item.radio || 'Ch-01 / Maniobras';
  notesInput.value = item.notes || '';
  document.getElementById('quickcard-protected-zone').value = item.protectedWorkZone || '';
  for (const option of viaSelect.options) {
    option.disabled = !!item.fromVP && !['D1', 'D2'].includes(option.value);
  }
  viaSelect.value = item.via;
  
  if (item.type === 'crew') {
    countBox.style.display = 'flex';
    countInput.value = item.count || 4;
  } else {
    countBox.style.display = 'none';
  }
  
  card.style.display = 'flex';
  document.getElementById('quickcard-close').onclick = () => { card.style.display = 'none'; };
}

function concludeJobPTSA(jobId) {
  let item = null;
  const cIdx = ptsaState.crews.findIndex(c => c.id === jobId);
  if (cIdx !== -1) item = ptsaState.crews.splice(cIdx, 1)[0];
  else {
    const vIdx = ptsaState.vehicles.findIndex(v => v.id === jobId);
    if (vIdx !== -1) item = ptsaState.vehicles.splice(vIdx, 1)[0];
  }
  if (!item) return;
  
  item.timeOut = new Date().toLocaleTimeString('es-PE', { hour12: false, hour: '2-digit', minute: '2-digit' });
  item.status = 'CONCLUIDO';
  ptsaState.completedJobs.unshift(item);
  if (ptsaState.selectedTokenForQuickEdit?.id === item.id) {
    ptsaState.selectedTokenForQuickEdit = null;
    document.getElementById('token-quickcard').style.display = 'none';
  }
  if (ptsaState.mapSelection?.id === item.id) ptsaState.mapSelection = null;
  
  playSound('1up');
  persistStatePTSA();
  renderAllPTSA();
  showToast(`✔ Trabajo ${item.responsible || item.vehicleType} marcado como CONCLUIDO en PTSA.`, 'success');
}

function removeEntityPTSA(id) {
  ptsaState.crews = ptsaState.crews.filter(c => c.id !== id);
  ptsaState.vehicles = ptsaState.vehicles.filter(v => v.id !== id);
  playSound('jump');
  persistStatePTSA();
  renderAllPTSA();
  showToast('Trabajo despejado del patio.', 'warning');
}

// ------------------------------------------------------------------------------
// 12. TABLA BITÁCORA Y PESTAÑAS PTSA
// ------------------------------------------------------------------------------
function initDockTabsAndSearchPTSA() {
  document.querySelectorAll('.dock-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.dock-tab').forEach(t => {
        t.classList.toggle('active', t === tab);
        t.setAttribute('aria-pressed', String(t === tab));
      });
      ptsaState.activeTab = tab.getAttribute('data-tab');
      playSound('click');
      renderTablePTSA();
    });
  });
  
  document.getElementById('dock-type-filter').addEventListener('change', renderTablePTSA);
  const searchInput = document.getElementById('dock-search-input');
  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      ptsaState.searchQuery = e.target.value.toLowerCase().trim();
      renderTablePTSA();
    });
  }
  
  const btnClearAll = document.getElementById('btn-clear-all');
  if (btnClearAll) {
    btnClearAll.addEventListener('click', () => {
      if (confirm('¿Confirmas el despeje de todos los trabajos en Patio Taller Santa Anita?')) {
        ptsaState.crews = [];
        ptsaState.vehicles = [];
        playSound('hazard');
        persistStatePTSA();
        renderAllPTSA();
        showToast('Patio Taller despejado.', 'warning');
      }
    });
  }
}

function escapeYardText(value) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function ramalesVPEnBitacora() {
  const vp = BranchWork.readMap('VP');
  const remotos = { crews: [], vehicles: [], completedJobs: [] };
  for (const item of BranchWork.branchJobs(vp)) {
    const lista = item.type === 'crew' ? 'crews' : 'vehicles';
    remotos[lista].push({ ...item, via: item.branch, fromVP: true });
  }
  for (const item of vp.completedJobs || []) {
    const branch = BranchWork.branchOf(item);
    if (branch) remotos.completedJobs.push({ ...item, via: branch, fromVP: true });
  }
  return remotos;
}

function actuarRamalVP(id, accion, cambios) {
  const vp = BranchWork.readMap('VP');
  const item = [...(vp.crews || []), ...(vp.vehicles || [])].find(job => job.id === id);
  const branch = item && BranchWork.branchOf(item);
  if (!branch) {
    showToast('El trabajo ya no está asignado a D1 o D2.', 'warning');
    return false;
  }
  const crew = item.type === 'crew';
  const ahora = new Date();
  const hora = ahora.toLocaleTimeString('es-PE', { hour12: false, hour: '2-digit', minute: '2-digit' });
  const validar = (trabajo, ocupacion, inicioDetenido) =>
    conflictoEnViaPrincipal(trabajo.zones, trabajo.via, trabajo.type, trabajo.id, ocupacion, inicioDetenido);
  const ocupacion = BranchWork.activeOccupancy(vp, id);
  const avisarConflicto = resultado => {
    if (resultado.conflict) showToast(resultado.reason, 'danger');
    return resultado.conflict;
  };
  let evento;

  if (accion === 'iniciar') {
    if (!item.pendingStart) return false;
    const plan = BranchWork.planStart([item], ocupacion, validar);
    if (avisarConflicto(plan) || !BranchWork.confirmStopped(plan)) return false;
    item.pendingStart = false;
    item.timeIn = hora;
    if (plan.stopped.has(id)) item.vehicleStopped = true;
    evento = 'INICIO_ACTIVIDAD';
  } else if (accion === 'estado') {
    if (!crew && item.pendingStart) return false;
    const estado = crew ? 'inSafeZone' : 'vehicleStopped';
    if (item[estado] && !item.pendingStart && avisarConflicto(validar(item, ocupacion))) return false;
    item[estado] = !item[estado];
    if (crew) item.isWorking = false;
    evento = crew ? (item[estado] ? 'REPLIEGUE_ZONA_SEGURA' : 'RETORNO_A_VIA') :
      (item[estado] ? 'VAF_DETENIDA' : 'VAF_EN_MANIOBRA');
  } else if (accion === 'editar' || accion === 'mover') {
    if (cambios.via !== branch && ['D1', 'D2'].includes(cambios.via)) {
      const zone = ZONAS_VIA.find(z => z.ramalId === cambios.via);
      const destino = { ...item, via: cambios.via, zones: [zone.id] };
      if (!item.pendingStart && !item.inSafeZone && avisarConflicto(validar(destino, ocupacion))) return false;
      Object.assign(item, destino, { zoneLabel: zone.name, xMin: zone.xStart, xMax: zone.xEnd, x: (zone.xStart + zone.xEnd) / 2 });
    }
    if (accion === 'editar') {
      const campo = crew ? 'responsible' : 'driver';
      item[campo] = cambios.name || item[campo];
      for (const key of ['company', 'radio', 'notes', 'protectedWorkZone']) item[key] = cambios[key];
      if (crew && Number.isInteger(cambios.count) && cambios.count > 0) item.count = cambios.count;
    }
    evento = accion === 'mover' ? 'REUBICACION_VP' : 'EDICION_TRABAJO';
  } else if (accion === 'concluir' || accion === 'despejar') {
    if (accion === 'despejar' && !window.confirm(`¿Despejar este trabajo de ${branch}?`)) return false;
    const lista = crew ? 'crews' : 'vehicles';
    vp[lista] = vp[lista].filter(job => job.id !== id);
    if (accion === 'concluir') {
      Object.assign(item, { timeOut: hora, status: 'CONCLUIDO', completedTimestamp: ahora.toISOString() });
      (vp.completedJobs ||= []).unshift(item);
    }
    evento = accion === 'concluir' ? 'TRABAJO_CONCLUIDO' : 'TRABAJO_DESPEJADO';
  } else {
    return false;
  }
  (vp.historyLog ||= []).push({
    timestamp: ahora.toISOString(),
    action: evento,
    detail: `${item.responsible || item.vehicleType} · ${item.zoneLabel} (${item.via}) · desde PTSA`
  });
  try {
    BranchWork.saveMap('VP', vp);
  } catch {
    showToast('No se pudo guardar el trabajo en Vía Principal.', 'danger');
    return false;
  }
  BranchWork.refresh();
  renderTablePTSA();
  updateCountersPTSA();
  renderYardContextPTSA();
  showToast(`Trabajo actualizado en ${item.via}.`, 'success');
  return true;
}

function renderTablePTSA() {
  const tbody = document.getElementById('work-table-body');
  if (!tbody) return;
  tbody.innerHTML = '';
  
  const remotos = ramalesVPEnBitacora();
  let rows = filasBitacoraPorEstado({
    ...ptsaState,
    crews: [...ptsaState.crews, ...remotos.crews],
    vehicles: [...ptsaState.vehicles, ...remotos.vehicles],
    completedJobs: [...ptsaState.completedJobs, ...remotos.completedJobs]
  });

  if (ptsaState.searchQuery) {
    const q = ptsaState.searchQuery;
    rows = rows.filter(r => {
      const resp = (r.responsible || r.vehicleType || '').toLowerCase();
      const comp = (r.company || '').toLowerCase();
      const via = (r.via || '').toLowerCase();
      return resp.includes(q) || comp.includes(q) || via.includes(q) || [r.ot, r.notes, r.driver].some(v => (v || '').toLowerCase().includes(q));
    });
  }
  
  if (rows.length === 0) {
    tbody.innerHTML = `<tr role="row"><td role="cell" colspan="13" class="work-dock-empty">${mensajeBitacoraVacia(ptsaState)}</td></tr>`;
    return;
  }
  
  rows.forEach(item => {
    const isCrew = item.type === 'crew';
    const zone = PTSA_WORK_ZONES.find(zone => zone.id === item.via);
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td class="dock-permit"><strong>${escapeYardText(item.ot || '—')}</strong></td>
      <td class="dock-responsible"><strong class="${item.pendingStart ? 'work-waiting-name' : ''}">${escapeYardText((isCrew ? item.responsible : item.driver || item.responsible) || item.vehicleType || '—')}</strong>
        ${!isCrew && (item.driver || item.responsible) ? `<small>${escapeYardText(item.vehicleType || '')}</small>` : ''}
      </td>
      <td class="dock-observation">${escapeYardText(item.notes || '—')}</td>
      <td><span class="tag-badge ${item.isCompleted ? 'tag-completed' : (isCrew ? 'tag-crew' : 'tag-vehicle')}">${item.isCompleted ? '✔ Concluido' : (isCrew ? '👷 Cuadrilla' : '🚜 Vehículo')}</span></td>
      <td>${escapeYardText(item.company)}</td>
      <td><span class="tag-badge tag-via-1" style="background:#0284c7; color:#fff;">${escapeYardText(zone?.label || item.via)}</span>${item.fromVP ? ' <small>VP</small>' : ''}</td>
      <td><strong>${escapeYardText(item.zoneLabel)}</strong></td>
      <td><strong style="color:#38bdf8;">${escapeYardText(item.radio)}</strong></td>
      <td>${isCrew ? `${escapeYardText(item.count)} pers.` : escapeYardText(item.leader || '—')}</td>
      <td><span style="color:${item.pendingStart && !item.isCompleted ? '#94a3b8' : '#10b981'}; font-weight:bold;">${item.isCompleted ? '✔ Concluido' : item.pendingStart ? 'En espera' : item.inSafeZone ? '🛡️ Zona segura' : item.vehicleStopped ? 'VAF detenida' : '● En Vía'}</span></td>
      <td>${escapeYardText(item.timeIn || '—')}</td>
      <td>${escapeYardText(item.timeOut || 'Pendiente')}</td>
      <td>
        ${item.fromVP && !item.isCompleted ? '' : !item.isCompleted ? `
          ${item.pendingStart ? `<button class="btn-table-action btn-start-work" onclick="iniciarActividadPTSA('${item.id}')">Iniciar actividad</button>` : ''}
          ${zone ? '' : '<span>Tramo anterior · fuera del plano</span>'}
          ${isCrew || !item.pendingStart ? `<button class="btn-table-action ${isCrew ? 'btn-safe-zone' : ''}" onclick="cambiarEstadoTrabajoPorIdPTSA('${item.id}')">${isCrew ? item.inSafeZone ? 'Volver a vía' : 'Zona segura' : item.vehicleStopped ? 'Reanudar VAF' : 'Detener VAF'}</button>` : ''}
          <button class="btn-table-action btn-finish-action" onclick="concludeJobPTSA('${item.id}')">Concluir</button>
          <button class="btn-table-action danger" onclick="removeEntityPTSA('${item.id}')">Despejar</button>
        ` : `<span style="color:#64748b;">Archivado</span>`}
      </td>
    `;
    const acciones = tr.lastElementChild;
    acciones.classList.add('dock-row-actions');
    if (item.fromVP && !item.isCompleted) {
      const botones = [
        ...(item.pendingStart ? [['Iniciar actividad', 'iniciar', 'btn-start-work']] : []),
        ['Editar', 'editar'],
        ...(isCrew || !item.pendingStart ? [[isCrew
          ? (item.inSafeZone ? 'Volver a vía' : 'Zona segura')
          : (item.vehicleStopped ? 'Reanudar VAF' : 'Detener VAF'), 'estado', isCrew ? 'btn-safe-zone' : '']] : []),
        ['Concluir', 'concluir', 'btn-finish-action'],
        ['Despejar', 'despejar', 'danger']
      ];
      for (const [label, accion, clase = ''] of botones) {
        const boton = document.createElement('button');
        boton.type = 'button';
        boton.className = `btn-table-action ${clase}`;
        boton.textContent = label;
        boton.addEventListener('click', () => {
          if (accion === 'editar') openQuickEditPTSA(item);
          else actuarRamalVP(item.id, accion);
        });
        acciones.appendChild(boton);
      }
    }
    if (!item.isCompleted) {
      const ver = document.createElement('button');
      ver.type = 'button';
      ver.className = 'btn-table-action';
      ver.textContent = 'Ver';
      ver.title = 'Seleccionar trabajo en el plano';
      const seleccionar = () => selectYardFocusPTSA({ id: item.id, fromVP: !!item.fromVP });
      ver.addEventListener('click', seleccionar);
      acciones.insertBefore(ver, acciones.querySelector('.btn-start-work')?.nextSibling || acciones.firstChild);
      if (!item.fromVP) {
        const editar = document.createElement('button');
        editar.type = 'button';
        editar.className = 'btn-table-action';
        editar.textContent = 'Editar';
        editar.addEventListener('click', () => {
          const trabajo = [...ptsaState.crews, ...ptsaState.vehicles].find(job => job.id === item.id);
          if (trabajo) openQuickEditPTSA(trabajo);
        });
        ver.after(editar);
      }
      tr.dataset.workId = item.id;
      tr.dataset.fromVp = String(!!item.fromVP);
      if (ptsaState.mapSelection?.id === item.id && !!ptsaState.mapSelection.fromVP === !!item.fromVP) {
        tr.setAttribute('aria-current', 'true');
      }
      tr.addEventListener('click', event => {
        if (!event.target.closest('button')) seleccionar();
      });

      const move = document.createElement('button');
      move.type = 'button';
      move.className = 'btn-table-action btn-move-action';
      move.textContent = '📍 Mover';
      move.dataset.ptsaMove = item.id;
      move.dataset.workType = item.type;
      move.dataset.fromVp = String(!!item.fromVP);
      acciones.insertBefore(move, acciones.querySelector('.btn-finish-action'));
    }
    tr.cells[2].after(acciones);
    const inicio = tr.cells[tr.cells.length - 2];
    const estado = inicio.previousElementSibling;
    tr.cells[4].after(estado, inicio);
    anexarFilaBitacora(tbody, tr);
  });
}

function cambiarEstadoTrabajoPTSA(item) {
  if (!item) return false;
  const crew = item.type === 'crew';
  if (!crew && item.pendingStart) return false;
  const estado = crew ? 'inSafeZone' : 'vehicleStopped';
  if (item[estado] && !item.pendingStart) {
    const resultado = checkPTSAConflict(item.via, item.type, item.id);
    if (resultado.conflict) {
      showToast(resultado.reason, 'danger');
      return false;
    }
  }

  item[estado] = !item[estado];
  if (crew) item.isWorking = false;
  persistStatePTSA();
  renderAllPTSA();
  showToast(crew ? (item.inSafeZone ? 'Cuadrilla en zona segura.' : 'Cuadrilla en vía.') :
    (item.vehicleStopped ? 'VAF detenida.' : 'VAF en maniobra.'), 'success');
  return true;
}

window.cambiarEstadoTrabajoPorIdPTSA = function(id) {
  const item = [...ptsaState.crews, ...ptsaState.vehicles].find(trabajo => trabajo.id === id);
  cambiarEstadoTrabajoPTSA(item);
};

window.iniciarActividadPTSA = function(id) {
  const item = [...ptsaState.crews, ...ptsaState.vehicles].find(trabajo => trabajo.id === id);
  if (!item?.pendingStart) return;
  const plan = BranchWork.planStart([item], BranchWork.activeOccupancy(ptsaState),
    (trabajo, ocupacion, inicioDetenido) => {
      const remote = ['D1', 'D2'].includes(trabajo.via)
        ? BranchWork.conflict(trabajo.via, trabajo.type, 'PTSA', inicioDetenido) : null;
      return remote || BranchWork.yardConflict(trabajo.via, trabajo.type, ocupacion, inicioDetenido);
    });
  if (plan.conflict) {
    showToast(plan.reason, 'danger');
    return;
  }
  if (!BranchWork.confirmStopped(plan)) return;
  item.pendingStart = false;
  if (plan.stopped.has(id)) item.vehicleStopped = true;
  item.timeIn = new Date().toLocaleTimeString('es-PE', { hour12: false, hour: '2-digit', minute: '2-digit' });
  persistStatePTSA();
  renderAllPTSA();
};

function updateCountersPTSA() {
  const cCount = ptsaState.crews.length;
  const vCount = ptsaState.vehicles.length;
  const remotos = ramalesVPEnBitacora();
  const compCount = ptsaState.completedJobs.length + remotos.completedJobs.length;
  
  const occupied = new Set();
  ptsaState.crews.filter(c => !c.pendingStart && !c.inSafeZone).forEach(c => occupied.add(c.via));
  ptsaState.vehicles.filter(v => !v.pendingStart).forEach(v => occupied.add(v.via));
  
  document.getElementById('counter-crews').textContent = cCount;
  document.getElementById('counter-vehicles').textContent = vCount;
  document.getElementById('counter-zones').textContent = occupied.size;
  
  const bitacora = [...ptsaState.crews, ...ptsaState.vehicles, ...remotos.crews, ...remotos.vehicles];
  const importadas = bitacora.filter(item => item.pendingStart).length;
  document.getElementById('badge-tab-active').textContent = bitacora.length - importadas;
  document.getElementById('badge-tab-imported').textContent = importadas;
  document.getElementById('badge-tab-completed').textContent = compCount;
}

// ------------------------------------------------------------------------------
// 13. CATENARIA Y PARTE DIARIO PTSA
// ------------------------------------------------------------------------------
function renderCatenaryMapPTSA() {
  const surface = document.getElementById('catenary-layer');
  const tunnels = document.getElementById('yard-tunnel-catenary');
  const cuts = ptsaState.catenary.deenergizedZones;
  const estado = cuts.join('|');
  if (surface.dataset.estadoCatenaria === estado) return;
  surface.dataset.estadoCatenaria = estado;
  const ns = 'http://www.w3.org/2000/svg';
  surface.replaceChildren();
  tunnels.replaceChildren();

  for (const electrical of ZONAS_CATENARIA_PTSA) {
    const cut = cuts.includes(electrical.id);
    const status = cut ? '0 V · Corte' : '1500 V';
    const chip = document.querySelector(`[data-ptsa-energy="${electrical.id}"]`);
    chip.classList.toggle('is-cut', cut);
    chip.querySelector('strong').textContent = status;
    const sign = document.querySelector(`[data-yard-energy="${electrical.id}"]`);
    sign.classList.toggle('is-cut', cut);
    sign.querySelector('text').textContent = `${electrical.label} · ${status}`;

    for (const track of electrical.tracks) {
      const zone = PTSA_WORK_ZONES.find(item => item.id === track);
      const geometry = zone.anchor
        ? [...document.querySelectorAll('#yard-manual path')].map(path => path.getAttribute('d')).join(' ')
        : zone.path.getAttribute('d');
      // PTSA's axes are inside the 3× plan. Compensate that scale so the
      // VP stroke widths, dash lengths and animation speeds match.
      const pathData = geometry.replace(/-?(?:\d+(?:\.\d*)?|\.\d+)/g, value => String(Number(value) * PTSA_DRAW_SCALE));
      const group = document.createElementNS(ns, 'g');
      group.setAttribute('class', 'catenary-sector-group');
      group.setAttribute('transform', `scale(${1 / PTSA_DRAW_SCALE})`);
      group.dataset.energyZone = electrical.id;
      group.dataset.power = cut ? 'off' : 'on';
      const parts = cut ? ['catenary-cut-line']
        : ['catenary-corona-arc', 'catenary-plasma-stream', 'catenary-lightning-core'];
      for (const className of parts) {
        const path = document.createElementNS(ns, 'path');
        path.setAttribute('d', pathData);
        path.setAttribute('class', className);
        group.appendChild(path);
      }
      (zone.isBranch ? tunnels : surface).appendChild(group);
    }
  }

  const count = cuts.length;
  const button = document.getElementById('btn-catenary-panel');
  button.classList.toggle('ptsa-catenary-cut', count > 0);
  document.getElementById('catenary-status-text').textContent = count
    ? `Catenaria · ${count} ${count === 1 ? 'corte' : 'cortes'}`
    : 'Catenaria · 1500 V';
}

function initCatenaryControlPTSA() {
  const btn = document.getElementById('btn-catenary-panel');
  const modal = document.getElementById('modal-catenary');
  let opener;
  for (const trigger of [btn, ...document.querySelectorAll('[data-ptsa-energy]')]) {
    trigger.addEventListener('click', () => {
      opener = trigger;
      renderCatenaryGridPTSA();
      openModalPTSA('modal-catenary');
      const zone = trigger.dataset.ptsaEnergy;
      const first = zone ? modal.querySelector(`[data-catenary-zone="${zone}"] button`) : modal.querySelector('[data-close]');
      first?.focus();
    });
  }
  modal.querySelectorAll('[data-close]').forEach(button => {
    button.addEventListener('click', () => opener?.focus());
  });
  modal.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      modal.classList.remove('active');
      opener?.focus();
    }
    if (event.key !== 'Tab') return;
    const buttons = modal.querySelectorAll('button');
    const first = buttons[0];
    const last = buttons[buttons.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });
  
  const btnAllOn = document.getElementById('btn-catenary-all-on');
  if (btnAllOn) btnAllOn.addEventListener('click', () => {
    ptsaState.catenary.deenergizedZones = [];
    playSound('1up');
    persistStatePTSA();
    renderCatenaryMapPTSA();
    renderCatenaryGridPTSA();
    showToast('⚡ Catenaria PTSA 1500V DC restablecida en todo el patio.', 'success');
  });
  
  const btnAllOff = document.getElementById('btn-catenary-all-off');
  if (btnAllOff) btnAllOff.addEventListener('click', () => {
    ptsaState.catenary.deenergizedZones = ZONAS_CATENARIA_PTSA.map(z => z.id);
    playSound('hazard');
    persistStatePTSA();
    renderCatenaryMapPTSA();
    renderCatenaryGridPTSA();
    showToast('⛔ Corte general de tensión 1500V aplicado en PTSA.', 'danger');
  });
}

function renderCatenaryGridPTSA() {
  const grid = document.getElementById('catenary-sector-grid');
  if (!grid) return;
  grid.innerHTML = '';
  
  ZONAS_CATENARIA_PTSA.forEach(z => {
    const isCut = ptsaState.catenary.deenergizedZones.includes(z.id);
    const card = document.createElement('div');
    card.className = `catenary-sector-card ${isCut ? 'deenergized' : ''}`;
    card.dataset.catenaryZone = z.id;
    card.innerHTML = `
      <div class="sector-info">
        <span class="sector-title">${z.label}</span>
        <span class="ptsa-energy-coverage">${z.coverage}</span>
        <span class="sector-status">${isCut ? '⛔ CORTE 0V' : '⚡ 1500V ENERGIZADO'}</span>
      </div>
      <button class="sector-toggle-btn ${isCut ? 'btn-restore' : 'btn-cut'}">
        ${isCut ? 'Restablecer' : 'Cortar 0V'}
      </button>
    `;
    card.querySelector('button').addEventListener('click', () => {
      const idx = ptsaState.catenary.deenergizedZones.indexOf(z.id);
      if (idx !== -1) ptsaState.catenary.deenergizedZones.splice(idx, 1);
      else ptsaState.catenary.deenergizedZones.push(z.id);
      playSound('coin');
      persistStatePTSA();
      renderCatenaryMapPTSA();
      renderCatenaryGridPTSA();
      grid.querySelector(`[data-catenary-zone="${z.id}"] button`)?.focus();
    });
    grid.appendChild(card);
  });
}

function initDailySheetModalPTSA() {
  const btn = document.getElementById('btn-open-daily-sheet');
  const btnPrint = document.getElementById('btn-print-daily-sheet');
  
  if (btn) btn.addEventListener('click', () => {
    generateDailySheetPTSA();
    openModalPTSA('modal-daily-sheet');
  });
  if (btnPrint) btnPrint.addEventListener('click', () => { window.print(); });
}

function generateDailySheetPTSA() {
  const container = document.getElementById('printable-daily-sheet');
  if (!container) return;
  const now = new Date();
  
  let html = `
    <div class="official-sheet-header">
      <div class="official-logo-box">
        <div class="official-logo-badge" style="background:#059669;">PTSA</div>
        <div class="official-title-box">
          <h2>METRO DE LIMA LÍNEA 2 — PATIO TALLER SANTA ANITA (PTSA)</h2>
          <p>PARTE DIARIO OFICIAL DE CONTROL DE MANIOBRAS Y MANTENIMIENTO EN TALLERES</p>
        </div>
      </div>
      <div class="official-meta-box">
        <strong>PARTE DIARIO PTSA</strong><br>
        <span>EMISIÓN: ${now.toLocaleTimeString('es-PE')}</span>
      </div>
    </div>
    <table class="sheet-table" style="width:100%; margin-top:14px;">
      <thead>
        <tr>
          <th>Tipo</th>
          <th>Responsable</th>
          <th>Vía / TK</th>
          <th>Disciplina</th>
          <th>Radio</th>
          <th>Personal</th>
          <th>Hora Ingreso</th>
          <th>Zona de trabajo protegida</th>
          <th>Observaciones</th>
        </tr>
      </thead>
      <tbody>
  `;
  
  if (ptsaState.crews.length === 0 && ptsaState.vehicles.length === 0) {
    html += `<tr><td colspan="9" style="text-align:center; padding:12px;">(Sin trabajos activos en Patio Taller al momento del corte)</td></tr>`;
  } else {
    ptsaState.crews.forEach(c => {
      html += `<tr><td>👷 Cuadrilla</td><td><strong>${escapeYardText(c.responsible)}</strong></td><td>${escapeYardText(PTSA_WORK_ZONES.find(zone => zone.id === c.via)?.label || c.via)}</td><td>${escapeYardText(c.company)}</td><td>${escapeYardText(c.radio)}</td><td>${escapeYardText(c.count)} pers.</td><td>${escapeYardText(c.timeIn)}</td><td>${escapeYardText(c.protectedWorkZone || '—')}</td><td>${escapeYardText(c.notes)}</td></tr>`;
    });
    ptsaState.vehicles.forEach(v => {
      html += `<tr><td>🚜 Vehículo</td><td><strong>${escapeYardText(v.vehicleType)}</strong></td><td>${escapeYardText(PTSA_WORK_ZONES.find(zone => zone.id === v.via)?.label || v.via)}</td><td>${escapeYardText(v.company)}</td><td>${escapeYardText(v.radio)}</td><td>—</td><td>${escapeYardText(v.timeIn)}</td><td>${escapeYardText(v.protectedWorkZone || '—')}</td><td>${escapeYardText(v.notes)}</td></tr>`;
    });
  }
  
  html += `
      </tbody>
    </table>
    <div class="sheet-signatures-box" style="margin-top:24px;">
      <div class="signature-card">
        <h4>CONFORMIDAD DEL OPERADOR PTSA (PCO)</h4>
        <div class="sig-field-line"><span>Firma:</span><div class="handwrite-line"></div></div>
      </div>
      <div class="signature-card">
        <h4>VISTO BUENO JEFE DE PATIO Y TALLERES</h4>
        <div class="sig-field-line"><span>Firma:</span><div class="handwrite-line"></div></div>
      </div>
    </div>
  `;
  container.innerHTML = html;
}

function initModalsPTSA() {
  document.querySelectorAll('[data-close]').forEach(b => {
    b.addEventListener('click', () => {
      const id = b.getAttribute('data-close');
      const m = document.getElementById(id);
      if (m) m.classList.remove('active');
    });
  });
}

function openModalPTSA(id) {
  const m = document.getElementById(id);
  if (m) m.classList.add('active');
}

// ------------------------------------------------------------------------------
// 14. PERSISTENCIA Y TRABAJOS SEMILLA POR DEFECTO EN PTSA
// ------------------------------------------------------------------------------
function persistStatePTSA() {
  try {
    asignarVariantesSprite(ptsaState.crews, getCrewModel, 'crew');
    asignarVariantesSprite(ptsaState.vehicles, getVehicleModel, 'vehicle');
    const payload = {
      crews: ptsaState.crews,
      vehicles: ptsaState.vehicles,
      completedJobs: ptsaState.completedJobs,
      historyLog: ptsaState.historyLog,
      catenary: ptsaState.catenary,
      audioEnabled: ptsaState.audioEnabled
    };
    BranchWork.saveMap('PTSA', payload);
  } catch (e) {
    console.error('Error al guardar estado PTSA:', e);
  }
}

function loadPersistedStatePTSA() {
  try {
    const raw = localStorage.getItem(ptsaState.STORAGE_KEY);
    if (raw) {
      const data = JSON.parse(raw);
      if (Array.isArray(data.crews)) ptsaState.crews = data.crews;
      if (Array.isArray(data.vehicles)) ptsaState.vehicles = data.vehicles;
      if (Array.isArray(data.completedJobs)) ptsaState.completedJobs = data.completedJobs;
      if (Array.isArray(data.historyLog)) ptsaState.historyLog = data.historyLog;
      if (data.catenary) ptsaState.catenary = restoreCatenaryPTSA(data.catenary);
      const trabajos = [...ptsaState.crews, ...ptsaState.vehicles];
      const tienePosicion = item => Number.isFinite(item.x) && Number.isFinite(item.y);
      const ocupadas = trabajos.filter(item => item.via === 'manual' && tienePosicion(item));
      for (const item of trabajos) {
        const zone = PTSA_WORK_ZONES.find(zone => zone.id === item.via);
        if (!zone) continue;
        const nuevoManual = zone.id === 'manual' && !tienePosicion(item);
        const point = tienePosicion(item) ? item : nuevoManual ? elegirPosicionManualPTSA(zone, ocupadas) : undefined;
        Object.assign(item, positionInZonePTSA(zone, point));
        if (nuevoManual) ocupadas.push(item);
      }
    }
  } catch (e) {
    console.warn('Sin datos previos de PTSA');
  }
  
}

function showToast(msg, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const t = document.createElement('div');
  t.className = 'toast';
  if (type === 'success') t.style.borderColor = '#10b981';
  if (type === 'warning') t.style.borderColor = '#f59e0b';
  if (type === 'danger') t.style.borderColor = '#ef4444';
  t.textContent = msg;
  container.appendChild(t);
  setTimeout(() => {
    t.style.animation = 'toastOut 0.25s forwards';
    setTimeout(() => t.remove(), 250);
  }, 3200);
}
