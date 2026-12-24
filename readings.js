'use strict';

// Phase 6: every 10 seconds, a phone in a game tells the laptop how it is doing. The host screen shows it.
(() => {
  const EVERY_MS = 10000;
  // The first one that fits, because most browsers also name another one. game.py knows the same words.
  const BROWSERS = {
    'Samsung Internet': /SamsungBrowser/, Opera: /OPR|OPT|Opera/, Edge: /Edg/,
    Firefox: /Firefox|FxiOS/, Chrome: /Chrome|CriOS/, Safari: /Safari/,
  };
  const SYSTEMS = { Android: /Android/, iOS: /iPhone|iPad|iPod/, Windows: /Windows/, macOS: /Mac/, Linux: /Linux/ };

  const camera = document.getElementById('camera');
  const find = (signs) => Object.keys(signs).find((name) => signs[name].test(navigator.userAgent)) ?? null;
  const browser = find(BROWSERS);
  let system = find(SYSTEMS);
  if (system === 'macOS' && navigator.maxTouchPoints > 1) system = 'iOS'; // an iPad calls itself a Mac

  let battery = null; // an iPhone does not say
  let scans = 0;
  let since = 0; // when counting them began

  function countAgain() {
    scans = 0;
    since = performance.now();
  }

  function report(delay) {
    const seconds = (performance.now() - since) / 1000;
    const on = Boolean(camera.srcObject && camera.videoWidth);
    ArGame.send({
      type: 'phone',
      delay: Math.round(delay),
      scans: on && seconds > 2 ? Math.round((scans / seconds) * 10) / 10 : null, // the camera has just started
      camera: on ? `${camera.videoWidth}x${camera.videoHeight}` : null,
      browser,
      system,
      battery: battery && Math.round(battery.level * 100),
    });
    countAgain();
  }

  navigator.getBattery?.().then((found) => { battery = found; }, () => {});
  camera.addEventListener('playing', countAgain);
  window.addEventListener('scan', () => { scans += 1; }); // from aim.js
  window.addEventListener('artag', ({ detail }) => { // from join.js
    if (detail.type === 'pong') report(performance.now() - detail.at);
  });
  setInterval(() => ArGame.send({ type: 'ping', at: performance.now() }), EVERY_MS);
})();
