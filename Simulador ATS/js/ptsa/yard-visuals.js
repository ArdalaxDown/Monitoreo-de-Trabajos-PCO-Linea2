// Recorrido decorativo dentro de la única zona de trabajo manual.
// Los puntos se obtienen de las mismas vías que se pintan en el plano.
let manualPatrolPointsPTSA;
const manualPatrolCursorsPTSA = new WeakMap();
const yardSpriteNodesPTSA = new WeakMap();
const yardMotionPreferencePTSA = window.matchMedia('(prefers-reduced-motion: reduce)');

function buildManualPatrolPTSA() {
  const branches = [];
  for (const path of document.querySelectorAll('#yard-manual path')) {
    const length = path.getTotalLength();
    const divisions = Math.ceil(length / 2);
    const samples = Array.from({ length: divisions + 1 }, (_, i) => ({
      point: path.getPointAtLength(i * length / divisions),
      branches: []
    }));
    if (branches.length) {
      // El primer punto del desvío está sobre una de las vías anteriores.
      let nearest;
      let best = Infinity;
      for (const branch of branches) {
        for (const sample of branch) {
          const distance = (samples[0].point.x - sample.point.x) ** 2 +
            (samples[0].point.y - sample.point.y) ** 2;
          if (distance < best) {
            best = distance;
            nearest = sample;
          }
        }
      }
      nearest.branches.push(samples);
    }
    branches.push(samples);
  }
  const tour = [];
  function visit(branch) {
    for (const sample of branch) {
      tour.push(sample.point);
      for (const siding of sample.branches) {
        visit(siding);
        tour.push(sample.point);
      }
    }
    for (let i = branch.length - 2; i >= 0; i--) tour.push(branch[i].point);
  }
  visit(branches[0]);
  return tour;
}

function elegirPosicionManualPTSA(zone, ocupadas) {
  if (!ocupadas.length) return undefined;
  const tour = manualPatrolPointsPTSA ||= buildManualPatrolPTSA();
  let resultado;
  let mejor = -1;
  for (const punto of tour) {
    if (!zone.path.isPointInFill(punto)) continue;
    const x = punto.x * PTSA_DRAW_SCALE;
    const y = punto.y * PTSA_DRAW_SCALE;
    const distancia = Math.min(...ocupadas.map(item => (item.x - x) ** 2 + (item.y - y) ** 2));
    if (distancia > mejor) {
      mejor = distancia;
      resultado = { x, y };
    }
  }
  return resultado;
}

function advanceManualPatrolPTSA(item, distance) {
  const tour = manualPatrolPointsPTSA ||= buildManualPatrolPTSA();
  let cursor = manualPatrolCursorsPTSA.get(item);
  if (!cursor || item.x !== cursor.x || item.y !== cursor.y) {
    let index = 0;
    let best = Infinity;
    const x = item.x / PTSA_DRAW_SCALE;
    const y = item.y / PTSA_DRAW_SCALE;
    tour.forEach((point, i) => {
      const offset = (point.x - x) ** 2 + (point.y - y) ** 2;
      if (offset < best) { best = offset; index = i; }
    });
    cursor = { index, x: item.x, y: item.y };
    manualPatrolCursorsPTSA.set(item, cursor);
  }
  while (distance > 0) {
    const target = tour[cursor.index];
    const dx = target.x * PTSA_DRAW_SCALE - cursor.x;
    const dy = target.y * PTSA_DRAW_SCALE - cursor.y;
    const gap = Math.hypot(dx, dy);
    if (distance < gap) {
      cursor.x += dx * distance / gap;
      cursor.y += dy * distance / gap;
      break;
    }
    cursor.x = target.x * PTSA_DRAW_SCALE;
    cursor.y = target.y * PTSA_DRAW_SCALE;
    cursor.index = (cursor.index + 1) % tour.length;
    distance -= gap;
  }
  item.x = cursor.x;
  item.y = cursor.y;
}

const PTSA_CREW_DRAW_SIZE = 2.60;
const PTSA_VAF_DRAW_SIZE = 2.08;

