const storageKey = 'relay-countdown-settings-v1';
const maxDuration = 999 * 60 + 59;
const get = (id) => document.getElementById(id);

const clock = document.querySelector('.clock-card');
const advanceButton = get('advance');
const advanceIcon = advanceButton.querySelector('.icon');
const advanceLabel = advanceButton.querySelector('span');
const readout = get('readout');
const minutesDisplay = get('minutes-display');
const secondsDisplay = get('seconds-display');
const progressBar = get('progress-bar');
const rosterList = get('roster-list');
const rosterAnnouncement = get('roster-announcement');
const durationForm = get('duration-form');
const minutesInput = get('minutes');
const secondsInput = get('seconds');
const settingsFeedback = get('settings-feedback');
const addForm = get('add-form');
const newName = get('new-name');
const soundButton = get('sound');
const fullscreenButton = get('fullscreen');

const settings = loadSettings();
let currentId = null;
let phase = 'ready';
let roundDuration = settings.duration * 1000;
let deadline = 0;
let timerInterval;
let displayedSeconds;
let audioContext;
let editingId = null;
let drag = null;

function loadSettings() {
  const defaults = {
    duration: 60,
    sound: true,
    people: Array.from({ length: 4 }, (_, index) => ({ id: `sample-${index}`, name: `玩家 ${index + 1}` })),
  };

  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (!saved || typeof saved !== 'object') return defaults;
    if (Number.isInteger(saved.duration) && saved.duration >= 1 && saved.duration <= maxDuration) {
      defaults.duration = saved.duration;
    }
    if (typeof saved.sound === 'boolean') defaults.sound = saved.sound;
    if (Array.isArray(saved.people)) {
      const ids = new Set();
      defaults.people = saved.people.filter((person) => {
        if (typeof person?.id !== 'string' || typeof person.name !== 'string' || !person.name.trim() || ids.has(person.id)) return false;
        ids.add(person.id);
        return true;
      });
    }
  } catch {
    // The timer still works when browser storage is unavailable.
  }
  return defaults;
}

function saveSettings() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(settings));
  } catch {
    // Keep the in-memory settings if browser storage is unavailable.
  }
}

function currentIndex() {
  if (phase === 'ready') return settings.people.length ? 0 : -1;
  return settings.people.findIndex((person) => person.id === currentId);
}

function updateCurrentPerson() {
  const index = currentIndex();
  const person = settings.people[index];
  get('performer').hidden = !person;
  get('performer-name').textContent = person?.name ?? '';
  get('position').textContent = person ? `第 ${index + 1} / ${settings.people.length} 位` : '';
  for (const row of rosterList.children) {
    const current = row.dataset.id === person?.id;
    row.classList.toggle('current', current);
    if (current) row.setAttribute('aria-current', 'true');
    else row.removeAttribute('aria-current');
  }
}

function updateClockActions() {
  const ready = phase === 'ready';
  const hasPeople = settings.people.length > 0;
  advanceIcon.className = `icon icon-${ready || !hasPeople ? 'play' : 'next'}`;
  advanceLabel.textContent = ready ? '開始計時' : hasPeople ? '下一位' : '重新計時';
  get('tap-hint').textContent = ready ? '點一下畫面即可開始' : hasPeople ? '點一下畫面切換下一位' : '點一下畫面重新計時';
}

function setPhase(nextPhase) {
  if (clock.dataset.phase === nextPhase && phase === nextPhase) return;
  phase = nextPhase;
  clock.dataset.phase = nextPhase;
  get('status').textContent = { ready: '準備就緒', running: '計時中', final: '最後三秒', finished: '時間到' }[nextPhase];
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
  } else if (seconds <= 3) {
    setPhase('final');
  }
  if (seconds <= 3 && seconds !== previousSeconds) chime(seconds);
}

