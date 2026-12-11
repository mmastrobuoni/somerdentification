import {getPortrait} from './portraits.js';
import {apiUrl} from './config.js';

const status = document.getElementById('review-status');
const queue = document.getElementById('queue');
const auth = document.getElementById('review-auth');
const lock = document.getElementById('review-lock');
let key = '';

function reviewFetch(options = {}) {
  return fetch(apiUrl('review'), {
    ...options,
    headers:{...options.headers,Authorization:`Bearer ${key}`}
  });
}

function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

async function update(id, state, card) {
  const buttons = card.querySelectorAll('button');
  buttons.forEach(button => { button.disabled = true; });
  try {
    const response = await reviewFetch({
      method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({id,state})
    });
    if (!response.ok) throw new Error((await response.json()).error);
    await load();
  } catch (error) {
    status.textContent = error.message || 'Could not update the suggestion.';
    buttons.forEach(button => { button.disabled = false; });
  }
}

async function load() {
  status.textContent = 'Loading suggestions…';
  try {
    const response = await reviewFetch();
    const items = await response.json();
    if (!response.ok) throw new Error(items.error);
    auth.hidden = true;
    lock.hidden = false;
    queue.replaceChildren();
    const pending = items.filter(item => item.state === 'pending').length;
    status.textContent = pending ? `${pending} suggestions awaiting review.` : 'You’re all caught up.';
    for (const item of items) {
      const card = document.createElement('article');
      card.className = 'review-card';
      const label = getPortrait(item.portrait)?.label;
      const link = element('a', label);
      link.href = `./#portrait-${item.portrait}`;
      card.append(element('h3', item.name), link, element('p', item.evidence));
      if (item.email) card.append(element('p', `Private contact: ${item.email}`));
      const options = item.state === 'pending'
        ? [['Confirm name','approved'],['Decline','declined']]
        : [['Remove from mural','pending']];
      if (item.state === 'approved') card.append(element('p', 'Confirmed'));
      for (const [label,state] of options) {
        const button = element('button', label);
        button.type = 'button';
        button.onclick = () => update(item.id, state, card);
        card.append(button);
      }
      queue.append(card);
    }
  } catch (error) {
    status.textContent = error.message || 'Could not load suggestions.';
  }
}

auth.addEventListener('submit',async event => {
  event.preventDefault();
  const button = auth.querySelector('button');
  button.disabled = true;
  key = new FormData(auth).get('key').trim();
  auth.reset();
  await load();
  button.disabled = false;
});

lock.addEventListener('click', () => {
  key = '';
  queue.replaceChildren();
  lock.hidden = true;
  auth.hidden = false;
  status.textContent = '';
  auth.elements.key.focus();
});
