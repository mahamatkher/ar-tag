'use strict';

// Phase 2: draws markers in memory and checks that this device reads them. Needs no camera.
function runSelfTest(dictionary) {
  const scanner = new ArTag.Scanner(dictionary);
  const results = [];
  const check = (name, ok, detail = '') => results.push({ name, ok: Boolean(ok), detail });

  // One turned marker on a grey background, with smooth edges and light noise.
  function draw(width, height, id, centreX, centreY, side, angle) {
    const data = new Uint8ClampedArray(width * height * 4);
    const cells = dictionary.size + 2;
    const code = dictionary.codes[id];
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const shade = (x, y) => {
      const dx = x - centreX;
      const dy = y - centreY;
      const column = Math.floor(((dx * cos + dy * sin) / side + 0.5) * cells);
      const row = Math.floor(((dy * cos - dx * sin) / side + 0.5) * cells);
      if (Math.min(column, row) < -1 || Math.max(column, row) > cells) return 110; // background
      if (Math.min(column, row) < 0 || Math.max(column, row) === cells) return 215; // paper
      if (Math.min(column, row) === 0 || Math.max(column, row) === cells - 1) return 35; // frame
      return code[(row - 1) * dictionary.size + column - 1] === '1' ? 215 : 35;
    };
    let seed = 12345;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        let sum = 0;
        for (let s = 0; s < 16; s += 1) {
          sum += shade(x + ((s % 4) + 0.5) / 4, y + (Math.floor(s / 4) + 0.5) / 4);
        }
        seed = (seed * 16807) % 2147483647; // the same noise on every device
        const value = sum / 16 + (seed % 7) - 3;
        const i = (y * width + x) * 4;
        data[i] = value;
        data[i + 1] = value;
        data[i + 2] = value;
        data[i + 3] = 255;
      }
    }
    return { width, height, data };
  }

  const reads = (picture, id) => {
    const markers = scanner.read(picture);
    return markers.length === 1 && markers[0].id === id;
  };

  const missed = dictionary.codes.map((_, id) => id)
    .filter((id) => !reads(draw(200, 200, id, 100, 100, 70, id * 0.37), id));
  check('Every marker is read, turned any way', !missed.length, missed.length ? `missed ${missed}` : '');

  let small = 0;
  for (let id = 1; id <= 20; id += 1) {
    if (reads(draw(160, 160, id, 80.3, 79.6, 32, 0.1), id)) small += 1;
  }
  check('Small, far markers are read', small >= 18, `${small} of 20`);

  check('An empty picture gives no player', !scanner.read(draw(200, 200, 1, -500, -500, 50, 0)).length);

  const near = scanner.read(draw(480, 480, 5, 240, 240, 300, 0.05));
  const nearSide = near.length === 1 ? ArTag.sideLength(near[0].corners) : 0;
  check('Marker size is measured correctly', Math.abs(nearSide - 300) < 7, `${nearSide.toFixed()} px, expected 300`);

  const markers = scanner.read(draw(320, 240, 7, 210, 120, 80, 0.2));
  const aim = (x, y) => ArTag.pickTarget(markers, { x, y })?.id;
  check('Aiming at a marker finds its player', aim(210, 120) === 7);
  check('Aiming just beside it still counts', aim(210, 175) === 7);
  check('Aiming far away finds nobody', aim(60, 120) === undefined);

  const area = ArTag.visibleArea(1920, 1080, 400, 800);
  const region = ArTag.scanRegion('wide', area);
  const middle = [{ id: 1, corners: [{ x: region.outWidth / 2, y: region.outHeight / 2 }] }];
  const [{ corners: [point] }] = ArTag.toVideo(middle, region);
  check('Positions match the screen', Math.abs(area.width - 540) < 1 && Math.abs(point.x - 960) < 1 && Math.abs(point.y - 540) < 1);

  const frame = draw(640, 640, 3, 320, 320, 120, 0.1);
  scanner.read(frame);
  const start = performance.now();
  for (let n = 0; n < 10; n += 1) scanner.read(frame);
  return { ok: results.every((r) => r.ok), results, msPerScan: (performance.now() - start) / 10 };
}

async function showSelfTest() {
  const summary = document.getElementById('summary');
  try {
    const reply = await fetch('dictionary.json?v=2');
    if (!reply.ok) throw new Error(`dictionary.json: HTTP ${reply.status}`);
    const report = runSelfTest(await reply.json());
    for (const { name, ok, detail } of report.results) {
      const item = document.createElement('li');
      item.textContent = `${ok ? 'PASS' : 'FAIL'}: ${name}${detail ? ` (${detail})` : ''}`;
      document.getElementById('checks').append(item);
    }
    document.getElementById('speed').textContent =
      `Speed: ${report.msPerScan.toFixed()} ms per scan. Under 100 is good.`;
    summary.textContent = report.ok ? 'All checks passed' : 'Some checks failed';
  } catch (error) {
    summary.textContent = `The check could not run: ${error.message}`;
  }
}

if (typeof document !== 'undefined') showSelfTest();
