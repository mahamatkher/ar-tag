'use strict';

// Phase 2: reads players' markers in a picture and works out who is being aimed at.
// No camera or page code here, so the self-test uses the same file.
// Needs lib/cv.js and lib/aruco.js.
const ArTag = (() => {
  const MAX_SIDE = 640; // longest side of a scanned picture, in pixels
  const MIN_EDGE = 8; // smallest marker edge to try, in pixels
  const AIM_MARGIN = 0.25; // aiming may miss by a quarter of the marker's side

  class Scanner {
    constructor(dictionary) {
      AR.DICTIONARIES.GAME = {
        nBits: dictionary.size ** 2,
        tau: dictionary.maxBitErrors + 1, // the library accepts distances below tau
        codeList: dictionary.codes.map((code) => parseInt(code, 2)),
      };
      this.size = '';
    }

    // picture: { width, height, data }, as returned by getImageData().
    read(picture) {
      const size = `${picture.width}x${picture.height}`;
      if (size !== this.size) {
        this.detector = new AR.Detector({ dictionaryName: 'GAME' }); // its buffers never shrink
        this.size = size;
      }
      const d = this.detector;
      CV.grayscale(picture, d.grey);
      CV.adaptiveThreshold(d.grey, d.thres, 7, 7); // the library's own 2 fails on blur
      const contours = CV.findContours(d.thres, d.binary);
      let shapes = d.findCandidates(contours, MIN_EDGE * 3, 0.05, MIN_EDGE);
      shapes = d.notTooNear(d.clockwiseCorners(shapes), 6);

      // A near marker is found twice (outer and inner edge of its frame): keep the larger one.
      const best = new Map();
      for (const { id, corners } of d.findMarkers(d.grey, shapes, d.dictionary.markSize * 8)) {
        const old = best.get(id);
        if (!old || sideLength(corners) > sideLength(old.corners)) {
          best.set(id, { id, corners: corners.map(({ x, y }) => ({ x, y })) });
        }
      }
      return [...best.values()];
    }
  }

  // Average side of a marker, in pixels.
  function sideLength(corners) {
    let sum = 0;
    corners.forEach((a, i) => {
      const b = corners[(i + 1) % 4];
      sum += Math.hypot(a.x - b.x, a.y - b.y);
    });
    return sum / 4;
  }

  // 0 inside the marker, otherwise the distance to its nearest edge.
  function distanceTo(corners, point) {
    let inside = false;
    let nearest = Infinity;
    corners.forEach((a, i) => {
      const b = corners[(i + 1) % 4];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      if (a.y > point.y !== b.y > point.y && point.x < a.x + (dx * (point.y - a.y)) / dy) {
        inside = !inside;
      }
      const along = ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy || 1);
      const t = Math.min(1, Math.max(0, along));
      nearest = Math.min(nearest, Math.hypot(point.x - a.x - t * dx, point.y - a.y - t * dy));
    });
    return inside ? 0 : nearest;
  }

  // The marker at this point (or just beside it), or null.
  function pickTarget(markers, point) {
    let target = null;
    let nearest = Infinity;
    for (const marker of markers) {
      const distance = distanceTo(marker.corners, point);
      if (distance <= AIM_MARGIN * sideLength(marker.corners) && distance < nearest) {
        target = marker;
        nearest = distance;
      }
    }
    return target;
  }

  // The part of the video that is on screen. Matches `object-fit: cover` in style.css.
  function visibleArea(videoWidth, videoHeight, screenWidth, screenHeight) {
    const scale = Math.max(screenWidth / videoWidth, screenHeight / videoHeight);
    const width = Math.min(videoWidth, screenWidth / scale);
    const height = Math.min(videoHeight, screenHeight / scale);
    return { x: (videoWidth - width) / 2, y: (videoHeight - height) / 2, width, height, scale };
  }

  // Two ways to scan a frame. 'centre': full detail around the crosshair, for far markers.
  // 'wide': the whole screen made smaller, for near markers.
  function scanRegion(kind, area) {
    if (kind === 'centre') {
      const width = Math.floor(Math.min(MAX_SIDE, area.width));
      const height = Math.floor(Math.min(MAX_SIDE, area.height));
      const x = Math.round(area.x + (area.width - width) / 2);
      const y = Math.round(area.y + (area.height - height) / 2);
      return { x, y, width, height, outWidth: width, outHeight: height };
    }
    const shrink = Math.min(1, MAX_SIDE / Math.max(area.width, area.height));
    const { x, y, width, height } = area;
    const outWidth = Math.max(1, Math.round(width * shrink));
    const outHeight = Math.max(1, Math.round(height * shrink));
    return { x, y, width, height, outWidth, outHeight };
  }

  // Moves markers from a scanned picture back to video coordinates.
  function toVideo(markers, region) {
    const scaleX = region.width / region.outWidth;
    const scaleY = region.height / region.outHeight;
    return markers.map(({ id, corners }) => ({
      id,
      corners: corners.map(({ x, y }) => ({ x: region.x + x * scaleX, y: region.y + y * scaleY })),
    }));
  }

  return { Scanner, sideLength, pickTarget, visibleArea, scanRegion, toVideo };
})();
