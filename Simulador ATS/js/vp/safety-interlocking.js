/* Classic global script: mantiene el ámbito global compartido entre archivos. */


// ------------------------------------------------------------------------------
// 5. ENCLAVAMIENTO DE SEGURIDAD ATS (SEPARACIÓN OBLIGATORIA ENTRE VEHÍCULOS)
// ------------------------------------------------------------------------------

function checkZonesConflict(zoneIds, via, entityType, ignoreEntityId = null, ocupacion = appState, inicioDetenido) {
  const trabajos = ocupacion === appState ? BranchWork.activeOccupancy(ocupacion) : ocupacion;
  return conflictoEnViaPrincipal(zoneIds, via, entityType, ignoreEntityId, trabajos, inicioDetenido);
}

// ------------------------------------------------------------------------------
// 7. ZONA SEGURA / ANDÉN (DESPEJE TEMPORAL DE VÍA PARA PASO DE VEHÍCULOS)
// ------------------------------------------------------------------------------
window.toggleSafeZone = function(crewId, event) {
  if (event) event.stopPropagation();
  const crew = appState.crews.find(item => item.id === crewId);
  if (crew) aplicarZonaSeguraVP([crew], !crew.inSafeZone);
};

function aplicarZonaSeguraVP(cuadrillas, segura) {
  const ids = new Set(cuadrillas.map(item => item.id));
  const cambios = appState.crews.filter(item => ids.has(item.id) && !!item.inSafeZone !== segura);
  if (!cambios.length) return;
  if (!segura) {
    for (const crew of cambios) {
      if (crew.pendingStart) continue;
      const resultado = checkZonesConflict(crew.zones, crew.via, 'crew', crew.id);
      if (resultado.conflict) {
        showToast(resultado.reason, 'danger');
        return;
      }
    }
  }

  const timestamp = new Date().toISOString();
  for (const crew of cambios) {
    crew.inSafeZone = segura;
    if (segura) crew.isWorking = false;
    appState.historyLog.push({
      timestamp,
      action: segura ? 'REPLIEGUE_ZONA_SEGURA' : 'RETORNO_A_VIA',
      detail: `${crew.responsible} · ${segura ? 'Zona segura' : 'Retorno a vía'} · ${crew.zoneLabel} (${crew.via})`
    });
  }
  playSound(segura ? '1up' : 'jump');
  persistState();
  renderAll();
  showToast(`${segura ? 'Zona segura' : 'Retorno a vía'} · ${[...new Set(cambios.map(item => item.via))].join(' y ')}.`, 'success');
}

window.cambiarEstadoVehiculoVP = function(id) {
  const veh = appState.vehicles.find(item => item.id === id);
  if (!veh || veh.pendingStart) return false;
  if (veh.vehicleStopped) {
    const resultado = checkZonesConflict(veh.zones, veh.via, 'vehicle', veh.id);
    if (resultado.conflict) {
      showToast(resultado.reason, 'danger');
      return false;
    }
  }
  veh.vehicleStopped = !veh.vehicleStopped;
  persistState();
  renderAll();
  showToast(veh.vehicleStopped ? 'VAF detenida.' : 'VAF en maniobra.', 'success');
  return true;
};

