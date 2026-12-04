// Cuatro secuencias prerenderizadas con el rig del operario de TRELLIS.2.
const CrewArcade = (() => {
  const atlas = 'assets/sprites/vp/arcade/operario-trellis.webp?v=20261203_spritecast';
  const duration = 2240;
  const minAutomaticDelay = 45000;
  const maxAutomaticDelay = 90000;
  const cell = 192;
  const frames = 16;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const nextAction = new WeakMap();
  const current = new WeakMap();
  let loaded;
  let nextAutomatic = 0;
  const previewNs = 'http://www.w3.org/2000/svg';
  // Orden de las filas generado por render-arcade-trellis.py.
  const names = ['pokemon', 'dbz', 'zelda', 'mario'];
  const equivalents = new Map([
    ['pacman', 'mario'], ['xmas', 'pokemon'], ['sonic', 'mario'], ['eva', 'dbz']
  ]);
  const hasAction = key => names.includes(key) || equivalents.has(key);
  let lastAutomatic;

  function automaticDelay() {
    return minAutomaticDelay + Math.random() * (maxAutomaticDelay - minAutomaticDelay);
  }

  function ready() {
    if (!loaded) {
      const img = new Image();
      img.src = atlas;
      loaded = img.decode().then(() => true).catch(() => {
        loaded = null;
        return false;
      });
    }
    return loaded;
  }

  async function play(target, key) {
    const row = names.indexOf(equivalents.get(key) ?? key);
    if (!target || row < 0 || reducedMotion.matches || document.hidden) return;
    const visual = target.querySelector('.crew-visual') || target;
    if (!target.matches('.crew-token') && !target.matches('.arcade-action-preview, .easter-hotspot')) return;
    const pending = {};
    const previous = current.get(visual);
    if (previous?.end) previous.end();
    current.set(visual, pending);
    if (!await ready() || !visual.isConnected || reducedMotion.matches || current.get(visual) !== pending) return;

    const effect = document.createElementNS(previewNs, 'g');
    effect.setAttribute('class', 'crew-action');
    effect.setAttribute('aria-hidden', 'true');
    effect.dataset.action = key;
    effect.style.setProperty('--action-duration', duration + 'ms');
    effect.style.setProperty('--action-frames', frames);
    effect.style.setProperty('--action-travel', `${-cell * frames}px`);
    effect.innerHTML = `<svg x="-37" y="-44" width="74" height="74" viewBox="0 0 ${cell} ${cell}" overflow="hidden">
        <image class="crew-action-sheet" href="${atlas}" y="${-cell * row}" width="${cell * frames}" height="${cell * names.length}"/>
      </svg>`;
    visual.appendChild(effect);
    if (visual.classList.contains('crew-visual')) visual.classList.add('crew-acting');
    const timer = setTimeout(end, duration);
    function end() {
      clearTimeout(timer);
      effect.remove();
      visual.classList.remove('crew-acting');
      current.delete(visual);
    }
    current.set(visual, { end });
    nextAction.set(target, performance.now() + duration + automaticDelay());
  }

  function tick(token, timestamp) {
    if (!token || document.hidden || reducedMotion.matches) return;
    const due = nextAction.get(token);
    if (due === undefined) {
      nextAction.set(token, timestamp + automaticDelay());
    } else if (timestamp >= due && timestamp >= nextAutomatic) {
      nextAutomatic = timestamp + duration + automaticDelay();
      nextAction.set(token, nextAutomatic);
      const choices = names.filter(key => key !== lastAutomatic);
      lastAutomatic = choices[Math.floor(Math.random() * choices.length)];
      play(token, lastAutomatic);
    }
  }

  function celebrate(song) {
    const key = song === 'evangelion' ? 'eva' : song;
    if (!hasAction(key) || reducedMotion.matches) return;
    const card = document.querySelector(`.arcade-card[data-hotspot="${key}"]`);
    if (card && card.closest('.modal-overlay.active')) {
      card.querySelector('.arcade-action-preview')?.remove();
      const preview = document.createElementNS(previewNs, 'svg');
      preview.setAttribute('class', 'arcade-action-preview');
      preview.setAttribute('viewBox', '-38 -45 78 68');
      preview.setAttribute('aria-hidden', 'true');
      card.appendChild(preview);
      play(preview, key);
      setTimeout(() => preview.remove(), duration + 400);
      return;
    }
    const hotspot = document.querySelector(`.easter-hotspot[data-hotspot="${key}"]`);
    if (hotspot) play(hotspot, key);
    const firstCrew = document.querySelector('#dynamic-entities-layer .crew-token');
    if (firstCrew) play(firstCrew, key);
  }

  return { tick, play, celebrate };
})();
