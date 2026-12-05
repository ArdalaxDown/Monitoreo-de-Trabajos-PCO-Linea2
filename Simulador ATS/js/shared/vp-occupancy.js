// Geometría y validación de Vía Principal para ambos puntos de entrada.
const ZONAS_VIA = [
  { id: 'Z-PV19-E20', name: 'PV19 a E20 Evitamiento', xStart: 50, xEnd: 380, v2Y: 220, v1Y: 330 },
  { id: 'Z-E20', name: 'Estación E20 Evitamiento', xStart: 380, xEnd: 580, v2Y: 220, v1Y: 330, isStation: true },
  { id: 'Z-E20-PV20', name: 'E20 Evitamiento a PV20 (CV-01)', xStart: 580, xEnd: 860, v2Y: 220, v1Y: 330 },
  { id: 'Z-PV20-E21', name: 'PV20 a E21 Óvalo Santa Anita (Bretelle O)', xStart: 860, xEnd: 1160, v2Y: 220, v1Y: 330, hasBretelle: true },
  { id: 'Z-E21', name: 'Estación E21 Óvalo Santa Anita', xStart: 1160, xEnd: 1360, v2Y: 220, v1Y: 330, isStation: true },
  { id: 'Z-E21-PV21', name: 'E21 Óvalo a PV21 (Bretelle E)', xStart: 1360, xEnd: 1640, v2Y: 220, v1Y: 330, hasBretelle: true },
  { id: 'Z-PV21-E22', name: 'PV21 a E22 Colectora Industrial', xStart: 1640, xEnd: 1800, v2Y: 220, v1Y: 330 },
  { id: 'Z-E22', name: 'Estación E22 Colectora Industrial', xStart: 1800, xEnd: 2000, v2Y: 220, v1Y: 330, isStation: true },
  { id: 'Z-E22-PV22', name: 'E22 Colectora a PV22 (CV-02)', xStart: 2000, xEnd: 2260, v2Y: 220, v1Y: 330 },
  { id: 'Z-PV22-E23', name: 'PV22 a E23 Hermilio Valdizán', xStart: 2260, xEnd: 2420, v2Y: 220, v1Y: 330 },
  { id: 'Z-E23', name: 'Estación E23 Hermilio Valdizán', xStart: 2420, xEnd: 2620, v2Y: 220, v1Y: 330, isStation: true },
  { id: 'Z-E23-PV23', name: 'E23 Hermilio Valdizán a PV23', xStart: 2620, xEnd: 2720, v2Y: 220, v1Y: 330 },
  { id: 'Z-PV23-E24', name: 'PV23 a E24 Mercado Santa Anita (MSA)', xStart: 2720, xEnd: 3060, v2Y: 220, v1Y: 330 },
  { id: 'Z-E24', name: 'Estación E24 Mercado Santa Anita', xStart: 3060, xEnd: 3260, v2Y: 220, v1Y: 330, isStation: true },
  { id: 'Z-E24-PV24', name: 'E24 a PV24 (Topera Este)', xStart: 3260, xEnd: 3510, v2Y: 220, v1Y: 330 },
  { id: 'Z-RAMAL-D1', name: 'Ramal D1 (Vía 2 ⇄ Patio Taller Santa Anita)', xStart: 2920, xEnd: 3010, isRamal: true, ramalId: 'D1', pathD: 'M 2920,220 L 3010,22' },
  { id: 'Z-RAMAL-D2', name: 'Ramal D2 (Vía 2 ⇄ Patio Taller Santa Anita)', xStart: 3340, xEnd: 3440, isRamal: true, ramalId: 'D2', pathD: 'M 3440,220 L 3340,22' }
];

/**
 * Verificación estricta de incompatibilidad:
 * 1. Personal a pie vs Vehículo:
 *    - Si el personal está en ZONA SEGURA (inSafeZone === true), la vía está despejada y los vehículos SÍ pueden ingresar.
 *    - Si el personal está EN VÍA ACTIVA (inSafeZone === false), se bloquea cualquier vehículo por peligro de arrollamiento.
 * 2. Vehículo vs Vehículo:
 *    - Dos vehículos NO pueden coexistir en la misma zona en la misma vía.
 *    - Además, DEBEN DEJAR MÍNIMO 1 CANTÓN LIBRE DE SEPARACIÓN (zona buffer de seguridad por frenado).
 */