function createYardTokenPTSA(item, zone) {
  const ns = 'http://www.w3.org/2000/svg';
  const crew = item.type === 'crew';
  const index = (crew ? getCrewModel(item) : getVehicleModel(item)).index;
  const atlasKey = crew ? crewSpriteAtlasKey(item) : vehicleSpriteAtlasKey(item);
  const svg = atlasKey
    ? (crew ? renderCrewSpritePilot(item) : renderVehicleSpritePilot(item))
    : (crew ? renderCrewVisualModel(item, index) : renderVehicleVisualModel(item, index));
  const accessory = !atlasKey ? '' : crew
    ? renderCrewRoleAccessory(item, index)
    : renderVehicleRoleAccessory(item, index);
  const g = document.createElementNS(ns, 'g');
  g.id = 'token-' + item.id;
  g.dataset.workId = item.id;
  g.setAttribute('class', crew ? 'crew-token' : 'vehicle-token');
  if (item.pendingStart) g.classList.add('pending-activity');
  if (item.vehicleStopped) g.classList.add('yard-token-stopped');
  if (item.inSafeZone) g.classList.add('yard-token-safe');
  g.setAttribute('transform', `translate(${item.x} ${item.y + (item.inSafeZone ? 24 : 0)})`);
  const size = crew ? PTSA_CREW_DRAW_SIZE : PTSA_VAF_DRAW_SIZE;
  const labelY = crew ? -83 : -88;
  const lighting = crew
    ? `<ellipse class="yard-contact" cy="15" rx="13" ry="3.2"/>
       <g class="yard-actor-light crew-flashlight-beam"><polygon points="4,-10 35,-18 35,-2" fill="url(#crew-beam-grad)"/></g>`
    : `<ellipse class="yard-contact" cy="15" rx="37" ry="4"/>
       <polygon class="yard-actor-light headlight-beam" points="38,-1 93,-13 93,10" fill="url(#headlight-beam-east)" opacity=".72"/>`;
  g.innerHTML = `
    <g transform="scale(${size}) translate(0 -15)">
      <g class="yard-sprite-facing">
        ${lighting}
        <g class="${crew ? 'crew' : 'veh'}-visual ${atlasKey ? 'sprite-pilot-active' : ''}">
          ${svg}${accessory}
        </g>
      </g>
    </g>
    <rect class="yard-token-label" style="stroke:${colorContornoTrabajo(item, crew ? '#f59e0b' : '#38bdf8')}" x="-99" y="${labelY - 16}" width="198" height="22" rx="5"/>
    <text class="crew-status-label yard-token-name" x="0" y="${labelY}" text-anchor="middle"></text>
    <rect x="${crew ? -42 : -91}" y="${labelY + 5}" width="${crew ? 84 : 182}" height="${-labelY + 5}" fill="transparent"/>
  `;
  const name = (crew ? item.responsible : item.vehicleType) || (crew ? 'Cuadrilla' : 'Dresina');
  g.querySelector(':scope > text').textContent = `${name.length > 17 ? name.slice(0, 16) + '…' : name} · ${zone.label}${item.pendingStart ? ' [En espera]' : item.inSafeZone ? ' [Zona segura]' : item.vehicleStopped ? ' [Detenida]' : ''}`;
  const title = document.createElementNS(ns, 'title');
  title.textContent = `${name} · ${zone.label}${item.pendingStart ? ' [En espera]' : item.inSafeZone ? ' [Zona segura]' : item.vehicleStopped ? ' [Detenida]' : ''}`;
  g.prepend(title);
  g.addEventListener('click', event => {
    event.stopPropagation();
    playSound('coin');
    openQuickEditPTSA(item, event.clientX, event.clientY);
  });
  yardSpriteNodesPTSA.set(item, {
    token: g,
    facing: g.querySelector('.yard-sprite-facing'),
    body: g.querySelector(crew ? '.crew-visual' : '.veh-visual'),
    atlasKey,
    lastFrame: null,
    direction: 1,
    zone
  });
  return g;
}

window.addEventListener('ats-sprites-ready', () => {
  if (typeof renderEntitiesDOMPTSA === 'function') renderEntitiesDOMPTSA();
});