function concluirTrabajosVP(ids, finalTimeOut, finalNotes) {
  const seleccion = new Set(ids);
  const trabajos = [...appState.crews, ...appState.vehicles].filter(item => seleccion.has(item.id));
  if (!trabajos.length) return;

  const ahora = new Date();
  const hora = finalTimeOut || ahora.toLocaleTimeString('es-PE', { hour12: false, hour: '2-digit', minute: '2-digit' });
  const timestamp = ahora.toISOString();
  const grupoCierre = trabajos.length > 1 ? `${timestamp}|${trabajos[0].id}` : null;
  appState.crews = appState.crews.filter(item => !seleccion.has(item.id));
  appState.vehicles = appState.vehicles.filter(item => !seleccion.has(item.id));

  for (const item of trabajos) {
    item.timeOut = hora;
    item.notes = finalNotes || item.notes || 'Trabajo completado y vía despejada';
    item.status = 'CONCLUIDO';
    item.completedTimestamp = timestamp;
    item.grupoCierre = grupoCierre;
    appState.historyLog.push({
      timestamp,
      action: 'TRABAJO_CONCLUIDO',
      detail: `${item.responsible || item.vehicleType} concluyó en ${item.zoneLabel} (${item.via}) a las ${hora}.`
    });
  }

  appState.completedJobs.unshift(...trabajos);
  if (seleccion.has(appState.selectedTokenForQuickEdit?.id)) {
    appState.selectedTokenForQuickEdit = null;
    document.getElementById('token-quickcard').style.display = 'none';
  }
  document.getElementById('multicrew-popover').hidden = true;
  document.getElementById('vp-token-ctxmenu').style.display = 'none';
  playSound('1up');
  persistState();
  renderAll();
  showToast(`✔ Trabajo concluido en ${[...new Set(trabajos.map(item => item.via))].join(' y ')}.`, 'success');
}

function grupoPermisoKey(c) {
  return c && c.ot && c.type === 'crew' ? `${c.ot}|${c.responsible}` : null;
}

function colorGrupoPermiso(c) {
  const key = grupoPermisoKey(c);
  if (!key) return null;
  const claves = [...new Set(appState.crews.map(grupoPermisoKey).filter(Boolean))];
  return PALETA_GRUPOS_PERMISO[claves.indexOf(key) % PALETA_GRUPOS_PERMISO.length];
}

// Cuadrillas con el mismo permiso y responsable en la misma zona (o ambas vías) comparten
// el estado del primero de su grupo: avanzan, trabajan y hacen emotes juntas.
function asignarSeguidoresDeGrupo() {
  const primero = {};
  appState.crews.forEach(c => {
    c.seguidorDe = null;
    const key = grupoPermisoKey(c);
    if (!key || c.pendingStart) return;
    const lider = primero[key];
    if (!lider) { primero[key] = c; return; }
    if (c.xMin === lider.xMin && c.xMax === lider.xMax) c.seguidorDe = lider.id;
  });
}

function copiarEstadoSeguidor(seguidor, lider) {
  seguidor.x = lider.x;
  seguidor.dir = lider.dir;
  seguidor.isWorking = lider.isWorking;
  seguidor.workTimer = lider.workTimer;
  seguidor.workCountdown = lider.workCountdown;
  seguidor.inSafeZone = lider.inSafeZone;
  // Fase de paso y fundido caminar/trabajar: copiarlos del líder mantiene al grupo
  // con las piernas perfectamente sincronizadas (comparten x en cada frame).
  seguidor.walkPhase = lider.walkPhase;
  seguidor._swing = lider._swing;
}

// Si un trabajo en Vía 2 pasa por el empalme de D1 o D2, pregunta si se conecta.
// Si no pasa por el empalme, no pregunta.
function ofrecerConexionRamal(entidad) {
  if (!entidad || entidad.via !== 'V2' || entidad.inSafeZone) return;
  const opciones = [];
  if (entidad.xMin <= 3010 && entidad.xMax >= 2920) opciones.push('D1');
  if (entidad.xMin <= 3440 && entidad.xMax >= 3340) opciones.push('D2');
  if (!opciones.length) return;
  const d1 = document.getElementById('rc-d1');
  const d2 = document.getElementById('rc-d2');
  d1.hidden = !opciones.includes('D1');
  d2.hidden = !opciones.includes('D2');
  document.getElementById('rc-text').textContent =
    `${entidad.responsible || entidad.vehicleType} (permiso ${entidad.ot || 's/n'}) pasa por el empalme ${opciones.join(' / ')} del ramal. ¿Quieres conectar el mismo trabajo al ramal?`;
  const conectar = (ramal) => {
    closeModal('modal-ramal-conexion');
    crearConexionRamal(entidad, ramal);
  };
  d1.onclick = () => conectar('D1');
  d2.onclick = () => conectar('D2');
  document.getElementById('rc-no').onclick = () => closeModal('modal-ramal-conexion');
  openModal('modal-ramal-conexion');
}

