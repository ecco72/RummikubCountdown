const storageKey = 'relay-countdown-settings-v1';
const maxDuration = 999 * 60 + 59;
const repeatGuardMs = 750;
const seatCount = 4;
const timerNames = { turn: '回合', take: '拿牌', sort: '理牌' };
const get = (id) => document.getElementById(id);

const clock = document.querySelector('.clock-card');
const advanceButton = get('advance');
const readout = get('readout');
const minutesDisplay = get('minutes-display');
const secondsDisplay = get('seconds-display');
const progressBar = get('progress-bar');
const rosterList = get('roster-list');
const lineupList = get('lineup-list');
const roster = get('roster');
const rosterAnnouncement = get('roster-announcement');
const durationForm = get('duration-form');
const durationMode = get('duration-mode');
const minutesInput = get('minutes');
const secondsInput = get('seconds');
const settingsFeedback = get('settings-feedback');
const addForm = get('add-form');
const newName = get('new-name');
const soundButton = get('sound');
const fullscreenButton = get('fullscreen');
const stopAlarmButton = get('stop-alarm');
const pauseButton = get('pause');

const settings = loadSettings();
let currentId = null;
let turnStarted = false;
let phase = 'ready';
let timerMode = 'turn';
let lastAdvanceAt = -Infinity;
let feedbackTimeout;
let roundDuration = settings.durations.turn * 1000;
let deadline = 0;
let pausedRemaining = 0;
let timerInterval;
let displayedSeconds;
let audioContext;
let alarmBuffer;
let alarmSource;
let editingId = null;
let drag = null;

function validDuration(value) {
  return Number.isInteger(value) && value >= 1 && value <= maxDuration;
}

function loadSettings() {
  let saved;
  try { saved = JSON.parse(localStorage.getItem(storageKey)); } catch { /* Browser storage is optional. */ }
  const previousDuration = validDuration(saved?.duration) ? saved.duration : 60;
  const durations = Object.fromEntries(Object.keys(timerNames).map((mode) => {
    const value = saved?.durations?.[mode];
    return [mode, validDuration(value) ? value : previousDuration];
  }));

  const ids = new Set();
  const people = Array.isArray(saved?.people) ? saved.people.filter((person) => {
    if (typeof person?.id !== 'string' || typeof person.name !== 'string' || !person.name.trim() || ids.has(person.id)) return false;
    ids.add(person.id);
    return true;
  }) : Array.from({ length: seatCount }, (_, index) => ({ id: `sample-${index}`, name: `玩家 ${index + 1}` }));

  const usedSeats = new Set();
  const seats = Array.from({ length: seatCount }, (_, index) => {
    if (!Array.isArray(saved?.seats)) return people[index]?.id ?? null;
    const id = saved.seats[index];
    if (!people.some((person) => person.id === id) || usedSeats.has(id)) return null;
    usedSeats.add(id);
    return id;
  });
  return { durations, people, seats, sound: typeof saved?.sound === 'boolean' ? saved.sound : true };
}

function saveSettings() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(settings));
  } catch {
    // Keep the in-memory settings if browser storage is unavailable.
  }
}

function lineup() {
  return settings.seats.filter((id) => id !== null);
}

function updateCurrentPerson() {
  const isTurn = timerMode === 'turn';
  const players = lineup();
  const index = Math.max(0, players.indexOf(currentId));
  const person = isTurn ? settings.people.find(({ id }) => id === players[index]) : undefined;
  clock.classList.toggle('is-auxiliary', !isTurn);
  get('performer').hidden = isTurn && !person;
  get('performer-label').textContent = isTurn ? '目前玩家' : timerNames[timerMode];
  get('performer-name').hidden = !person;
  get('performer-name').textContent = person?.name ?? '';
  get('position').textContent = person ? `第 ${index + 1} / ${players.length} 位` : '';
  for (const row of lineupList.children) {
    const current = Boolean(person && row.dataset.id === person.id);
    row.classList.toggle('current', current);
    if (current) row.setAttribute('aria-current', 'true');
    else row.removeAttribute('aria-current');
  }
}

