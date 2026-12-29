// Optional comfort. Every page works without this file.
window.addEventListener('pageshow', event => {
  if (event.persisted) window.location.reload();
});

// "I'm not sure" and an answer exclude each other: whatever is pressed last counts.
const asked = document.querySelector('form[action$="/answer"]');
if (asked) {
  const key = asked.action + ' ' + asked.elements.questionId.value, boxes = [...asked.querySelectorAll('.option input')], unsure = asked.elements.notSure;
  asked.addEventListener('change', ({ target }) => {
    if (!unsure || !target.checked) return;
    if (target === unsure) boxes.forEach(box => { box.checked = box === unsure; });
    else unsure.checked = false;
  });
  // Ticks that weren't sent yet survive the browser's Back: this tab keeps them until the question is sent.
  try {
    const kept = sessionStorage.getItem(key);
    if (kept !== null) boxes.forEach(box => { box.checked = kept.split(' ').includes(box.value); });
    asked.addEventListener('change', () => sessionStorage.setItem(key, boxes.filter(box => box.checked).map(box => box.value).join(' ')));
    asked.addEventListener('submit', () => sessionStorage.removeItem(key));
  } catch { /* No storage: only ticks that were sent are kept. */ }
}

// After an action the desk opens at that guest. Start reading there. Jumping to the guest takes the focus away, so this waits for it.
addEventListener('load', () => document.querySelector('.did')?.focus({ preventScroll: true }));

// Somebody comes back to the desk page: ask once whether it still reads the same. Nothing moves or closes by itself.
const fresh = document.getElementById('fresh');
if (fresh) {
  // Every form carries a key of its own, new each time. It says nothing about the guests.
  const words = page => page.querySelector('main')?.innerHTML.replace(/<input[^>]*name="requestId"[^>]*>/g, ''), shown = words(document);
  let asking = false;
  const ask = async () => {
    if (document.hidden || asking || !fresh.hidden) return;
    asking = true;
    try {
      const answer = await fetch(location.href);
      if (answer.ok) fresh.hidden = words(new DOMParser().parseFromString(await answer.text(), 'text/html')) === shown;
    } catch { /* No connection: the page stays as it is. */ }
    asking = false;
  };
  addEventListener('focus', ask);
  document.addEventListener('visibilitychange', ask);
  fresh.querySelector('button').addEventListener('click', () => location.reload());
}

// While the AI writes, the page follows along by itself.
const progress = document.querySelector('[data-progress]');
if (progress) {
  let asking = false;
  const ask = async () => {
    if (document.hidden || asking) return;
    asking = true;
    try {
      const answer = await fetch(location.href), next = answer.ok && new DOMParser().parseFromString(await answer.text(), 'text/html').querySelector('[data-progress]');
      if (next && next.innerHTML !== progress.innerHTML) progress.replaceChildren(...next.childNodes);
      // The run is over. Whoever is just taking a question out keeps the page until that is done.
      if (next === null && !document.querySelector('.remove[open]')) { const to = new URL(location.href); to.searchParams.set('made', '1'); to.hash = ''; location.replace(to); }
    } catch { /* No connection: it asks again. */ }
    asking = false;
  };
  setInterval(ask, 4000);
  document.addEventListener('visibilitychange', ask);
}
document.querySelectorAll('#quiz-making form').forEach(form=>form.addEventListener('submit',()=>{
  form.querySelector('button').disabled=true;
}));

// The copy buttons only show when there is a script to serve them. Their words stand on the page.
const status = document.getElementById('copy-status');
document.querySelectorAll('[data-copy]').forEach(button => {
  const message = document.getElementById(button.dataset.copy), label = button.textContent;
  button.hidden = false;
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(message.value);
      button.textContent = status.dataset.copied;
      status.textContent = status.dataset.next ?? status.dataset.copied;
      setTimeout(() => { button.textContent = label; status.textContent = ''; }, 4000);
    } catch {
      message.closest('details').open = true;
      message.focus();
      message.select();
      status.textContent = status.dataset.failed;
    }
  });
});
