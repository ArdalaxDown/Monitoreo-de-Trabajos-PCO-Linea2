// Respaldo explícito del seguimiento que existe en este navegador.
document.getElementById('btn-backup-tracking').addEventListener('click', () => {
  try {
    const leer = (key, valido) => {
      const raw = localStorage.getItem(key);
      if (raw === null) return null;
      const data = JSON.parse(raw);
      if (!valido(data)) throw new Error('Hay datos guardados que requieren revisión.');
      return data;
    };
    const esMapa = data => data && Array.isArray(data.crews) && Array.isArray(data.vehicles);
    const quitarPreferencias = data => {
      if (data) delete data.audioEnabled;
      return data;
    };
    const seguimiento = {
      VP: quitarPreferencias(leer(BranchWork.vpStorageKey, esMapa)),
      PTSA: quitarPreferencias(leer(BranchWork.yardStorageKey, esMapa)),
      borradorSPCO: leer(SPCO_BORRADOR_KEY, Array.isArray)
    };
    if (Object.values(seguimiento).every(value => value === null)) {
      showToast('Este navegador todavía no tiene seguimiento guardado.', 'warning');
      return;
    }
    const creado = new Date().toISOString();
    const contenido = JSON.stringify({ formato: 'ats-seguimiento-v1', creado, seguimiento }, null, 2);
    const enlace = document.createElement('a');
    enlace.href = URL.createObjectURL(new Blob([contenido], { type: 'application/json' }));
    enlace.download = `ATS-seguimiento-${creado.replace(/[:.]/g, '-')}.json`;
    document.body.appendChild(enlace);
    enlace.click();
    enlace.remove();
    setTimeout(() => URL.revokeObjectURL(enlace.href), 1000);
    showToast('Respaldo del seguimiento descargado.', 'success');
  } catch (error) {
    showToast(error instanceof SyntaxError ? 'El seguimiento guardado contiene datos que requieren revisión.' : 'No se pudo generar el respaldo del seguimiento.', 'danger');
  }
});