function inPresentation() {
  return Boolean(document.fullscreenElement) || document.documentElement.classList.contains('presentation');
}

function updateClockActions() {
  const hasPeople = settings.seats.some(Boolean);
  const action = !turnStarted ? '開始回合' : hasPeople ? '重置並切換下一位' : '重新計時';
  advanceButton.setAttribute('aria-label', action);
  const hint = !turnStarted ? '開始回合' : hasPeople ? '換下一位' : '重新計時';
  get('tap-hint').textContent = `點${inPresentation() ? '畫面' : '倒數區'}${hint}`;
  pauseButton.disabled = phase === 'ready' || phase === 'finished';
  pauseButton.textContent = phase === 'paused' ? '繼續' : '暫停';
}

function setPhase(nextPhase) {
  if (clock.dataset.phase === nextPhase && phase === nextPhase) return;
  phase = nextPhase;
  clock.dataset.phase = nextPhase;
  get('status').textContent = { ready: '準備就緒', running: '計時中', final: '最後三秒', paused: '已暫停', finished: '時間到' }[nextPhase];
  updateClockActions();
}

function renderDigits(group, value) {
  const digits = String(value).padStart(2, '0');
  while (group.children.length > digits.length) group.lastElementChild.remove();
  while (group.children.length < digits.length) {
    const tile = document.createElement('span');
    tile.className = 'number-tile';
    group.append(tile);
  }
  for (const [index, tile] of Array.from(group.children).entries()) tile.textContent = digits[index];
}

function renderTime(seconds, fraction) {
  if (displayedSeconds !== seconds) {
    const minutes = Math.floor(seconds / 60);
    const secondsInMinute = seconds % 60;
    renderDigits(minutesDisplay, minutes);
    renderDigits(secondsDisplay, secondsInMinute);
    readout.classList.toggle('wide', minutes >= 100);
    readout.setAttribute('aria-label', `剩餘 ${minutes} 分 ${secondsInMinute} 秒`);
    displayedSeconds = seconds;
  }
  progressBar.style.transform = `scaleX(${fraction})`;
}

function tick() {
  const remaining = Math.max(0, deadline - performance.now());
  const seconds = Math.ceil(remaining / 1000);
  const previousSeconds = displayedSeconds;
  renderTime(seconds, remaining / roundDuration);

  if (seconds === 0) {
    clearInterval(timerInterval);
    setPhase('finished');
    startAlarm();
  } else if (seconds <= 3) {
    setPhase('final');
    if (seconds !== previousSeconds) chime();
  }
}

function advance() {
  const now = performance.now();
  if (now - lastAdvanceAt < repeatGuardMs) return;
  lastAdvanceAt = now;

  const players = lineup();
  const firstRound = !turnStarted;
  const previousId = currentId;
  const nextIndex = players.length ? (players.indexOf(currentId) + 1) % players.length : 0;
  currentId = players[nextIndex] ?? null;
  turnStarted = true;
  startCountdown('turn', firstRound ? '已開始' : currentId !== previousId ? '已切換' : '已重置');
}

function startCountdown(mode, feedback = '已開始') {
  stopAlarm();
  prepareAudio();
  timerMode = mode;
  clearInterval(timerInterval);
  settingsFeedback.hidden = true;
  setPhase('running');
  updateClockActions();
  updateCurrentPerson();
  roundDuration = settings.durations[mode] * 1000;
  deadline = performance.now() + roundDuration;
  displayedSeconds = undefined;
  tick();
  timerInterval = setInterval(tick, 40);

  get('round-feedback').textContent = feedback;
  clock.classList.add('is-confirmed');
  clearTimeout(feedbackTimeout);
  feedbackTimeout = setTimeout(() => clock.classList.remove('is-confirmed'), repeatGuardMs);
}

function togglePause() {
  if (phase === 'paused') {
    prepareAudio();
    deadline = performance.now() + pausedRemaining;
    setPhase('running');
    tick();
    timerInterval = setInterval(tick, 40);
  } else if (phase === 'running' || phase === 'final') {
    pausedRemaining = Math.max(0, deadline - performance.now());
    if (!pausedRemaining) { tick(); return; }
    clearInterval(timerInterval);
    renderTime(Math.ceil(pausedRemaining / 1000), pausedRemaining / roundDuration);
    setPhase('paused');
  }
}

