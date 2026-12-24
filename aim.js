'use strict';

// Phase 2: finds markers in the Phase 1 camera picture and names the player under the crosshair.
// app.js opens, stops and reopens the camera. This file only watches the video element.
(() => {
  const PAUSE_MS = 30; // rest between scans, so the phone stays cool
  const RETRY_MS = 1000; // when a file did not arrive
  const KEEP_SCANS = 4; // a marker may be missed once in its view before its name disappears
  const TEST_LOOKS = 15; // one look = a 'centre' scan and a 'wide' scan
  const GOOD_PERCENT = 80;

  const camera = document.getElementById('camera');
  const startScreenButton = document.getElementById('start');
  const crosshair = document.getElementById('crosshair');
  const outlines = document.getElementById('outlines');
  const targetName = document.getElementById('target');
  const tools = document.getElementById('tools');
  const result = document.getElementById('result');
  const testButton = document.getElementById('test');
  const checkLink = document.getElementById('check');

  const pen = outlines.getContext('2d');
  const work = document.createElement('canvas');
  const workPen = work.getContext('2d', { willReadFrequently: true });

  let scanners = null;
  let hint = 'Loading marker reading...'; // shown until the player tests the range
  let on = false; // is the camera picture running?
  let turn = 0;
  let seen = new Map(); // player number -> { marker, turn }
  let test = null;

  // index.html asks again for a script that did not arrive.
  function missingScript() {
    if (!window.CV || !CV.findContours) return 'cv.js';
    if (!window.AR || !AR.Detector) return 'aruco.js';
    return typeof ArTag === 'undefined' ? 'scanner.js' : null;
  }

  // Tries again until every file is here, so nobody has to reload the page on a weak connection.
  async function loadScanners(cache = 'default') {
    if (scanners) return;
    setTimeout(loadScanners, RETRY_MS, 'reload');
    let file = missingScript();
    try {
      if (file) throw new Error('not here yet');
      file = 'dictionary.json';
      const reply = await fetch('dictionary.json?v=2', { cache });
      if (!reply.ok) throw new Error(`HTTP ${reply.status}`);
      const dictionary = await reply.json();
      if (scanners) return; // another try was faster
      // One scanner per view, because each keeps buffers for its own picture size.
      scanners = { centre: new ArTag.Scanner(dictionary), wide: new ArTag.Scanner(dictionary) };
      hint = 'Aim at a marker.';
      on = false; // tick() starts the marker reading
    } catch (error) {
      console.warn(`Marker reading waits for ${file}:`, error);
      if (scanners) return;
      hint = `Still loading ${file}... Weak connection?`;
      if (on) result.textContent = hint;
    }
  }

  async function keepScreenOn() {
    try {
      await navigator.wakeLock.request('screen'); // the browser releases it when the page is left
    } catch {
      // Not supported or not allowed. The game works without it.
    }
  }

  function setOn(value) {
    on = value;
    turn = 0;
    seen = new Map();
    test = null;
    testButton.disabled = !scanners;
    tools.hidden = !on;
    if (scanners) showMarkers(null); // clears old outlines and the old name
    if (on) {
      result.textContent = hint;
      keepScreenOn();
    }
  }

  function tick() {
    const ready = Boolean(camera.srcObject && camera.videoWidth && camera.readyState >= 2);
    if (ready !== on) setOn(ready);
    checkLink.hidden = startScreenButton.hidden; // both belong to the start screen
    let pause = PAUSE_MS;
    if (on && scanners) {
      try {
        scan();
      } catch (error) {
        console.warn(error);
        result.textContent = `Marker reading failed: ${error.message}`;
        on = false; // start again in a second
        pause = 1000;
      }
    }
    setTimeout(tick, pause);
  }

  function scan() {
    const kind = turn % 2 ? 'wide' : 'centre';
    const area = ArTag.visibleArea(
      camera.videoWidth, camera.videoHeight, camera.clientWidth, camera.clientHeight);
    const region = ArTag.scanRegion(kind, area);
    if (work.width !== region.outWidth || work.height !== region.outHeight) {
      work.width = region.outWidth;
      work.height = region.outHeight;
    }
    workPen.drawImage(camera, region.x, region.y, region.width, region.height,
      0, 0, region.outWidth, region.outHeight);
    const picture = workPen.getImageData(0, 0, region.outWidth, region.outHeight);
    const markers = ArTag.toVideo(scanners[kind].read(picture), region);

    markers.forEach((marker) => seen.set(marker.id, { marker, turn }));
    seen.forEach((last, id) => {
      if (turn - last.turn >= KEEP_SCANS) seen.delete(id);
    });
    turn += 1;
    window.dispatchEvent(new Event('scan')); // readings.js counts them
    showMarkers(area);
    if (test) countLook(kind, aimedAt(markers));
  }

  // The crosshair is at the centre of the screen, which is also the centre of the video.
  function aimedAt(markers) {
    return ArTag.pickTarget(markers, { x: camera.videoWidth / 2, y: camera.videoHeight / 2 });
  }

  // The player's name in a game (Phase 3, join.js), otherwise the number.
  function nameOf(id) {
    return typeof ArGame === 'undefined' ? `Player ${id}` : ArGame.label(id);
  }

  function showMarkers(area) {
    const markers = [...seen.values()].map(({ marker }) => marker);
    const target = aimedAt(markers);
    crosshair.classList.toggle('locked', Boolean(target));
    targetName.hidden = !target;
    if (target) targetName.textContent = nameOf(target.id);

    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.round(outlines.clientWidth * ratio);
    const height = Math.round(outlines.clientHeight * ratio);
    if (outlines.width !== width || outlines.height !== height) {
      outlines.width = width;
      outlines.height = height;
    }
    pen.setTransform(ratio, 0, 0, ratio, 0, 0);
    pen.clearRect(0, 0, outlines.clientWidth, outlines.clientHeight);
    pen.lineWidth = 3;
    for (const marker of markers) {
      pen.strokeStyle = marker === target ? '#ff3b30' : '#5eead4';
      pen.beginPath();
      for (const { x, y } of marker.corners) {
        pen.lineTo((x - area.x) * area.scale, (y - area.y) * area.scale);
      }
      pen.closePath();
      pen.stroke();
    }
  }

  // Range test: how often is the marker under the crosshair read at this distance?
  testButton.addEventListener('click', () => {
    turn += turn % 2; // begin with a 'centre' scan
    test = { looks: 0, hits: 0, hit: false, sizes: [], ids: [] };
    testButton.disabled = true;
    result.textContent = 'Hold still...';
  });

  function countLook(kind, target) {
    if (target) {
      test.hit = true;
      test.sizes.push(ArTag.sideLength(target.corners));
      if (!test.ids.includes(target.id)) test.ids.push(target.id);
    }
    if (kind === 'centre') return;
    test.looks += 1;
    test.hits += test.hit ? 1 : 0;
    test.hit = false;
    if (test.looks < TEST_LOOKS) return;

    const percent = Math.round((100 * test.hits) / TEST_LOOKS);
    const pixels = Math.round(test.sizes.reduce((sum, size) => sum + size, 0) / test.sizes.length);
    if (!test.hits) {
      result.textContent = 'No marker read. Move closer or add light.';
    } else {
      result.textContent = `Player ${test.ids.join(' and ')}: read ${percent}% (${pixels} px). ` +
        (percent >= GOOD_PERCENT ? 'Good at this distance.' : 'Too far, too dark or moving.');
    }
    test = null;
    testButton.disabled = false;
  }

  loadScanners();
  tick();
})();