function advance() {
  prepareAudio();
  const nextIndex = phase === 'ready' ? 0 : (currentIndex() + 1) % Math.max(1, settings.people.length);
  currentId = settings.people[nextIndex]?.id ?? null;
  clearInterval(timerInterval);
  settingsFeedback.hidden = true;
  setPhase('running');
  updateCurrentPerson();
  roundDuration = settings.duration * 1000;
  deadline = performance.now() + roundDuration;
  displayedSeconds = undefined;
  tick();
  timerInterval = setInterval(tick, 40);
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

function chime(seconds) {
  if (!settings.sound || !audioContext) return;
  const start = audioContext.currentTime;
  const length = seconds === 0 ? .42 : .14;
  const oscillator = audioContext.createOscillator();
  const volume = audioContext.createGain();
  oscillator.frequency.value = seconds === 0 ? 1047 : 698;
  volume.gain.setValueAtTime(.001, start);
  volume.gain.exponentialRampToValueAtTime(.19, start + .018);
  volume.gain.exponentialRampToValueAtTime(.001, start + length);
  oscillator.connect(volume).connect(audioContext.destination);
  oscillator.start(start);
  oscillator.stop(start + length);
}

function updateSoundButton() {
  soundButton.setAttribute('aria-pressed', String(settings.sound));
  get('sound-label').textContent = settings.sound ? '音效開啟' : '音效關閉';
}

function applyDuration(event) {
  event.preventDefault();
  const duration = minutesInput.valueAsNumber * 60 + secondsInput.valueAsNumber;
  if (duration < 1) {
    settingsFeedback.textContent = '請設定至少 1 秒';
    settingsFeedback.classList.add('error');
    settingsFeedback.hidden = false;
    secondsInput.focus();
    return;
  }

  settings.duration = duration;
  saveSettings();
  if (phase === 'ready') renderTime(duration, 1);
  settingsFeedback.textContent = phase === 'running' || phase === 'final' ? '下一輪套用' : '已套用';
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

function renderRoster(focus) {
  const previousScroll = rosterList.scrollTop;
  const rows = settings.people.map((person, index) => {
    const row = document.createElement('li');
    row.className = 'roster-row';
    row.dataset.id = person.id;

    const handle = makeRowButton('drag-handle', `排序：${person.name}，可使用方向鍵`, 'grip');
    handle.disabled = settings.people.length < 2;
    const number = document.createElement('span');
    number.className = 'row-number';
    number.textContent = String(index + 1).padStart(2, '0');
    number.setAttribute('aria-hidden', 'true');
    row.append(handle, number);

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

    row.append(makeRowButton('row-remove', `移除：${person.name}`, 'cross'));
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
    const index = settings.people.findIndex((person) => person.id === focus.id);
    const target = rows[index]?.querySelector(focus.selector) ?? newName;
    target.focus();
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
  if (phase !== 'ready' && currentId === null) currentId = id;
  newName.value = '';
  saveSettings();
  renderRoster();
  rosterList.scrollTop = rosterList.scrollHeight;
  newName.focus();
  rosterAnnouncement.textContent = `已新增 ${name}`;
}

function editOrRemove(event) {
  const button = event.target.closest('.row-name-button, .row-remove');
  if (!button) return;
  const id = button.closest('.roster-row').dataset.id;
  if (button.matches('.row-name-button')) {
    editingId = id;
    renderRoster({ id, selector: '.row-edit input' });
    return;
  }

  const index = settings.people.findIndex((person) => person.id === id);
  const [removed] = settings.people.splice(index, 1);
  if (currentId === id) currentId = (settings.people[index] ?? settings.people[0])?.id ?? null;
  if (editingId === id) editingId = null;
  saveSettings();
  renderRoster({ id: (settings.people[index] ?? settings.people.at(-1))?.id, selector: '.row-remove' });
  rosterAnnouncement.textContent = `已移除 ${removed.name}`;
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

function reorder(id, index, focusHandle) {
  const oldIndex = settings.people.findIndex((person) => person.id === id);
  if (index < 0 || index >= settings.people.length || oldIndex === index) return;
  const [person] = settings.people.splice(oldIndex, 1);
  settings.people.splice(index, 0, person);
  saveSettings();
  renderRoster(focusHandle ? { id, selector: '.drag-handle' } : undefined);
  rosterAnnouncement.textContent = `${person.name} 已移至第 ${index + 1} 位`;
}

function rosterKeys(event) {
  if (event.key === 'Escape' && event.target.closest('.row-edit')) {
    const id = editingId;
    editingId = null;
    renderRoster({ id, selector: '.row-name-button' });
    return;
  }

  if (!event.target.matches('.drag-handle') || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
  event.preventDefault();
  const id = event.target.closest('.roster-row').dataset.id;
  const index = settings.people.findIndex((person) => person.id === id);
  reorder(id, index + (event.key === 'ArrowUp' ? -1 : 1), true);
}

function beginDrag(event) {
  const handle = event.target.closest('.drag-handle');
  if (!handle || handle.disabled || drag || !event.isPrimary || event.button !== 0) return;
  const row = handle.closest('.roster-row');
  drag = { handle, row, pointer: event.pointerId, start: event.clientY, y: event.clientY, targetIndex: -1, frame: 0 };
  handle.setPointerCapture(event.pointerId);
}

function dragFrame() {
  if (!drag) return;
  const bounds = rosterList.getBoundingClientRect();
  const edge = 28;
  if (drag.y < bounds.top + edge) rosterList.scrollTop -= 7;
  if (drag.y > bounds.bottom - edge) rosterList.scrollTop += 7;

  const rows = Array.from(rosterList.children).filter((row) => row !== drag.row);
  const targetIndex = rows.findIndex((row) => {
    const rect = row.getBoundingClientRect();
    return drag.y < rect.top + rect.height / 2;
  });
  const index = targetIndex < 0 ? rows.length : targetIndex;
  if (drag.targetIndex !== index) {
    drag.marker?.classList.remove('drop-before', 'drop-after');
    drag.targetIndex = index;
    drag.marker = rows[index] ?? rows.at(-1);
    drag.marker.classList.add(index === rows.length ? 'drop-after' : 'drop-before');
  }
  drag.frame = requestAnimationFrame(dragFrame);
}

function moveDrag(event) {
  if (drag?.pointer !== event.pointerId) return;
  drag.y = event.clientY;
  if (drag.frame || Math.abs(drag.y - drag.start) < 5) return;
  drag.row.classList.add('dragging');
  rosterList.classList.add('is-dragging');
  dragFrame();
}

function endDrag(event) {
  if (drag?.pointer !== event.pointerId) return;
  const { handle, row, targetIndex, marker, frame, pointer } = drag;
  drag = null;
  cancelAnimationFrame(frame);
  marker?.classList.remove('drop-before', 'drop-after');
  row.classList.remove('dragging');
  rosterList.classList.remove('is-dragging');
  if (handle.hasPointerCapture(pointer)) handle.releasePointerCapture(pointer);
  if (event.type === 'pointerup' && targetIndex >= 0) {
    // Reorder after the browser delivers the handle's click.
    setTimeout(() => reorder(row.dataset.id, targetIndex, false), 0);
  }
}

function updateFullscreenButton() {
  const active = Boolean(document.fullscreenElement) || document.documentElement.classList.contains('presentation');
  const label = active ? '離開全螢幕' : '全螢幕';
  fullscreenButton.setAttribute('aria-pressed', String(active));
  fullscreenButton.setAttribute('aria-label', label);
  get('fullscreen-label').textContent = label;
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

const controls = 'button, input, label, form, a, select, textarea, [contenteditable]';
document.addEventListener('click', (event) => {
  if (event.target.closest(controls)) return;
  advance();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && document.documentElement.classList.contains('presentation')) toggleFullscreen();
  if (event.code !== 'Space' || event.repeat || event.defaultPrevented || event.target.closest(controls)) return;
  event.preventDefault();
  advance();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && (phase === 'running' || phase === 'final')) tick();
});

advanceButton.addEventListener('click', advance);
durationForm.addEventListener('submit', applyDuration);
durationForm.addEventListener('input', () => { settingsFeedback.hidden = true; });
addForm.addEventListener('submit', addPerson);
newName.addEventListener('input', () => newName.setCustomValidity(''));
rosterList.addEventListener('click', editOrRemove);
rosterList.addEventListener('submit', saveName);
rosterList.addEventListener('keydown', rosterKeys);
rosterList.addEventListener('pointerdown', beginDrag);
rosterList.addEventListener('pointermove', moveDrag);
for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  rosterList.addEventListener(event, endDrag);
}
soundButton.addEventListener('click', () => {
  settings.sound = !settings.sound;
  prepareAudio();
  updateSoundButton();
  saveSettings();
});
document.addEventListener('fullscreenchange', updateFullscreenButton);
fullscreenButton.addEventListener('click', toggleFullscreen);
get('presentation-exit').addEventListener('click', toggleFullscreen);

minutesInput.value = Math.floor(settings.duration / 60);
secondsInput.value = settings.duration % 60;
updateSoundButton();
renderTime(settings.duration, 1);
renderRoster();
