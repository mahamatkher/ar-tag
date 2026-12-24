'use strict';

// Phase 3: joins the game on the host's laptop, shows the players and reconnects.
// The laptop decides who is in the game. This page only asks, and shows the answer.
const ArGame = (() => {
  const SILENCE_MS = 12000; // the laptop sends the list every 5 seconds, so this is too quiet
  const RETRY_MS = [1000, 2000, 4000, 5000]; // the last one is repeated
  const REPLACED = 4001; // the close code for "this player connected somewhere else", see game.py
  const LAPTOP = ['localhost:8100', '127.0.0.1:8100']; // the page was opened on the laptop itself

  const MESSAGES = {
    wrong_code: 'Wrong game code. Scan the QR code on the host\'s screen, or type the code.',
    bad_name: 'Type a name of 1 to 12 characters, with at least one letter.',
    name_taken: 'Another player already has this name.',
    bad_number: 'Choose the number on your vest, 1 to 10.',
    number_taken: 'Another player already has this number.',
    game_full: 'The game is full.',
    unknown_key: 'You are no longer in the game. Please join again.',
    too_many_tries: 'Too many wrong codes. Wait one minute, then try again.',
    by_host: 'The host removed you from the game.',
    new_game: 'The host started a new game. Scan the new QR code, or type the new code.',
    not_running: 'The game is not running. Ask the host to start it.',
    no_internet: 'This phone has no internet connection.',
    replaced: 'You are now playing in another tab or window.',
  };

  const element = (id) => document.getElementById(id);
  const layer = element('join');
  const form = element('join-form');
  const nameField = element('name');
  const numberField = element('number');
  const codeField = element('code');
  const codeRow = element('code-row');
  const message = element('join-message');
  const joinButton = element('join-button');
  const continueButton = element('continue');
  const practiceLink = element('practice');
  const bar = element('bar');
  const peopleButton = element('people-button');
  const people = element('people');
  const list = element('players');
  const connection = element('connection');

  let state = 'out'; // out: the form is open, joining, in, or lost: in the game but not connected
  let me = null; // { key, name, number }, while this page is in the game
  let players = [];
  let linkCode = ''; // the game code from the QR code, until the laptop says that it is old
  let address = '';
  let socket = null;
  let attempt = 0; // counts connections, so that an old one cannot disturb a new one
  let tries = 0;
  let retryTimer = 0;
  let silenceTimer = 0;
  let heard = 0;

  // sessionStorage: the player of this tab, so two windows on one laptop can be two players.
  // localStorage: the last player on this phone, for when the QR code is scanned again.
  function load(store) {
    try {
      return JSON.parse(window[store].getItem('artag')) || {};
    } catch {
      return {}; // nothing saved, or the browser does not allow it
    }
  }

  function save(store, player) {
    try {
      window[store].setItem('artag', JSON.stringify(player));
    } catch {
      // Not allowed. The game works, but a reload forgets the player.
    }
  }

  function forgetKey(store, key) {
    const { name, number, key: saved } = load(store);
    if (saved === key) save(store, { name, number });
  }

  // The connection

  async function findAddress() {
    if (LAPTOP.includes(location.host)) return `ws://${location.host}/ws`;
    const ask = () => fetch('config.json', { cache: 'no-store' });
    const reply = await ask().catch(ask); // on a weak connection it may get lost once
    if (!reply.ok) throw new Error(`config.json: HTTP ${reply.status}`);
    const { server } = await reply.json();
    if (!server.startsWith('wss://')) throw new Error('config.json: the address must start with wss://');
    return server;
  }

  async function connect(hello) {
    disconnect();
    const mine = attempt;
    listen();
    try {
      address = address || await findAddress();
      if (mine !== attempt) return; // a newer connection has started
      socket = new WebSocket(address);
    } catch (error) {
      console.warn(error);
      if (mine === attempt) lost();
      return;
    }
    socket.onopen = () => socket.send(JSON.stringify(hello));
    socket.onmessage = ({ data }) => {
      listen();
      receive(JSON.parse(data), hello);
    };
    socket.onclose = ({ code }) => lost(code);
  }

  function disconnect() {
    attempt += 1;
    clearTimeout(retryTimer);
    clearTimeout(silenceTimer);
    if (!socket) return;
    socket.onopen = null; // a dead connection can take minutes to close, so stop listening to it
    socket.onmessage = null;
    socket.onclose = null;
    socket.close();
    socket = null;
  }

  function listen() {
    heard = Date.now();
    clearTimeout(silenceTimer);
    silenceTimer = setTimeout(lost, SILENCE_MS);
  }

  function resume() {
    state = 'lost'; // until the laptop says welcome
    connect({ type: 'resume', key: me.key });
    show();
  }

  function lost(code) {
    disconnect();
    if (!me) {
      goOut(navigator.onLine ? 'not_running' : 'no_internet');
    } else if (code === REPLACED) {
      forgetKey('sessionStorage', me.key); // or a reload would push the other tab out
      goOut('replaced');
    } else {
      state = 'lost';
      if (!isAway()) {
        retryTimer = setTimeout(resume, RETRY_MS[Math.min(tries, RETRY_MS.length - 1)]);
        tries += 1;
      }
      show();
    }
  }

  function receive(answer, hello) {
    if (answer.type === 'welcome') {
      me = { key: answer.key, name: answer.name, number: answer.number };
      save('sessionStorage', me);
      save('localStorage', me);
      state = 'in';
      tries = 0;
      codeField.value = '';
      if (isAway()) lost();
    } else if (answer.type === 'players') {
      players = answer.players;
    } else if (answer.type === 'refused' || answer.type === 'removed') {
      const key = me ? me.key : hello.key;
      if (key) {
        forgetKey('sessionStorage', key);
        forgetKey('localStorage', key);
      }
      goOut(answer.reason);
      return;
    } else {
      window.dispatchEvent(new CustomEvent('artag', { detail: answer })); // for the other files of this page
      return;
    }
    show();
  }

  // For the other files of this page. Outside a game this does nothing.
  function send(message) {
    if (state === 'in') socket.send(JSON.stringify(message));
  }

  // Back to the form. The camera stays as it is.
  function goOut(reason) {
    disconnect();
    state = 'out';
    me = null;
    players = [];
    people.hidden = true;
    if (reason === 'wrong_code' || reason === 'new_game') {
      linkCode = '';
      codeField.value = '';
    }
    message.textContent = reason ? MESSAGES[reason] || `The game refused: ${reason}` : '';
    fillIn();
    show();
  }

  // Leaving the page

  // A phone that shows another app is offline, like its camera. Some phones would keep the connection.
  // On the laptop, a test window that is only covered by another one also counts as hidden: ignore that.
  function isAway() {
    return document.hidden && !LAPTOP.includes(location.host);
  }

  function comeBack() {
    if (me && !isAway()) resume();
  }

  document.addEventListener('visibilitychange', () => {
    if (!me) return;
    if (isAway()) lost();
    else if (state === 'lost' || Date.now() - heard > SILENCE_MS) comeBack();
  });
  window.addEventListener('online', comeBack); // the old connection belonged to the old network
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) comeBack(); // the browser kept the page, but not its connection
  });

  // The page

  function isPractice() {
    return new URLSearchParams(location.search).has('practice');
  }

  // The QR code on the host screen ends with the game code, for example #4821. Then nobody types it.
  function readLink() {
    const match = /^#(\d{4})$/.exec(location.hash);
    linkCode = match ? match[1] : '';
  }

  function fillIn() {
    const own = load('sessionStorage');
    const last = own.name ? own : load('localStorage');
    nameField.value = nameField.value || last.name || '';
    numberField.value = numberField.value || last.number || '';
  }

  function show() {
    const inGame = state === 'in' || state === 'lost';
    layer.hidden = inGame || isPractice();
    codeRow.hidden = Boolean(linkCode);
    if (linkCode) codeField.value = linkCode;
    joinButton.disabled = state === 'joining';
    joinButton.textContent = state === 'joining' ? 'Joining...' : 'Join game';
    const { key, name } = load('localStorage');
    continueButton.hidden = !key;
    continueButton.disabled = state === 'joining';
    continueButton.textContent = `Continue as ${name}`;

    bar.hidden = !inGame;
    connection.textContent = state !== 'lost' ? ''
      : tries > RETRY_MS.length ? 'Reconnecting... Ask the host if the game is still running.' : 'Reconnecting...';
    const count = players.length;
    peopleButton.textContent = count ? `${count} ${count === 1 ? 'player' : 'players'}` : 'Players';
    peopleButton.setAttribute('aria-expanded', String(!people.hidden));
    list.replaceChildren(...players.map(row));
  }

  function row({ number, name, online }) {
    const item = document.createElement('li');
    item.className = online ? 'online' : 'offline';
    const you = me && me.number === number ? 'you, ' : '';
    for (const text of [number, name, you + (online ? 'online' : 'offline')]) {
      const part = document.createElement('span');
      part.dir = 'auto'; // names may be written from right to left
      part.textContent = text; // plain text, never HTML
      item.append(part);
    }
    return item;
  }

  // What the crosshair shows for a marker.
  function label(number) {
    const player = players.find((one) => one.number === number);
    if (player) return player.name;
    return players.length ? `Player ${number}, not in the game` : `Player ${number}`; // no list: no game
  }

  function join(hello) {
    document.activeElement?.blur(); // closes the keyboard
    state = 'joining';
    message.textContent = '';
    connect(hello);
    show();
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    join({ type: 'join', code: codeField.value, name: nameField.value, number: Number(numberField.value) });
  });
  continueButton.addEventListener('click', () => {
    join({ type: 'resume', key: load('localStorage').key });
  });
  practiceLink.addEventListener('click', (event) => {
    event.preventDefault(); // no reload: an open camera stays open, and Back returns to the form
    history.pushState(null, '', practiceLink.href);
    goOut();
  });
  window.addEventListener('popstate', show);
  window.addEventListener('hashchange', () => { // a new QR code was scanned in this tab
    readLink();
    message.textContent = '';
    show();
  });
  peopleButton.addEventListener('click', () => {
    people.hidden = !people.hidden;
    show();
  });
  element('leave').addEventListener('click', () => {
    if (state === 'in') {
      send({ type: 'leave' });
      forgetKey('localStorage', me.key);
    } // not connected: the laptop still keeps this player, so the form offers "Continue as ..."
    forgetKey('sessionStorage', me.key);
    goOut();
  });

  readLink();
  fillIn();
  const own = load('sessionStorage');
  if (own.key && !isPractice()) { // this tab was reloaded during a game
    me = own;
    resume();
  } else {
    show();
  }

  return { label, send };
})();