function crearConexionRamal(origen, ramal) {
  const check = checkZonesConflict(['Z-RAMAL-' + ramal], ramal, origen.type);
  if (check.conflict) { showToast(check.reason, 'danger'); return; }
  const xMin = ramal === 'D1' ? 2920 : 3340;
  const xMax = ramal === 'D1' ? 3010 : 3440;
  const copia = {
    ...origen,
    id: `${origen.type === 'crew' ? 'CRW' : 'VEH'}-${ramal}${Date.now().toString().slice(-6)}`,
    via: ramal,
    zones: [ramal === 'D1' ? 'Z-RAMAL-D1' : 'Z-RAMAL-D2'],
    zoneLabel: ramal === 'D1' ? 'Ramal D1 (Vía 2 ⇄ Patio Taller Santa Anita)' : 'Ramal D2 (Vía 2 ⇄ Patio Taller Santa Anita)',
    xMin,
    xMax,
    x: (xMin + xMax) / 2,
    isWorking: false,
    workTimer: 0
  };
  if (origen.type === 'crew') appState.crews.push(copia);
  else appState.vehicles.push(copia);
  appState.historyLog.push({
    timestamp: new Date().toISOString(),
    action: 'CONEXION_RAMAL',
    detail: `${origen.responsible || origen.vehicleType} (${origen.ot || 's/n'}) conectado al ramal ${ramal}.`
  });
  persistState();
  renderAll();
  showToast(`Trabajo conectado al ramal ${ramal}.`, 'success');
}

// Pregunta a qué vía aplicar la acción; si el trabajo solo está en una vía, ejecuta directo
function pedirAlcanceVias(titulo, texto, miembros, cb, alcance = 'individual') {
  if (miembros.length < 2) { cb(miembros); return; }
  document.getElementById('group-scope-title').textContent = titulo;
  document.getElementById('group-scope-text').textContent = texto;
  function configurarBoton(id, seleccion) {
    const boton = document.getElementById(id);
    boton.hidden = !seleccion.length;
    boton.onclick = seleccion.length ? () => {
      closeModal('modal-group-scope');
      cb(seleccion);
    } : null;
  }
  const vias = new Set(miembros.map(item => item.via));
  for (const via of ['V1', 'V2', 'D1', 'D2']) {
    const coincidencias = miembros.filter(item => item.via === via);
    configurarBoton('gs-' + via.toLowerCase(), alcance !== 'individual' ? coincidencias : coincidencias.slice(0, 1));
  }
  const ambas = alcance !== 'individual' && vias.has('V1') && vias.has('V2');
  configurarBoton('gs-ambas', ambas ? miembros.filter(item => item.via === 'V1' || item.via === 'V2') : []);
  configurarBoton('gs-todas', alcance === 'cierre' && vias.size > (ambas ? 2 : 1) ? miembros : []);
  openModal('modal-group-scope');
}
window.reopenCompletedJob = function(jobId) {
  const idx = appState.completedJobs.findIndex(j => j.id === jobId);
  if (idx === -1) return;
  const job = appState.completedJobs[idx];
  
  // VERIFICACIÓN ESTRICTA DE SEGURIDAD ATS ANTES DE REABRIR
  // Bloquea si un vehículo choca con otro o con personal en vía activa
  const conflict = checkZonesConflict(job.zones, job.via, job.type);
  if (conflict.conflict) {
    playSound('forbidden');
    showToast(`🚫 BLOQUEADO POR ENCLAVAMIENTO ATS: No se puede reabrir ${job.responsible || job.vehicleType} en ${job.via}. ${conflict.reason}`, 'danger');
    return;
  }
  
  // Si no hay conflicto, reabrir a vía activa
  appState.completedJobs.splice(idx, 1);
  delete job.isCompleted;
  delete job.status;
  job.timeOut = '';
  
  if (job.type === 'crew') {
    appState.crews.push(job);
  } else {
    appState.vehicles.push(job);
  }
  
  playSound('pokemon_heal');
  persistState();
  renderAll();
  showToast(`✔ ${job.responsible || job.vehicleType} reabierto exitosamente en ${job.zoneLabel} (${job.via}).`, 'success');
};
