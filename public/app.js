// Optional comfort. Every page works without this file.
window.addEventListener('pageshow', event => {
  if (event.persisted) window.location.reload();
});

// Unsure suspends the score for these picks; it keeps them for changing your mind.
const unsure = document.querySelector('input[name="notSure"]');
const options = [...document.querySelectorAll('input[name="optionIds"]')];
if (unsure) {
  const reflect = () => options.forEach(option => {
    option.closest('label').classList.toggle('not-counted', unsure.checked);
  });
  unsure.addEventListener('change', reflect);
  reflect();
}

// After an action the desk opens at that guest. Start reading there. Jumping to the guest takes the focus away, so this waits for it.
addEventListener('load', () => document.querySelector('.did')?.focus({ preventScroll: true }));

// The copy buttons only show when there is a script to serve them.
const status = document.getElementById("copy-status");
document.querySelectorAll("[data-copy]").forEach((button) => {
  const message = document.getElementById(button.dataset.copy);
  const label = button.textContent;
  button.hidden = false;
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(message.value);
      button.textContent = "Copied";
      status.textContent = "Copied. Send it to the guest, then mark it sent.";
      setTimeout(() => (button.textContent = label), 2500);
    } catch {
      message.closest("details").open = true;
      message.focus();
      message.select();
      status.textContent = "Couldn't copy. The text is open and selected, copy it from there.";
    }
  });
});
