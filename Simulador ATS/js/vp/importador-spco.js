/**
 * ==============================================================================
 * IMPORTADOR DE TRABAJOS DEL SPCO (EXCEL → VERIFICACIÓN → VÍA)
 * Copiar desde Excel (con encabezados), procesar, verificar en tabla e importar.
 * Comparte el borrador y clasifica los destinos desde VP o PTSA.
 *
 * El tramo sale de COMENTARIOS DEL PCO (lo escribe el supervisor):
 *   "E20-E21 via 2"        → tramo E20–E21 solo en Vía 2
 *   "PV20 - E24"           → tramo PV20–E24 en ambas vías (no se dice la vía)
 *   "E21-E20"              → tramo E20–E21 en ambas vías
 *   "PTSA TK3"             → trabajo en Patio Taller
 *
 * Tipo de trabajo: detecta vehículos por el comentario del PCO o por la columna
 * USO DE VAF / TREN (VAF, dresina, Bivial, Lory, camión, etc.).
 * ==============================================================================
 */

// Posiciones (eje X) de los pozos y estaciones, iguales a los botones de navegación
const SPCO_PUNTOS = {
  PV19: { x: 160, label: 'PV19' },
  E20: { x: 480, label: 'E20 Evitamiento' },
  PV20: { x: 860, label: 'PV20' },
  E21: { x: 1260, label: 'E21 Óvalo Sta. Anita' },
  PV21: { x: 1640, label: 'PV21' },
  E22: { x: 1900, label: 'E22 Colectora Ind.' },
  PV22: { x: 2260, label: 'PV22' },
  E23: { x: 2520, label: 'E23 Hermilio Valdizán' },
  PV23: { x: 2720, label: 'PV23' },
  E24: { x: 3180, label: 'E24 Mercado Sta. Anita' },
  PV24: { x: 3450, label: 'PV24' }
};

const SPCO_ALIAS = {
  EVITAMIENTO: 'E20',
  OVALO: 'E21',
  COLECTORA: 'E22',
  HERMILIO: 'E23',
  MERCADO: 'E24',
  MSA: 'E24'
};

const SPCO_COLUMNAS = {
  empresa: 'EMPRESA CONTRATISTA',
  ot: 'ORDEN DE TRABAJO',
  responsable: 'RESPONSABLE DEL TRABAJO',
  cuadrilla: 'CUADRILLA',
  comentario: 'COMENTARIOS DEL PCO',
  zona: 'ZONA ESPECIFICA',
  uso: 'USO DE VAF / TREN',
  radio: 'RADIO TETRA'
};

const SPCO_REGEX_VEHICULO = /\b(VAF|DRESINAS?|UNIMON|UNIMOG|BI[\s-]?VIAL|BIVIA|LOCOMOTOR(?:A|AS|ES)?|VEHICULOS?|CAMION(?:ES|ETA|ETAS)?|GRUAS?|TRACTORES?|EXCAVADORAS?|RETROEXCAVADORAS?|MONTACARGAS|PLATAFORMAS?|VAGONES?|VOLQUETES?|CISTERNAS?|LORRY|LORY)\b/;
const SPCO_REGEX_VEHICULO_USO = /\b(TREN|VAF|DRESINAS?|UNIMON|UNIMOG|BI[\s-]?VIAL|BIVIA|LOCOMOTOR(?:A|AS|ES)?|VEHICULOS?|CAMION(?:ES|ETA|ETAS)?|GRUAS?|TRACTORES?|EXCAVADORAS?|RETROEXCAVADORAS?|MONTACARGAS|PLATAFORMAS?|VAGONES?|VOLQUETES?|CISTERNAS?|LORRY|LORY)\b/;
const SPCO_RAMAL = {
  D1: { xMin: 2920, xMax: 3010, zone: 'Z-RAMAL-D1', label: 'Ramal D1 hacia PTSA' },
  D2: { xMin: 3340, xMax: 3440, zone: 'Z-RAMAL-D2', label: 'Ramal D2 hacia PTSA' }
};

const SPCO_DESDE_PTSA = document.body.classList.contains('ptsa-body');
const SPCO_BORRADOR_KEY = 'ATS_SPCO_BORRADOR_V1';
let spcoFilas = [];
let spcoBorrador = [];

function spcoNorm(str) {
  return String(str || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toUpperCase().replace(/\s+/g, ' ').trim();
}

function spcoEsc(str) {
  return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function spcoParseTSV(text) {
  const rows = [];
  let currentRow = [];
  let currentField = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"') {
      if (inQuotes && i + 1 < text.length && text[i + 1] === '"') {
        currentField += '"';
        i++;
      } else { inQuotes = !inQuotes; }
    } else if (char === '\t' && !inQuotes) {
      currentRow.push(currentField);
      currentField = '';
    } else if ((char === '\n' || char === '\r') && !inQuotes) {
      if (char === '\r' && i + 1 < text.length && text[i + 1] === '\n') i++;
      currentRow.push(currentField);
      currentField = '';
      if (currentRow.some(f => f.trim() !== '')) rows.push(currentRow);
      currentRow = [];
    } else { currentField += char; }
  }
  if (currentField || currentRow.length > 0) {
    currentRow.push(currentField);
    if (currentRow.some(f => f.trim() !== '')) rows.push(currentRow);
  }
  return rows;
}

function spcoBuscarColumna(headers, nombre) {
  const objetivo = spcoNorm(nombre);
  let idx = headers.findIndex(h => spcoNorm(h) === objetivo);
  if (idx === -1) idx = headers.findIndex(h => spcoNorm(h).indexOf(objetivo) !== -1);
  return idx;
}