function prepareAudio() {
  const Audio = window.AudioContext || window.webkitAudioContext;
  if (!settings.sound || !Audio) return;
  try {
    audioContext ??= new Audio();
    if (audioContext.state !== 'running') audioContext.resume().catch(() => {});
  } catch {
    audioContext = undefined;
  }
}

function chime() {
  if (!settings.sound || !audioContext) return;
  const start = audioContext.currentTime;
  const oscillator = audioContext.createOscillator();
  const volume = audioContext.createGain();
  oscillator.frequency.value = 880;
  volume.gain.setValueAtTime(.001, start);
  volume.gain.linearRampToValueAtTime(.55, start + .012);
  volume.gain.setValueAtTime(.55, start + .115);
  volume.gain.exponentialRampToValueAtTime(.001, start + .19);
  oscillator.connect(volume).connect(audioContext.destination);
  oscillator.start(start);
  oscillator.stop(start + .19);
}

function createAlarmBuffer(context) {
  const sampleRate = context.sampleRate;
  const buffer = context.createBuffer(1, sampleRate, sampleRate);
  const samples = buffer.getChannelData(0);
  // Two tones with short fades to avoid clicks at each edge.
  for (const [start, length, frequency] of [[0, .17, 1047], [.25, .24, 880]]) {
    const offset = Math.round(start * sampleRate);
    const count = Math.round(length * sampleRate);
    for (let i = 0; i < count; i++) {
      const time = i / sampleRate;
      const envelope = Math.min(1, time / .012, (length - time) / .045);
      samples[offset + i] = .55 * envelope * Math.sin(2 * Math.PI * frequency * time);
    }
  }
  return buffer;
}

function startAlarm() {
  if (!settings.sound || !audioContext || alarmSource) return;
  alarmBuffer ??= createAlarmBuffer(audioContext);
  alarmSource = audioContext.createBufferSource();
  alarmSource.buffer = alarmBuffer;
  alarmSource.loop = true;
  alarmSource.connect(audioContext.destination);
  alarmSource.start();
  stopAlarmButton.hidden = false;
}

function stopAlarm() {
  if (!alarmSource) return;
  alarmSource.stop();
  alarmSource.disconnect();
  alarmSource = undefined;
  stopAlarmButton.hidden = true;
}

function updateSoundButton() {
  soundButton.setAttribute('aria-pressed', String(settings.sound));
  get('sound-label').textContent = settings.sound ? '音效開啟' : '音效關閉';
}

function loadDurationInputs() {
  const duration = settings.durations[durationMode.value];
  minutesInput.value = Math.floor(duration / 60);
  secondsInput.value = duration % 60;
  settingsFeedback.hidden = true;
}

function applyDuration(event) {
  event.preventDefault();
  const duration = minutesInput.valueAsNumber * 60 + secondsInput.valueAsNumber;
  if (!validDuration(duration)) {
    settingsFeedback.textContent = '請設定至少 1 秒';
    settingsFeedback.classList.add('error');
    settingsFeedback.hidden = false;
    secondsInput.focus();
    return;
  }

  const mode = durationMode.value;
  settings.durations[mode] = duration;
  saveSettings();
  if (phase === 'ready' && mode === timerMode) renderTime(duration, 1);
  const active = mode === timerMode && ['running', 'final', 'paused'].includes(phase);
  settingsFeedback.textContent = active ? '下次倒數套用' : '已套用';
  settingsFeedback.classList.remove('error');
  settingsFeedback.hidden = false;
}

function makeIcon(className) {
  const icon = document.createElement('i');
  icon.className = `icon icon-${className}`;
  icon.setAttribute('aria-hidden', 'true');
  return icon;
}

function makeRowButton(className, label, icon) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `row-icon ${className}`;
  button.setAttribute('aria-label', label);
  button.title = label;
  button.append(makeIcon(icon));
  return button;
}

