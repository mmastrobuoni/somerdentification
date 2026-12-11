import {portraits,getPortrait,upperPortraitAt} from './portraits.js';
import {apiUrl} from './config.js';

const get = id => document.getElementById(id);
const dialog = get('portrait-dialog');
const form = get('suggestion-form');
const image = get('mural-photo');
const scroll = get('art-scroll');
let current;
let zoom = 1;
let names = new Map();

function addPortraitTarget(portrait) {
  const name = names.get(portrait.id);
  const title = name ? `${portrait.label}: ${name}` : portrait.label;
  const target = document.createElement('button');
  target.type = 'button';
  target.className = name ? 'portrait-target known' : 'portrait-target';
  target.style.left = `${portrait.x / 19.56}%`;
  target.style.top = `${portrait.y / 14.72}%`;
  target.setAttribute('aria-label', title);
  target.title = title;
  target.addEventListener('click', () => openPortrait(portrait, true));
  get('portraits').append(target);
}

function render() {
  get('portraits').replaceChildren();
  get('directory').replaceChildren();
  for (let panel = 1; panel <= 5; panel++) {
    const group = document.createElement('section');
    group.className = 'panel';
    const heading = document.createElement('h3');
    heading.textContent = panel === 5 ? 'Bonus' : `Panel ${panel}`;
    group.append(heading);
    for (const portrait of portraits.slice(9 * (panel - 1), 9 * panel)) {
      const name = names.get(portrait.id);
      addPortraitTarget(portrait);
      const entry = document.createElement('button');
      entry.type = 'button';
      entry.textContent = name ?? (portrait.id === 37 ? 'The dog' : `Portrait ${(portrait.id - 1) % 9 + 1}`);
      entry.addEventListener('click', () => openPortrait(portrait, true));
      group.append(entry);
    }
    get('directory').append(group);
  }
  for (const id of names.keys()) {
    if (id > 37) {
      const portrait = getPortrait(id);
      if (portrait) addPortraitTarget(portrait);
    }
  }
}

function openPortrait(portrait, setHash) {
  current = portrait;
  const name = names.get(portrait.id);
  get('portrait-label').textContent = portrait.label;
  get('portrait-title').textContent = name ?? (portrait.id === 37 ? 'Know this pup?' : 'Recognize this face?');
  get('confirmed').textContent = name ? 'This name has been confirmed. You can still send a correction.' : '';
  const preview = get('portrait-preview');
  const scale = .9;
  preview.style.backgroundImage = 'url("./mural.jpg")';
  preview.style.backgroundSize = `${1956 * scale}px ${1472 * scale}px`;
  preview.style.backgroundPosition = `${47 - portrait.x * scale}px ${47 - portrait.y * scale}px`;
  get('form-status').textContent = '';
  form.reset();
  form.hidden = false;
  if (!dialog.open) dialog.showModal();
  if (setHash) history.replaceState(null, '', `#portrait-${portrait.id}`);
}

function readHash() {
  const match = /^#portrait-(\d+)$/.exec(location.hash);
  const portrait = match && getPortrait(Number(match[1]));
  if (portrait) openPortrait(portrait, false);
}

async function refresh() {
  try {
    const response = await fetch(apiUrl('portraits'));
    if (!response.ok) throw new Error();
    names = new Map((await response.json()).map(item => [item.portrait, item.name]));
    const total = [...names.keys()].filter(id => id <= 36).length;
    get('progress-count').textContent = `${total} / 36`;
    get('progress').value = total;
    if (!dialog.open) render();
  } catch {
    get('load-status').textContent = 'Confirmed names are temporarily unavailable. You can still explore the mural.';
  }
}

function setZoom(newZoom) {
  const centerX = (scroll.scrollLeft + scroll.clientWidth / 2) / image.clientWidth;
  const centerY = (scroll.scrollTop + scroll.clientHeight / 2) / image.clientHeight;
  zoom = Math.max(1, Math.min(3, newZoom));
  get('art').style.width = `${zoom * 100}%`;
  get('reset').hidden = zoom === 1;
  get('zoom-out').disabled = zoom === 1;
  get('zoom-in').disabled = zoom === 3;
  scroll.scrollLeft = Math.max(0, centerX * image.clientWidth - scroll.clientWidth / 2);
  scroll.scrollTop = Math.max(0, centerY * image.clientHeight - scroll.clientHeight / 2);
}

function setMarkMode(active) {
  get('mark-upper').setAttribute('aria-pressed',String(active));
  get('mark-upper').textContent = active ? 'Cancel upper tag' : 'Tag a face upstairs';
  get('mark-status').hidden = !active;
  get('art').classList.toggle('marking',active);
  if (active) scroll.scrollTop = 0;
}

get('mark-upper').onclick = () => setMarkMode(get('mark-upper').getAttribute('aria-pressed') === 'false');
image.addEventListener('click', event => {
  if (get('mark-upper').getAttribute('aria-pressed') !== 'true') return;
  const bounds = image.getBoundingClientRect();
  const portrait = upperPortraitAt(1956 * (event.clientX - bounds.left) / bounds.width,
    1472 * (event.clientY - bounds.top) / bounds.height);
  if (!portrait) return;
  setMarkMode(false);
  openPortrait(portrait, true);
});

get('zoom-in').onclick = () => setZoom(zoom + .5);
get('zoom-out').onclick = () => setZoom(zoom - .5);
get('reset').onclick = () => setZoom(1);
get('show-outlines').onchange = event => {
  get('portraits').classList.toggle('show-outlines',event.target.checked);
};
get('close-dialog').onclick = () => dialog.close();
dialog.addEventListener('close', () => {
  if (location.hash.startsWith('#portrait-')) history.replaceState(null, '', '#mural');
});
get('share').onclick = async () => {
  try {
    await navigator.clipboard.writeText(new URL('#mural', location.href));
    get('share-status').textContent = 'Link copied.';
  } catch {
    get('share-status').textContent = 'Copy the address from your browser to share.';
  }
};
form.addEventListener('submit', async event => {
  event.preventDefault();
  const button = form.querySelector('button[type=submit]');
  const status = get('form-status');
  status.textContent = '';
  status.className = '';
  button.disabled = true;
  const payload = {...Object.fromEntries(new FormData(form)), portrait:current.id};
  try {
    const response = await fetch(apiUrl('suggestions'), {
      method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload)
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    if (current.id === payload.portrait) {
      status.textContent = 'Thanks for helping! Your suggestion is in the review queue.';
      form.hidden = true;
    }
  } catch (error) {
    if (current.id === payload.portrait) {
      status.textContent = error instanceof TypeError ? 'Could not reach the site. Try again in a moment.' : error.message;
      status.className = 'error';
    }
  } finally {
    button.disabled = false;
  }
});

get('zoom-out').disabled = true;
render();
window.addEventListener('hashchange', readHash);
refresh().finally(() => { if (!dialog.open) readHash(); });