function conflictoEnViaPrincipal(zoneIds, via, entityType, ignoreEntityId, ocupacion, inicioDetenido, ignorarTrabajoRemoto) {
  if (!zoneIds || zoneIds.length === 0) return { conflict: false, reason: '' };

  const crews = ocupacion.crews;
  const vehicles = ocupacion.vehicles;
  const zoneList = Array.isArray(zoneIds) ? zoneIds : Array.from(zoneIds);

  // Verificación específica para Ramales D1 y D2
  if (via === 'D1' || via === 'D2' || zoneList.some(id => id.includes('RAMAL-D'))) {
    const ramalId = via === 'D1' || zoneList.includes('Z-RAMAL-D1') ? 'D1' : 'D2';
    const remoteConflict = BranchWork.conflict(ramalId, entityType, 'VP', inicioDetenido, ignorarTrabajoRemoto);
    if (remoteConflict) return remoteConflict;
    const ramalZoneId = ramalId === 'D1' ? 'Z-RAMAL-D1' : 'Z-RAMAL-D2';
    const existingCrews = crews.filter(c => c.id !== ignoreEntityId && (c.via === ramalId || c.zones.includes(ramalZoneId)));
    const existingVehs = vehicles.filter(v => v.id !== ignoreEntityId && (v.via === ramalId || v.zones.includes(ramalZoneId)));

    if (entityType === 'vehicle') {
      if (existingVehs.length > 0) {
        return { conflict: true, reason: `¡PROHIBIDO! El ramal ${ramalId} hacia PTSA ya está ocupado por ${existingVehs[0].responsible || existingVehs[0].vehicleType}. Solo se permite 1 vehículo por ramal.` };
      }
      const activeCrew = existingCrews.find(c => BranchWork.crewBlocksVehicle(c, inicioDetenido));
      if (activeCrew) {
        return { conflict: true, reason: `¡PROHIBIDO! En el ramal ${ramalId} la cuadrilla "${activeCrew.responsible}" está activa sobre la vía. Para autorizar paso de vehículo, replegar a zona segura.` };
      }
    } else {
      const enManiobra = existingVehs.find(item => !item.vehicleStopped);
      if (enManiobra) {
        return { conflict: true, reason: `En el ramal ${ramalId} está operando ${enManiobra.vehicleType}. El personal a pie solo puede ingresar cuando la VAF esté detenida.` };
      }
    }
    return { conflict: false, reason: '' };
  }

  const targetIndices = zoneList.map(id => ZONAS_VIA.findIndex(z => z.id === id)).filter(i => i !== -1);
  if (targetIndices.length === 0) return { conflict: false, reason: '' };

  const targetMin = Math.min(...targetIndices);
  const targetMax = Math.max(...targetIndices);

  if (entityType === 'vehicle') {
    // 1. Verificar si hay cuadrillas a pie activas en el riel (no replegadas en zona segura)
    const conflictCrew = crews.find(c =>
      BranchWork.crewBlocksVehicle(c, inicioDetenido) && c.via === via && c.zones.some(z => zoneList.includes(z))
    );
    if (conflictCrew) {
      return {
        conflict: true,
        reason: `¡PROHIBIDO! Incompatibilidad ATS en ${via}: La cuadrilla "${conflictCrew.responsible}" está activa sobre el riel. Para autorizar paso de vehículo, replegarla a [Zona Segura / Andén].`
      };
    }

    // 2. Verificar separación con otros vehículos en la misma vía (Prohibida coexistencia y mínimo 1 cantón buffer libre)
    for (const v of vehicles) {
      if (ignoreEntityId && v.id === ignoreEntityId) continue;
      if (v.via !== via) continue;

      const vIndices = v.zones.map(id => ZONAS_VIA.findIndex(z => z.id === id)).filter(i => i !== -1);
      if (vIndices.length === 0) continue;

      const vMin = Math.min(...vIndices);
      const vMax = Math.max(...vIndices);

      // Coexistencia en el mismo cantón
      if (!(targetMax < vMin || targetMin > vMax)) {
        return {
          conflict: true,
          reason: `¡PROHIBIDO! Incompatibilidad ATS en ${via}: El vehículo auxiliar "${v.vehicleType}" ya opera en esta misma zona. Prohibida la coexistencia en el mismo cantón por riesgo de colisión.`
        };
      }

      // Distancia de separación: mínimo 1 cantón libre de buffer
      const gap = targetMin > vMax ? (targetMin - vMax - 1) : (vMin - targetMax - 1);
      if (gap < 1) {
        return {
          conflict: true,
          reason: `¡PROHIBIDO! Distancia de seguridad ATS insuficiente en ${via}: Se exige mínimo 1 cantón de seguridad libre entre vehículos auxiliares ("${v.vehicleType}") como margen de frenado.`
        };
      }
    }
  } else if (entityType === 'crew') {
    // Si se introduce una cuadrilla a pie en una zona ocupada por un vehículo auxiliar
    const conflictVehicle = vehicles.find(v =>
      !v.vehicleStopped && v.via === via && v.zones.some(z => zoneList.includes(z))
    );
    if (conflictVehicle) {
      return {
        conflict: true,
        reason: `¡PROHIBIDO! Incompatibilidad ATS en ${via}: El vehículo "${conflictVehicle.vehicleType}" está en maniobra. No se autoriza personal en vía activa.`
      };
    }
  }

  return { conflict: false, reason: '' };
}