function renderLineup() {
  const rows = settings.seats.map((id, index) => {
    const person = settings.people.find((entry) => entry.id === id);
    const row = document.createElement('li');
    row.className = 'roster-row seat-slot';
    row.dataset.seat = index;
    if (person) {
      row.dataset.id = person.id;
      row.append(makeRowButton('drag-handle', `移動 ${person.name}，可使用方向鍵`, 'grip'));
    } else {
      row.classList.add('seat-empty');
    }

    const number = document.createElement('span');
    number.className = 'row-number';
    number.textContent = String(index + 1).padStart(2, '0');
    const name = document.createElement('span');
    name.className = 'row-name';
    name.textContent = person?.name ?? '空位';
    if (person) name.title = person.name;
    row.append(number, name);
    if (person) row.append(makeRowButton('seat-remove', `讓 ${person.name} 下場`, 'cross'));
    return row;
  });
  lineupList.replaceChildren(...rows);
  get('lineup-count').textContent = `${lineup().length} / ${seatCount}`;
  return rows;
}

function renderRoster(focus) {
  const previousScroll = rosterList.scrollTop;
  const lineupRows = renderLineup();
  const hasVacancy = settings.seats.includes(null);
  const rows = settings.people.map((person) => {
    const row = document.createElement('li');
    row.className = 'roster-row';
    row.dataset.id = person.id;
    row.append(makeRowButton('drag-handle', `將 ${person.name} 拖到座位`, 'grip'));

    if (editingId === person.id) {
      const form = document.createElement('form');
      form.className = 'row-edit';
      const input = document.createElement('input');
      input.type = 'text';
      input.required = true;
      input.maxLength = 48;
      input.value = person.name;
      input.setAttribute('aria-label', '編輯玩家姓名');
      input.addEventListener('input', () => input.setCustomValidity(''));
      const save = makeRowButton('row-save', '儲存姓名', 'tick');
      save.type = 'submit';
      form.append(input, save);
      row.append(form);
    } else {
      const nameButton = document.createElement('button');
      nameButton.type = 'button';
      nameButton.className = 'row-name row-name-button';
      nameButton.setAttribute('aria-label', `編輯：${person.name}`);
      const name = document.createElement('span');
      name.textContent = person.name;
      nameButton.append(name, makeIcon('pencil'));
      row.append(nameButton);
    }

    const seated = settings.seats.includes(person.id);
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'row-icon seat-toggle';
    toggle.textContent = seated ? '下場' : '上場';
    toggle.setAttribute('aria-label', `讓 ${person.name} ${toggle.textContent}`);
    toggle.disabled = !seated && !hasVacancy;
    row.append(toggle, makeRowButton('row-remove', `刪除：${person.name}`, 'cross'));
    return row;
  });
  rosterList.replaceChildren(...rows);
  rosterList.scrollTop = previousScroll;
  rosterList.hidden = rows.length === 0;
  get('roster-empty').hidden = rows.length !== 0;
  get('roster-count').textContent = `${rows.length} 人`;
  updateCurrentPerson();
  updateClockActions();

  if (focus) {
    const row = (focus.lineup ? lineupRows : rows).find((entry) => entry.dataset.id === focus.id);
    const target = row?.querySelector(focus.selector);
    if (!target || target.disabled) { newName.focus(); return; }
    target.focus({ preventScroll: true });
    if (target.matches('.row-edit input')) target.select();
  }
}

function readName(input) {
  const name = input.value.trim();
  if (name) return name;
  input.setCustomValidity('請輸入姓名');
  input.reportValidity();
  return '';
}