// Busca pares de puntos tipo "E20-E21 via 2", "PV20 - E24", "ENTRE COLECTORA Y HERMILIO"
function spcoBuscarTramos(t) {
  const reTok = /\b(PV|E)\s*-?\s*(\d{2})\b|\b(EVITAMIENTO|OVALO|COLECTORA|HERMILIO|MERCADO|MSA)\b/g;
  const toks = [];
  let m;
  while ((m = reTok.exec(t)) !== null) {
    const code = m[3] ? SPCO_ALIAS[m[3]] : m[1] + m[2];
    if (toks.length && toks[toks.length - 1].code === code) continue;
    toks.push({ code, inicio: m.index, fin: m.index + m[0].length });
  }

  const tramos = [];
  const desconocidos = [];
  let i = 0;
  while (i < toks.length - 1) {
    const a = toks[i];
    const b = toks[i + 1];
    const conector = t.slice(a.fin, b.inicio);
    const unido = /^\s*(-|–|A|AL|HACIA|Y|ENTRE|DE)?\s*$/.test(conector) && conector.length <= 12;
    if (!unido) { i++; continue; }

    if (!SPCO_PUNTOS[a.code] || !SPCO_PUNTOS[b.code]) {
      desconocidos.push(!SPCO_PUNTOS[a.code] ? a.code : b.code);
      i += 2;
      continue;
    }
    if (a.code === b.code) { i++; continue; }

    const despues = t.slice(b.fin, b.fin + 18);
    const antes = t.slice(Math.max(0, a.inicio - 10), a.inicio);
    const vm = despues.match(/^\s*\(?\s*V(?:IA)?\s*([12])\b/) || antes.match(/V(?:IA)?\s*([12])\s*$/);
    tramos.push({ pa: a.code, pb: b.code, via: vm ? 'V' + vm[1] : null });
    i += 2;
  }
  return { tramos, desconocidos };
}

function spcoBuscarRamales(t) {
  const ramales = [];
  const re = /\bD\s*[- ]?\s*([12])\b/g;
  let m;
  while ((m = re.exec(t)) !== null) {
    const id = 'D' + m[1];
    if (!ramales.includes(id)) ramales.push(id);
  }
  return ramales;
}

function spcoInterpretarRamal(t, ramales = spcoBuscarRamales(t)) {
  if (!ramales.length) return null;
  const id = ramales[0];
  const ramal = SPCO_RAMAL[id];
  return {
    vias: [id],
    xMin: ramal.xMin,
    xMax: ramal.xMax,
    zones: [ramal.zone],
    label: ramal.label,
    total: ramales.length
  };
}

function spcoInterpretarZona(texto) {
  const t = spcoNorm(texto);
  if (!t) return { error: 'Sin tramo' };

  const ramales = spcoBuscarRamales(t);
  const ramal = spcoInterpretarRamal(t, ramales);
  const ramalExplicito =
    /^\s*D\s*[- ]?\s*[12]\b/.test(t) ||
    /\bRAMALES?\s*[-:]?\s*D\s*[- ]?\s*[12]\b/.test(t) ||
    /\b(?:EN|HACIA|ZONA|TRAMO|VIA)\s+D\s*[- ]?\s*[12]\b/.test(t);
  // Un ramal nombrado explícitamente es más preciso que referencias genéricas
  // a estaciones/pozos que puedan aparecer en el resto del comentario.
  if (ramal && ramalExplicito) return ramal;

  const { tramos, desconocidos } = spcoBuscarTramos(t);
  if (!tramos.length) {
    if (ramal) return ramal;
    const estacion = t.match(/^(?:ESTACION\s+)?(E\s*-?\s*\d{2}|EVITAMIENTO|OVALO|COLECTORA|HERMILIO|MERCADO|MSA)(?:\s+(?:V(?:IA)?\s*([12])|AMBAS\s+VIAS))?$/);
    if (estacion) {
      const codigo = SPCO_ALIAS[estacion[1]] || estacion[1].replace(/[\s-]/g, '');
      const zona = ZONAS_VIA.find(z => z.isStation && z.id === `Z-${codigo}`);
      if (!zona) return { error: `Estación desconocida: ${codigo}` };
      return {
        vias: estacion[2] ? ['V' + estacion[2]] : ['V1', 'V2'],
        xMin: zona.xStart,
        xMax: zona.xEnd,
        zones: [zona.id],
        label: zona.name,
        total: 1
      };
    }
    return { error: desconocidos.length
      ? `Punto desconocido: ${desconocidos[0]}`
      : 'Indica una estación, un tramo o un ramal (por ejemplo E20 AMBAS VÍAS, E20-E21 VÍA 2 o D1)' };
  }

  const primero = tramos[0];
  const vias = primero.via ? [primero.via] : ['V1', 'V2'];
  const xMin = Math.min(SPCO_PUNTOS[primero.pa].x, SPCO_PUNTOS[primero.pb].x);
  const xMax = Math.max(SPCO_PUNTOS[primero.pa].x, SPCO_PUNTOS[primero.pb].x);
  const zones = ZONAS_VIA
    .filter(z => !z.isRamal && z.xEnd > xMin && z.xStart < xMax)
    .map(z => z.id);

  return {
    vias,
    xMin,
    xMax,
    zones,
    label: `${SPCO_PUNTOS[primero.pa].label} ➔ ${SPCO_PUNTOS[primero.pb].label}`,
    total: tramos.length
  };
}

function spcoPersonas(textoComentario) {
  const m = String(textoComentario || '').match(/(\d+)\s*PERSONAS?/i);
  return m ? parseInt(m[1], 10) : null;
}

function spcoNombreVehiculo(comentario, uso) {
  const texto = `${spcoNorm(comentario)} ${spcoNorm(uso)}`;
  const nombres = [
    ['Manlift', /\bMAN[\s-]?LIFT?S?\b/],
    ['Tolva', /\bTOLVAS?\b/],
    ['Furgón', /\bFURGON(?:ES)?\b/],
    ['Unidad de rescate', /\b(?:RESCATE|ENCARRILAMIENTO)\b/],
    ['Laboratorio de vía', /\bLABORATORIOS?\b/],
    ['Pickup', /\bPICK[\s-]?UPS?\b/],
    ['Amoladora', /\bAMOLADORAS?\b/],
    ['Plataforma', /\bPLATAFORMAS?\b/],
    ['Cisterna', /\bCISTERNAS?\b/],
    ['Camión grúa', /\bCAMION(?:ES)?\s+GRUAS?\b/],
    ['Camión Bivial', /\bBI[\s-]?VIAL(?:ES)?\b|\bBIVIA\b/],
    ['Lory', /\bLOR{1,2}Y\b/],
    ['Dresina', /\bDRESINAS?\b/],
    ['Unimog', /\bUNIMOG\b/],
    ['Unimon', /\bUNIMON\b/],
    ['Locomotora', /\bLOCOMOTOR(?:A|AS|ES)?\b/],
    ['Camioneta', /\bCAMIONETAS?\b/],
    ['Camión', /\bCAMION(?:ES)?\b/],
    ['Grúa', /\bGRUAS?\b/],
    ['Retroexcavadora', /\bRETROEXCAVADORAS?\b/],
    ['Excavadora', /\bEXCAVADORAS?\b/],
    ['Tractor', /\bTRACTORES?\b/],
    ['Montacargas', /\bMONTACARGAS\b/],
    ['Vagón', /\bVAGONES?\b/],
    ['Volquete', /\bVOLQUETES?\b/],
    ['Tren', /\bTREN(?:ES)?\b/],
    ['VAF', /\bVAF\b/]
  ];
  const encontrado = nombres.find(([, regex]) => regex.test(texto));
  return encontrado ? encontrado[0] : '';
}

function spcoBloqueComentario(comentario) {
  const etiquetas = /(?:^|[\n\r|;])\s*(UBICACI[OÓ]N|N\s*PERSONAS|VAF(?:\s+N[UÚ]MERO)?|OBS)\s*:/gi;
  const coincidencias = [...comentario.matchAll(etiquetas)];
  if (!coincidencias.some(m => spcoNorm(m[1]) === 'UBICACION')) return null;
  const campos = {};
  coincidencias.forEach((m, i) => {
    const inicio = m.index + m[0].length;
    const fin = coincidencias[i + 1]?.index ?? comentario.length;
    campos[spcoNorm(m[1])] = comentario.slice(inicio, fin).trim();
  });
  return campos;
}

function spcoInterpretarDestino(texto) {
  const ubicacion = texto.replace(/^(?:PTSA|PATIO TALLER)\b[ :.-]*/, '');
  const patio = ubicacion.match(/^(TK\s*[1-5]|TEST\s*TRACK|ZONA\s+MANUAL|ZM)(?=$|[ ;|,.])/);
  if (patio) {
    const clave = patio[1].replace(/\s/g, '');
    const zona = clave.startsWith('TK') ? clave : clave === 'TESTTRACK' ? 'TestTrack' : 'manual';
    return { mapa: 'PTSA', vias: [zona], zones: [zona], label: zona === 'manual' ? 'Zona Manual' : zona };
  }
  const tramo = spcoInterpretarZona(ubicacion);
  if (ubicacion !== texto && !tramo.vias?.every(via => via === 'D1' || via === 'D2')) {
    return { error: 'Indica una zona de PTSA (TK1 a TK5, TestTrack, ZM, D1 o D2)' };
  }
  return { ...tramo, mapa: 'VP' };
}

function spcoConstruirFilas(parsed, seleccion = new Map()) {
  const headers = parsed[0];
  const idx = {};
  Object.keys(SPCO_COLUMNAS).forEach(k => { idx[k] = spcoBuscarColumna(headers, SPCO_COLUMNAS[k]); });

  const faltantes = ['comentario', 'ot', 'responsable', 'empresa'].filter(k => idx[k] === -1);
  if (faltantes.length) {
    return { error: 'Faltan columnas en los datos copiados: ' + faltantes.map(k => SPCO_COLUMNAS[k]).join(', ') + '. Copia también los encabezados.' };
  }

  const vp = SPCO_DESDE_PTSA ? BranchWork.readMap('VP') : appState;
  const patio = SPCO_DESDE_PTSA ? ptsaState : BranchWork.readMap('PTSA');
  const existentes = [...(vp.crews || []), ...(vp.vehicles || [])];
  const existentesPatio = [...(patio.crews || []), ...(patio.vehicles || [])];
  const otsVistas = new Set();
  const filas = [];
  const celda = (row, k) => (idx[k] === -1 || idx[k] >= row.length ? '' : row[idx[k]].trim());

  for (let i = 1; i < parsed.length; i++) {
    const row = parsed[i];
    const comentario = celda(row, 'comentario');
    const bloque = spcoBloqueComentario(comentario);
    const campoVafLibre = bloque ? null : comentario.match(/(?:^|[\n\r|;])\s*VAF(?:\s+N[UÚ]MERO)?\s*:[ \t]*([^\r\n|;]*)/i);
    const vaf = bloque ? (bloque['VAF NUMERO'] ?? bloque.VAF ?? '') : campoVafLibre?.[1];
    const sinVehiculo = vaf !== undefined && /^(?:NO|NINGUNA)?[.]*$/.test(spcoNorm(vaf));
    const valorVaf = (vaf || '').trim();
    const vafNumerica = /^(?:VAF\s*)?\d+$/i.test(valorVaf)
      ? identificarVaf('VAF ' + valorVaf.replace(/^VAF\s*/i, '')) : '';
    const auxiliar = bloque && !sinVehiculo && !/^VAF$/i.test(valorVaf)
      ? spcoNombreVehiculo(valorVaf, '') : '';
    const observacion = bloque ? (bloque.OBS || '').trim() : '';
    const f = {
      n: filas.length + 1,
      indice: i,
      raw: row,
      empresa: celda(row, 'empresa'),
      ot: celda(row, 'ot'),
      responsable: celda(row, 'responsable'),
      cuadrilla: celda(row, 'cuadrilla'),
      unidadVaf: sinVehiculo ? '' : bloque ? (vafNumerica || identificarVaf(valorVaf)) : identificarVaf(comentario),
      zonaTexto: comentario,
      personas: bloque ? (/^\d+$/.test(bloque['N PERSONAS'] || '') ? Number(bloque['N PERSONAS']) : null) : spcoPersonas(comentario),
      observacion: bloque ? (/^NO$/i.test(observacion) ? '' : observacion) : null,
      usoRaw: celda(row, 'uso'),
      radio: celda(row, 'radio'),
      estado: 'ok',
      mensaje: '',
      incluir: seleccion.get(JSON.stringify(row)) !== false
    };
    if (!f.empresa && !f.ot && !comentario) continue;

    // Vehículo: revisar el comentario completo y la columna de uso indicada por SPCO.
    const textoUso = spcoNorm(celda(row, 'uso'));
    f.vehiculoLabel = sinVehiculo ? '' : bloque ? (auxiliar && auxiliar !== 'VAF' ? valorVaf : f.unidadVaf) : spcoNombreVehiculo(comentario, textoUso);
    f.tipo = sinVehiculo ? 'pie' : bloque ? (f.vehiculoLabel ? 'vehiculo' : 'pie')
      : (SPCO_REGEX_VEHICULO.test(spcoNorm(comentario)) || SPCO_REGEX_VEHICULO_USO.test(textoUso) ? 'vehiculo' : 'pie');

    // Permiso de trabajo: código SPV-... (de la columna ORDEN DE TRABAJO o de cualquier celda)
    const buscaPermiso = s => (String(s || '').toUpperCase().match(/SPV[-A-Z0-9]+/) || [])[0] || '';
    f.permiso = buscaPermiso(f.ot) || buscaPermiso(row.join(' '));

    const tCom = spcoNorm(bloque ? bloque.UBICACION : campoVafLibre ? comentario.replace(campoVafLibre[0], '') : comentario);
    const tZona = spcoNorm(celda(row, 'zona'));
    let interp = spcoInterpretarDestino(tCom);
    if (interp.error && !bloque && tZona) {
      const alterna = spcoInterpretarDestino(tZona);
      if (!alterna.error) interp = alterna;
    }
    const notaEstado = bloque ? f.observacion : comentario.match(/\bOBS\s*:\s*([\s\S]*)/i)?.[1];
    f.inSafeZone = f.tipo === 'pie' &&
      /(?:^|[.,;|]\s*)(?:SIN INGRESO A (?:LA )?VIA|ZONA SEGURA|ANDEN SEGURO)\b/.test(spcoNorm(notaEstado));

    const avisos = [];

    if (bloque && !sinVehiculo && !f.vehiculoLabel) {
      f.estado = 'error';
      f.mensaje = 'Indica el número de VAF, el nombre del vehículo auxiliar, NO o NINGUNA';
    } else if (bloque && f.personas === null) {
      f.estado = 'error';
      f.mensaje = 'Indica la cantidad en N PERSONAS';
    } else if (interp.error) {
      f.estado = 'error';
      f.mensaje = interp.error;
    } else {
      Object.assign(f, interp);
      if (interp.total > 1) {
        avisos.push(`Comentario con ${interp.total} tramos; se usa el primero`);
      }
      const trabajos = f.mapa === 'PTSA' ? existentesPatio : existentes;
      if (f.permiso && (otsVistas.has(f.permiso) || trabajos.some(e => e.ot === f.permiso))) {
        avisos.push('Permiso compartido con otro registro');
      }
      if (f.permiso) otsVistas.add(f.permiso);
      const traslapes = trabajos.filter(e => f.vias.includes(e.via) &&
        (f.mapa === 'PTSA' || (e.xMax > f.xMin && e.xMin < f.xMax)));
      if (traslapes.length) {
        avisos.push('Se traslapa con ' + (traslapes[0].responsible || traslapes[0].vehicleType));
      }
      if (avisos.length) {
        f.estado = 'warn';
        f.mensaje = avisos.join('. ');
      } else {
        f.mensaje = f.vias.length > 1 ? 'Ambas vías (2 fichas)' : 'Vía única';
      }
    }
    filas.push(f);
  }

  if (!filas.length) return { error: 'No se encontraron trabajos. Revisa que los datos tengan encabezados y filas.' };
  spcoDetectarDuplicados(filas, [vp, patio, BranchWork.readMap('VP'), BranchWork.readMap('PTSA')]);
  spcoMarcarConflictos(filas, vp, patio);
  return { filas };
}

function spcoClaveFicha({ ot, responsable, tipo, via, zones, equipo, raw }) {
  const permiso = spcoNorm(ot);
  if (!permiso && !raw) return '';
  const tramo = via === 'D1' || via === 'D2' ? [via] : [...new Set(zones || [via])].sort();
  return JSON.stringify([
    permiso, BranchWork.responsibleKey(responsable), tipo, via, tramo, spcoNorm(equipo),
    permiso ? null : raw.map(spcoNorm)
  ]);
}

function spcoEquipoFicha(tipo, etiqueta, unidad) {
  if (tipo === 'crew') return etiqueta;
  const texto = spcoNorm(etiqueta).replace(/\s+SPV[-A-Z0-9]+$/, '');
  return unidad || identificarVaf(texto) || (/\d/.test(texto) ? texto : spcoNombreVehiculo(texto, '') || texto);
}

function spcoDetectarDuplicados(filas, mapas) {
  const registradas = new Set();
  for (const state of mapas) {
    const trabajos = [...(state.crews || []), ...(state.vehicles || []), ...(state.completedJobs || [])];
    for (const item of trabajos) {
      if (item.spcoImportKey) registradas.add(item.spcoImportKey);
      if (!item.ot || !item.via) continue;
      const vehiculo = item.type === 'vehicle';
      const tipo = vehiculo ? 'vehicle' : 'crew';
      registradas.add(spcoClaveFicha({
        ot: item.ot, responsable: vehiculo ? item.driver || item.responsible : item.responsible,
        tipo, via: item.via, zones: item.zones,
        equipo: spcoEquipoFicha(tipo, vehiculo ? item.vehicleType : item.crewName, item.unitCode)
      }));
    }
  }
  for (const fila of filas) {
    if (fila.estado === 'error') continue;
    const tipo = fila.tipo === 'vehiculo' ? 'vehicle' : 'crew';
    const equipo = spcoEquipoFicha(tipo, tipo === 'vehicle' ? fila.vehiculoLabel : fila.cuadrilla, fila.unidadVaf);
    const detectadas = [];
    fila.claves = new Map();
    for (const via of fila.vias) {
      const clave = spcoClaveFicha({
        ot: fila.permiso || fila.ot, responsable: fila.responsable, tipo, via, zones: fila.zones, equipo, raw: fila.raw
      });
      if (registradas.has(clave)) detectadas.push(via);
      else {
        registradas.add(clave);
        fila.claves.set(via, clave);
      }
    }
    if (!detectadas.length) continue;
    fila.vias = [...fila.claves.keys()];
    const omitidas = detectadas.join(' y ');
    fila.estado = fila.vias.length ? 'warn' : 'duplicado';
    fila.mensaje = fila.vias.length ? `Ya registrado en ${omitidas}. Se omite esa ubicación.` : `Ya registrado en ${omitidas}.`;
  }
}

function spcoEsTrabajoCoordinado(responsable, tipo, item, otroTipo) {
  if (!responsable || tipo === otroTipo) return false;
  const nombre = item.fila?.responsable ?? (otroTipo === 'vehicle' ? item.driver || item.responsible : item.responsible);
  return BranchWork.responsibleKey(nombre) === responsable;
}

function spcoMarcarConflictos(filas, vp, patio) {
  const candidatas = filas.filter(spcoLista);
  const proyecciones = candidatas.flatMap(f => f.vias.map(via => ({
    fila: f, via, zones: f.zones, inSafeZone: f.inSafeZone,
    responsible: f.responsable || f.permiso,
    vehicleType: (f.observacion !== null && f.vehiculoLabel) || f.unidadVaf || f.permiso || f.responsable
  })));

  for (const fila of candidatas) {
    if (fila.inSafeZone) continue;
    const otras = proyecciones.filter(item => item.fila !== fila && item.fila.mapa === fila.mapa);
    const activos = fila.mapa === 'VP' ? vp : patio;
    const tipo = fila.tipo === 'pie' ? 'crew' : 'vehicle';
    const responsable = BranchWork.responsibleKey(fila.responsable);

    // La excepción se aplica al registro en espera. Iniciar actividad valida la ocupación real.
    const esCoordinado = (item, otroTipo) => spcoEsTrabajoCoordinado(responsable, tipo, item, otroTipo);
    const ocupacion = {
      crews: [...(activos.crews || []), ...otras.filter(item => item.fila.tipo === 'pie')]
        .filter(item => !esCoordinado(item, 'crew')),
      vehicles: [...(activos.vehicles || []), ...otras.filter(item => item.fila.tipo === 'vehiculo')]
        .filter(item => !esCoordinado(item, 'vehicle'))
    };
    const motivos = [];
    for (const via of fila.vias) {
      if (fila.mapa === 'VP') {
        const resultado = conflictoEnViaPrincipal(
          fila.zones, via, tipo, null, ocupacion, undefined, item => esCoordinado(item, item.type));
        if (resultado.conflict) motivos.push(resultado.reason);
      } else {
        const resultado = BranchWork.yardConflict(via, tipo, ocupacion);
        if (resultado.conflict) motivos.push(resultado.reason);
      }
    }
    if (motivos.length) {
      fila.estado = 'conflicto';
      fila.mensaje = motivos.join(' ');
    }
  }
}

function spcoLista(fila) {
  return fila.estado === 'ok' || fila.estado === 'warn';
}

function spcoPendiente(fila) {
  return fila.estado === 'error' || fila.estado === 'conflicto';
}

function spcoGuardarBorrador() {
  try {
    localStorage.setItem(SPCO_BORRADOR_KEY, JSON.stringify(spcoBorrador));
    return true;
  } catch {
    spcoAlert('error', 'El navegador no pudo guardar los pendientes para la próxima sesión.');
    return false;
  }
}

function spcoValidarBorrador() {
  const seleccion = new Map(spcoFilas.map(f => [JSON.stringify(f.raw), f.incluir]));
  spcoFilas = spcoBorrador.length > 1
    ? spcoConstruirFilas(spcoBorrador, seleccion).filas || []
    : [];
  spcoRender();
}

function spcoAlert(tipo, msg) {
  const el = document.getElementById('spco-alert');
  el.textContent = msg;
  el.className = 'spco-alert spco-alert-' + tipo;
  el.hidden = false;
}

function spcoProcesar() {
  const input = document.getElementById('spco-input').value.trim();
  if (!input) {
    spcoValidarBorrador();
    if (!spcoFilas.length) spcoAlert('error', 'Pega los datos copiados desde Excel antes de procesar.');
    return;
  }
  const parsed = spcoParseTSV(input);
  if (parsed.length < 2) {
    spcoAlert('error', 'No se encontraron datos. Copia los encabezados junto con las filas.');
    return;
  }
  const headers = Object.values(SPCO_COLUMNAS);
  const indices = headers.map(nombre => spcoBuscarColumna(parsed[0], nombre));
  const faltantes = ['empresa', 'ot', 'responsable', 'comentario']
    .map(k => SPCO_COLUMNAS[k]).filter(nombre => indices[headers.indexOf(nombre)] === -1);
  if (faltantes.length) {
    spcoAlert('error', 'Faltan columnas en los datos copiados: ' + faltantes.join(', '));
    return;
  }
  const borrador = spcoBorrador.length ? spcoBorrador : [headers];
  const vistas = new Set(borrador.slice(1).map(fila => JSON.stringify(fila)));
  for (const fila of parsed.slice(1)) {
    const normalizada = indices.map(indice => fila[indice]?.trim() || '');
    const clave = JSON.stringify(normalizada);
    if (vistas.has(clave)) continue;
    vistas.add(clave);
    borrador.push(normalizada);
  }
  spcoBorrador = borrador;
  document.getElementById('spco-input').value = '';
  spcoValidarBorrador();
  if (spcoGuardarBorrador()) {
    spcoAlert('success', 'Marca los trabajos listos. Puedes editar el comentario PCO de las filas pendientes y volver a validar.');
  }
}

function spcoEstadoBadge(f) {
  const etiquetas = { ok: 'OK', warn: 'AVISO', error: 'ERROR', conflicto: 'CONFLICTO' };
  return `<span class="spco-badge spco-badge-${f.estado}">${etiquetas[f.estado]}</span>`;
}

function spcoRender() {
  const wrap = document.getElementById('spco-table-wrap');
  const resumen = document.getElementById('spco-summary');
  const btnImport = document.getElementById('spco-import');

  if (!spcoFilas.length) {
    wrap.innerHTML = '';
    resumen.innerHTML = '';
    btnImport.disabled = true;
    return;
  }

  const cuenta = k => spcoFilas.filter(f => f.estado === k).length;
  const repetidas = cuenta('duplicado');
  resumen.innerHTML =
    `<span class="spco-chip spco-chip-ok">${cuenta('ok')} OK</span>` +
    `<span class="spco-chip spco-chip-warn">${cuenta('warn')} con aviso</span>` +
    `<span class="spco-chip spco-chip-error">${cuenta('error') + cuenta('conflicto')} pendientes</span>` +
    (repetidas ? `<span class="spco-chip">${repetidas} ya registradas u omitidas por repetición</span>` : '') +
    '<span class="spco-chip" id="spco-selected-count"></span>';

  const encabezado = '<div class="spco-table-scroll"><table class="spco-table"><thead><tr>' +
    '<th><label><input type="checkbox" id="spco-select-all" aria-label="Seleccionar todos los trabajos listos"> Todos</label></th><th>N°</th><th>Estado</th><th>Empresa</th><th>Permiso</th><th>Responsable</th>' +
    '<th>Comentario PCO</th><th>Tramo</th><th>Tipo</th><th>Personas</th><th>Radio</th><th>Detalle</th>' +
    '</tr></thead><tbody>';

  let html = '<h4>Trabajos listos</h4>' + encabezado;
  spcoFilas.forEach((f, i) => {
    if (!spcoLista(f)) return;
    const tramo = `${f.vias.some(v => v === 'D1' || v === 'D2') ? 'VP + PTSA' : f.mapa} · ${f.label}${f.mapa === 'VP' ? ' · ' + f.vias.join(' + ') : ''}`;
    const tipo = f.tipo === 'vehiculo' ? '🚜 ' + spcoEsc(f.vehiculoLabel || 'Vehículo') : f.inSafeZone ? '🛡️ Andén Seguro' : '👷 A pie';
    html += `<tr class="spco-row-${f.estado}">` +
      `<td><input type="checkbox" data-spco-idx="${i}" aria-label="Importar fila ${f.n}" ${f.incluir ? 'checked' : ''}></td>` +
      `<td>${f.n}</td>` +
      `<td>${spcoEstadoBadge(f)}</td>` +
      `<td>${spcoEsc(f.empresa)}</td>` +
      `<td>${spcoEsc(f.permiso)}</td>` +
      `<td>${spcoEsc(f.responsable)}</td>` +
      `<td class="spco-celda-larga" title="${spcoEsc(f.zonaTexto)}">${spcoEsc(f.zonaTexto)}</td>` +
      `<td>${spcoEsc(tramo)}</td>` +
      `<td>${tipo}</td>` +
      `<td>${f.personas === null ? '—' : f.personas}</td>` +
      `<td>${spcoEsc(f.radio)}</td>` +
      `<td>${spcoEsc(f.mensaje)}</td>` +
      '</tr>';
  });

  html += '</tbody></table></div>';
  const pendientes = spcoFilas.filter(spcoPendiente);
  if (pendientes.length) {
    html += '<div class="spco-pendientes-heading"><h4>Pendientes de revisión</h4>' +
      '<button type="button" class="btn-table-action danger" data-spco-descartar-todas>Limpiar pendientes</button></div><div class="spco-table-scroll"><table class="spco-table spco-pendientes">' +
      '<thead><tr><th>N°</th><th>Permiso</th><th>Responsable</th><th>Motivo</th><th>Comentario PCO</th><th>Acción</th></tr></thead><tbody>';
    for (const f of pendientes) {
      html += `<tr class="spco-row-${f.estado === 'conflicto' ? 'warn' : 'error'}">
        <td>${f.n}</td><td>${spcoEsc(f.permiso || f.ot)}</td><td>${spcoEsc(f.responsable)}</td>
        <td>${spcoEstadoBadge(f)} <p>${spcoEsc(f.mensaje)}</p></td>
        <td><details><summary>Editar comentario</summary>
          <form data-spco-editar="${f.indice}">
            <textarea class="spco-input" name="comentario" aria-label="Comentario PCO de la fila ${f.n}" rows="4">${spcoEsc(f.zonaTexto)}</textarea>
            <button class="action-btn" type="submit">Guardar y validar</button>
          </form>
        </details></td>
        <td><button type="button" class="btn-table-action danger" data-spco-descartar="${f.indice}" aria-label="Descartar fila ${f.n}">Descartar</button></td></tr>`;
    }
    html += '</tbody></table></div>';
  }
  wrap.innerHTML = html;
  spcoActualizarSeleccion();
}

function spcoActualizarSeleccion() {
  const casillas = [...document.querySelectorAll('[data-spco-idx]')];
  const seleccionadas = casillas.filter(casilla => casilla.checked).length;
  const todas = document.getElementById('spco-select-all');
  todas.checked = casillas.length > 0 && seleccionadas === casillas.length;
  todas.indeterminate = seleccionadas > 0 && seleccionadas < casillas.length;
  todas.disabled = !casillas.length;
  document.getElementById('spco-selected-count').textContent = `${seleccionadas} para importar`;
  document.getElementById('spco-import').disabled = seleccionadas === 0;
}

function spcoQuitarFilas(filas) {
  const indices = new Set(filas.map(f => f.indice));
  spcoBorrador = spcoBorrador.filter((_, indice) => !indices.has(indice));
  spcoFilas = spcoFilas.filter(f => !indices.has(f.indice));
  spcoValidarBorrador();
}

function spcoImportar() {
  spcoValidarBorrador();
  const seleccionadas = spcoFilas.filter(f => f.incluir && spcoLista(f));
  if (!seleccionadas.length) {
    spcoAlert('error', 'Marca los trabajos listos que quieres importar.');
    return;
  }

  const sello = Date.now().toString().slice(-6);
  let seq = 0;
  let creadas = 0;
  const patio = { crews: [], vehicles: [] };
  const viaPrincipal = { crews: [], vehicles: [], historyLog: [] };

  seleccionadas.forEach(f => {
    const destino = f.mapa === 'PTSA' ? patio : viaPrincipal;
    f.vias.forEach(via => {
      seq++;
      const base = {
        via,
        zones: f.zones,
        zoneLabel: f.label,
        ...(f.mapa === 'VP' ? { xMin: f.xMin, xMax: f.xMax, x: (f.xMin + f.xMax) / 2 } : {}),
        dir: 1,
        pendingStart: true,
        timeIn: '',
        timeOut: '',
        ot: f.permiso || f.ot,
        spcoImportKey: f.claves.get(via),
        notes: f.observacion === null ? `Permiso ${f.permiso || f.ot || 's/n'} · ${f.zonaTexto.slice(0, 120)}` : f.observacion
      };

      if (f.tipo === 'vehiculo') {
        destino.vehicles.push({
          ...base,
          id: `VEH-SP${sello}${seq}`,
          type: 'vehicle',
          unitCode: f.unidadVaf,
          shortLabel: f.unidadVaf,
          vehicleType: (f.observacion !== null && f.vehiculoLabel) || f.unidadVaf || `${f.vehiculoLabel || 'VAF'} ${f.permiso || f.ot || seq}`,
          driver: f.responsable || 'Operador SPCO',
          leader: null,
          company: f.empresa || 'Sin empresa',
          radio: f.radio || 'Ch-01 / Tráfico',
          speed: f.mapa === 'PTSA' ? 18 : 28
        });
        viaPrincipal.historyLog.push({
          timestamp: new Date().toISOString(),
          action: 'IMPORTACION_SPCO',
          detail: `VAF ${f.permiso || f.ot} (${f.empresa}) importado en ${f.label} (${via}).`
        });
      } else {
        destino.crews.push({
          ...base,
          id: `CRW-SP${sello}${seq}`,
          type: 'crew',
          responsible: f.responsable || 'Cuadrilla SPCO',
          crewName: f.cuadrilla,
          company: f.empresa || 'Sin empresa',
          count: f.personas,
          radio: f.radio || 'Ch-02',
          speed: f.mapa === 'PTSA' ? 12 : 16,
          isWorking: false,
          inSafeZone: f.inSafeZone,
          workTimer: 0,
          workCountdown: 6 + Math.random() * 4
        });
        viaPrincipal.historyLog.push({
          timestamp: new Date().toISOString(),
          action: 'IMPORTACION_SPCO',
          detail: `Cuadrilla ${f.responsable} (Permiso ${f.permiso || f.ot}) importada en ${f.label} (${via}).`
        });
      }
      creadas++;
    });
  });

  try {
    BranchWork.saveImports({ VP: viaPrincipal, PTSA: patio });
  } catch (error) {
    spcoAlert('error', 'No se pudo guardar la importación. ' + error.message);
    return;
  }
  if (SPCO_DESDE_PTSA) {
    loadPersistedStatePTSA();
    BranchWork.refresh();
    renderAllPTSA();
  } else if (viaPrincipal.crews.length || viaPrincipal.vehicles.length) {
    loadPersistedState();
    persistState();
    renderAll();
  } else {
    appState.historyLog.push(...viaPrincipal.historyLog);
    persistState();
    renderAll();
  }
  playSound('coin');
  showToast(`${creadas} ficha(s) importadas desde el SPCO.`, 'success');
  spcoQuitarFilas([...seleccionadas, ...spcoFilas.filter(f => f.estado === 'duplicado')]);
  if (spcoGuardarBorrador()) spcoAlert('success', `${creadas} ficha(s) importadas. Los trabajos restantes quedan en revisión.`);
}

document.body.insertAdjacentHTML('beforeend', `
  <div class="modal-overlay" id="modal-import-spco">
    <div class="modal-window spco-modal-window">
      <div class="modal-header">
        <h3><span>📥</span> Importar trabajos del SPCO</h3>
        <button class="modal-close-btn" data-close="modal-import-spco">✕</button>
      </div>

      <div class="modal-body">
        <p class="spco-help">
          Copia desde Excel las columnas con encabezados (EMPRESA CONTRATISTA, ORDEN DE TRABAJO, RESPONSABLE DEL TRABAJO,
          COMENTARIOS DEL PCO, RADIO TETRA y, si existe, USO DE VAF / TREN) y pégalas aquí.
          <br>Bloque SPCO: <code>UBICACIÓN: D2 | N PERSONAS: 5 | VAF NÚMERO: NO | OBS: retiro de pértiga</code>
          <br>En VAF NÚMERO escribe la unidad o el tipo de vehículo (por ejemplo 112, Bivial o Manlift). Usa NO, NINGUNA o deja el campo vacío para trabajos a pie. En OBS puedes indicar ZONA SEGURA o SIN INGRESO A VÍA. Para Patio Taller usa TK1 a TK5, TestTrack o ZM.
          <br>También se aceptan comentarios anteriores como <code>E20-E21 via 2</code> o <code>PV20 - E24</code>.
          <br>Sin vía = ambas vías. Con "via 1" o "via 2" = solo esa vía.
          <br>Vehículo si aparece VAF, DRESINA, UNIMON, BIVIAL, LOCOMOTORA, etc. Si no aparece ninguna, es a pie.
        </p>
        <textarea id="spco-input" class="spco-input" aria-label="Datos de Excel con encabezados" placeholder="Pega aquí los datos copiados desde Excel (con encabezados)"></textarea>

        <div class="spco-actions">
          <button type="button" class="action-btn btn-primary" id="spco-process">Procesar y verificar</button>
          <button type="button" class="action-btn" id="spco-clear">Limpiar texto</button>
        </div>

        <div id="spco-alert" class="spco-alert" hidden></div>
        <div id="spco-summary" class="spco-summary"></div>
        <div id="spco-table-wrap"></div>
      </div>

      <div class="modal-footer">
        <button type="button" class="action-btn btn-primary" id="spco-import" disabled>Importar seleccionados</button>
        <button type="button" class="action-btn" data-close="modal-import-spco">Cerrar</button>
      </div>
    </div>
  </div>
`);

document.addEventListener('DOMContentLoaded', () => {
  try {
    const guardado = JSON.parse(localStorage.getItem(SPCO_BORRADOR_KEY) || '[]');
    if (Array.isArray(guardado)) spcoBorrador = guardado;
  } catch { /* El importador puede iniciar con un borrador vacío. */ }

  window.addEventListener('storage', event => {
    if (event.key === SPCO_BORRADOR_KEY) {
      try {
        spcoBorrador = JSON.parse(event.newValue || '[]') || [];
      } catch {
        spcoBorrador = [];
      }
    }
    if ([SPCO_BORRADOR_KEY, BranchWork.vpStorageKey, BranchWork.yardStorageKey].includes(event.key)) {
      if (document.getElementById('modal-import-spco').classList.contains('active')) spcoValidarBorrador();
    }
  });

  const btnOpen = document.getElementById('btn-open-spco-import');
  if (btnOpen) {
    btnOpen.addEventListener('click', () => {
      playSound('click');
      spcoValidarBorrador();
      (SPCO_DESDE_PTSA ? openModalPTSA : openModal)('modal-import-spco');
    });
  }

  const btnProcesar = document.getElementById('spco-process');
  if (btnProcesar) btnProcesar.addEventListener('click', spcoProcesar);

  const btnLimpiar = document.getElementById('spco-clear');
  if (btnLimpiar) {
    btnLimpiar.addEventListener('click', () => {
      document.getElementById('spco-input').value = '';
      document.getElementById('spco-alert').hidden = true;
    });
  }

  const btnImportar = document.getElementById('spco-import');
  if (btnImportar) btnImportar.addEventListener('click', () => {
    if (!navigator.locks) {
      spcoImportar();
      return;
    }
    navigator.locks.request('ats-spco-import', spcoImportar).catch(() => {
      spcoAlert('error', 'No se pudo completar la importación. Vuelve a verificar los trabajos.');
    });
  });

  const wrap = document.getElementById('spco-table-wrap');
  if (wrap) {
    wrap.addEventListener('click', event => {
      const boton = event.target.closest('[data-spco-descartar], [data-spco-descartar-todas]');
      if (!boton) return;
      const pendientes = spcoFilas.filter(spcoPendiente);
      const todas = boton.hasAttribute('data-spco-descartar-todas');
      const filas = todas ? pendientes : pendientes.filter(f => f.indice === Number(boton.dataset.spcoDescartar));
      if (!filas.length) return;
      if (todas && !window.confirm(`¿Descartar las filas pendientes (${filas.length}) del borrador SPCO?`)) return;
      spcoQuitarFilas(filas);
      if (spcoGuardarBorrador()) spcoAlert('success', filas.length === 1 ? 'Se descartó una fila del borrador.' : `Se descartaron ${filas.length} filas del borrador.`);
    });
    wrap.addEventListener('submit', event => {
      const form = event.target.closest('[data-spco-editar]');
      if (!form) return;
      event.preventDefault();
      const indice = Number(form.dataset.spcoEditar);
      const columna = spcoBorrador[0].indexOf(SPCO_COLUMNAS.comentario);
      spcoBorrador[indice][columna] = form.elements.comentario.value.trim();
      spcoValidarBorrador();
      if (spcoGuardarBorrador()) spcoAlert('success', 'Comentario actualizado. Revisa el resultado de la validación.');
    });
    wrap.addEventListener('change', (e) => {
      const control = e.target;
      if (control.id === 'spco-select-all') {
        for (const casilla of wrap.querySelectorAll('[data-spco-idx]')) {
          casilla.checked = control.checked;
          spcoFilas[Number(casilla.dataset.spcoIdx)].incluir = control.checked;
        }
      } else if (control.hasAttribute('data-spco-idx')) {
        spcoFilas[Number(control.dataset.spcoIdx)].incluir = control.checked;
      } else {
        return;
      }
      spcoActualizarSeleccion();
    });
  }
});
