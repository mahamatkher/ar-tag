'use strict';

// Phase 1: rear camera preview. Phase 2 (aim.js) reads frames from `video`.
const video = document.getElementById('camera');
const startButton = document.getElementById('start');
const statusText = document.getElementById('status');

const CONSTRAINTS = {
  audio: false,
  video: {
    facingMode: { ideal: 'environment' }, // rear camera when there is one
    width: { ideal: 1920 }, // more detail, so markers can be read from further away
    height: { ideal: 1080 },
  },
};

const ERRORS = {
  NotAllowedError: 'Camera permission was denied. Allow it in the browser settings, then reload.',
  NotFoundError: 'No camera was found on this device.',
  NotReadableError: 'The camera is busy. Close other camera apps, then press Start.',
};

let stream = null;
let starting = false;
let wanted = false; // true after the player has pressed Start

function showStatus(message) {
  statusText.textContent = message;
}

function showResolution() {
  if (stream && video.videoWidth) {
    showStatus(`Camera ${video.videoWidth} x ${video.videoHeight}`);
  }
}

function stopCamera() {
  if (stream) {
    stream.getTracks().forEach((track) => track.stop());
  }
  stream = null;
  video.srcObject = null;
}

function fail(message) {
  stopCamera();
  showStatus(message);
  startButton.hidden = false;
}

async function startCamera() {
  if (starting) return;
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    fail('The camera needs HTTPS. Open this page with https:// and a trusted certificate.');
    return;
  }

  starting = true;
  startButton.hidden = true;
  showStatus('Opening camera...');
  try {
    stopCamera();
    stream = await navigator.mediaDevices.getUserMedia(CONSTRAINTS);
    stream.getVideoTracks()[0].addEventListener('ended', () => {
      fail('The camera stopped. Press Start to open it again.');
    });
    video.srcObject = stream;
    await video.play();
    showResolution();
  } catch (error) {
    console.warn(error);
    fail(ERRORS[error.name] || `Could not start the camera (${error.name}). Press Start to retry.`);
  } finally {
    starting = false;
  }
}

startButton.addEventListener('click', () => {
  wanted = true;
  startCamera();
});

video.addEventListener('resize', showResolution); // fires when the phone rotates

// Phones freeze the camera in the background, so release it and reopen on return.
document.addEventListener('visibilitychange', () => {
  if (!wanted) return;
  if (document.hidden) {
    stopCamera();
  } else {
    startCamera();
  }
});