function addPerson(event) {
  event.preventDefault();
  const name = readName(newName);
  if (!name) return;
  const id = window.crypto.randomUUID?.() ?? `person-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  settings.people.push({ id, name });
  newName.value = '';
  saveSettings();
  renderRoster();
  rosterList.scrollTop = rosterList.scrollHeight;
  newName.focus();
  rosterAnnouncement.textContent = `已新增 ${name}`;
}

function manageRoster(event) {
  const button = event.target.closest('.row-name-button, .row-remove, .seat-remove, .seat-toggle');
  if (!button) return;
  const id = button.closest('.roster-row').dataset.id;
  if (button.matches('.row-name-button')) {
    editingId = id;
    renderRoster({ id, selector: '.row-edit input' });
    return;
  }
  const seat = settings.seats.indexOf(id);
  if (button.matches('.seat-remove, .seat-toggle')) {
    if (seat >= 0) unseat(id);
    else assignSeat(id, settings.seats.indexOf(null), { id, selector: '.seat-toggle' });
    return;
  }

  const index = settings.people.findIndex((person) => person.id === id);
  const [removed] = settings.people.splice(index, 1);
  if (seat >= 0) {
    settings.seats[seat] = null;
    updateSeatedPlayer(seat);
  }
  if (editingId === id) editingId = null;
  saveSettings();
  renderRoster({ id: (settings.people[index] ?? settings.people.at(-1))?.id, selector: '.row-remove' });
  rosterAnnouncement.textContent = `已刪除 ${removed.name}`;
}

function saveName(event) {
  if (!event.target.matches('.row-edit')) return;
  event.preventDefault();
  const name = readName(event.target.querySelector('input'));
  if (!name) return;
  const id = event.target.closest('.roster-row').dataset.id;
  settings.people.find((person) => person.id === id).name = name;
  editingId = null;
  saveSettings();
  renderRoster({ id, selector: '.row-name-button' });
}

function updateSeatedPlayer(previousSeat) {
  if (currentId === null || settings.seats.includes(currentId)) return;
  const ordered = [...settings.seats.slice(previousSeat), ...settings.seats.slice(0, previousSeat)];
  currentId = ordered.find(Boolean) ?? null;
}

function assignSeat(id, index, focus) {
  const person = settings.people.find((entry) => entry.id === id);
  const oldIndex = settings.seats.indexOf(id);
  if (!person || index < 0 || index >= seatCount || oldIndex === index) return;
  const previousSeat = settings.seats.indexOf(currentId);
  if (oldIndex >= 0) settings.seats[oldIndex] = settings.seats[index];
  settings.seats[index] = id;
  updateSeatedPlayer(previousSeat);
  saveSettings();
  renderRoster(focus);
  rosterAnnouncement.textContent = `${person.name} 已移至第 ${index + 1} 位`;
}

function unseat(id) {
  const index = settings.seats.indexOf(id);
  settings.seats[index] = null;
  updateSeatedPlayer(index);
  saveSettings();
  renderRoster({ id, selector: '.seat-toggle' });
  rosterAnnouncement.textContent = '已下場';
}

function rosterKeys(event) {
  if (event.key === 'Escape' && event.target.closest('.row-edit')) {
    const id = editingId;
    editingId = null;
    renderRoster({ id, selector: '.row-name-button' });
    return;
  }

  const row = event.target.closest('.seat-slot');
  if (!row || !event.target.matches('.drag-handle') || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
  event.preventDefault();
  const id = row.dataset.id;
  const index = Number(row.dataset.seat) + (event.key === 'ArrowUp' ? -1 : 1);
  assignSeat(id, index, { id, selector: '.drag-handle', lineup: true });
}

function beginDrag(event) {
  const handle = event.target.closest('.drag-handle');
  if (!handle || handle.disabled || drag || !event.isPrimary || event.button !== 0) return;
  const row = handle.closest('.roster-row');
  drag = { handle, row, pointer: event.pointerId, startX: event.clientX, startY: event.clientY, frame: 0 };
  handle.setPointerCapture(event.pointerId);
}

function dragFrame() {
  if (!drag) return;
  const edge = 45;
  if (drag.y < edge) window.scrollBy(0, -8);
  if (drag.y > window.innerHeight - edge) window.scrollBy(0, 8);
  const marker = document.elementFromPoint(drag.x, drag.y)?.closest('.seat-slot');
  if (marker !== drag.marker) {
    drag.marker?.classList.remove('drop-target');
    drag.marker = marker;
    marker?.classList.add('drop-target');
  }
  const left = Math.min(drag.x + 12, window.innerWidth - drag.ghost.offsetWidth - 8);
  drag.ghost.style.transform = `translate(${left}px, ${Math.max(8, drag.y - 36)}px)`;
  drag.frame = requestAnimationFrame(dragFrame);
}

function moveDrag(event) {
  if (drag?.pointer !== event.pointerId) return;
  drag.x = event.clientX;
  drag.y = event.clientY;
  if (drag.frame || Math.hypot(drag.x - drag.startX, drag.y - drag.startY) < 6) return;
  drag.ghost = document.createElement('div');
  drag.ghost.className = 'drag-ghost';
  drag.ghost.textContent = settings.people.find((person) => person.id === drag.row.dataset.id).name;
  drag.ghost.setAttribute('aria-hidden', 'true');
  document.body.append(drag.ghost);
  drag.row.classList.add('dragging');
  roster.classList.add('is-dragging');
  dragFrame();
}

function endDrag(event) {
  if (drag?.pointer !== event.pointerId) return;
  const { handle, row, marker, frame, pointer, ghost } = drag;
  drag = null;
  cancelAnimationFrame(frame);
  marker?.classList.remove('drop-target');
  ghost?.remove();
  row.classList.remove('dragging');
  roster.classList.remove('is-dragging');
  if (handle.hasPointerCapture(pointer)) handle.releasePointerCapture(pointer);
  if (event.type === 'pointerup' && frame) {
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('.seat-slot');
    // Wait for the browser to finish the handle's click before replacing the rows.
    if (target) setTimeout(() => assignSeat(row.dataset.id, Number(target.dataset.seat)), 0);
  }
}

function updateFullscreenButton() {
  const active = inPresentation();
  const label = active ? '離開全螢幕' : '全螢幕';
  fullscreenButton.setAttribute('aria-pressed', String(active));
  fullscreenButton.setAttribute('aria-label', label);
  get('fullscreen-label').textContent = label;
  updateClockActions();
}

async function toggleFullscreen() {
  const root = document.documentElement;
  if (document.fullscreenElement) {
    await document.exitFullscreen();
  } else if (root.classList.contains('presentation')) {
    root.classList.remove('presentation');
  } else {
    try {
      await root.requestFullscreen();
    } catch {
      root.classList.add('presentation');
    }
    window.scrollTo(0, 0);
  }
  updateFullscreenButton();
}

document.addEventListener('click', (event) => {
  if (!inPresentation() || event.target.closest('button')) return;
  advance();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && document.documentElement.classList.contains('presentation')) toggleFullscreen();
  if (!inPresentation() || event.code !== 'Space' || event.repeat || event.defaultPrevented || event.target.closest('button')) return;
  event.preventDefault();
  advance();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && (phase === 'running' || phase === 'final')) tick();
});

advanceButton.addEventListener('click', advance);
pauseButton.addEventListener('click', togglePause);
for (const button of document.querySelectorAll('[data-timer]')) {
  button.addEventListener('click', () => startCountdown(button.dataset.timer));
}
durationForm.addEventListener('submit', applyDuration);
durationForm.addEventListener('input', () => { settingsFeedback.hidden = true; });
durationMode.addEventListener('change', loadDurationInputs);
addForm.addEventListener('submit', addPerson);
newName.addEventListener('input', () => newName.setCustomValidity(''));
roster.addEventListener('click', manageRoster);
rosterList.addEventListener('submit', saveName);
roster.addEventListener('keydown', rosterKeys);
roster.addEventListener('pointerdown', beginDrag);
roster.addEventListener('pointermove', moveDrag);
for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  roster.addEventListener(event, endDrag);
}
soundButton.addEventListener('click', () => {
  settings.sound = !settings.sound;
  if (settings.sound) {
    prepareAudio();
    if (phase === 'finished') startAlarm();
  } else {
    stopAlarm();
  }
  updateSoundButton();
  saveSettings();
});
stopAlarmButton.addEventListener('click', stopAlarm);
document.addEventListener('fullscreenchange', updateFullscreenButton);
fullscreenButton.addEventListener('click', toggleFullscreen);

loadDurationInputs();
updateSoundButton();
renderTime(settings.durations.turn, 1);
renderRoster();
