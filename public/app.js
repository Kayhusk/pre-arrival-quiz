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
  const shown = document.querySelector('main').innerHTML;
  let asking = false;
  const ask = async () => {
    if (document.hidden || asking || !fresh.hidden) return;
    asking = true;
    try {
      const answer = await fetch(location.href);
      if (answer.ok) fresh.hidden = new DOMParser().parseFromString(await answer.text(), 'text/html').querySelector('main')?.innerHTML === shown;
    } catch { /* No connection: the page stays as it is. */ }
    asking = false;
  };
  addEventListener('focus', ask);
  document.addEventListener('visibilitychange', ask);
  fresh.querySelector('button').addEventListener('click', () => location.reload());
}

// Making a quiz takes about a minute. Say what is happening; the seconds are only for the eye.
const making = document.querySelector('form[action="/manager/quizzes"]');
making?.addEventListener('submit', () => {
  const [said, seconds] = document.querySelectorAll('#quiz-making .working'), start = Date.now();
  making.querySelector('button').disabled = true;
  said.textContent = said.dataset.text;
  const tick = () => { seconds.textContent = seconds.dataset.text.replace('{s}', Math.round((Date.now() - start) / 1000)); };
  tick();
  setInterval(tick, 1000);
});

// The copy buttons only show when there is a script to serve them. Their words stand on the page.
const status = document.getElementById('copy-status');
document.querySelectorAll('[data-copy]').forEach(button => {
  const message = document.getElementById(button.dataset.copy), label = button.textContent;
  button.hidden = false;
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(message.value);
      button.textContent = status.textContent = status.dataset.copied;
      setTimeout(() => { button.textContent = label; status.textContent = ''; }, 2500);
    } catch {
      message.closest('details').open = true;
      message.focus();
      message.select();
      status.textContent = status.dataset.failed;
    }
  });
});
