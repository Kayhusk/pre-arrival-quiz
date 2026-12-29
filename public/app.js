// Optional comfort. Every page works without this file.

// "I'm not sure" and the four options exclude each other.
const unsure = document.querySelector('input[name="notSure"]');
const options = [...document.querySelectorAll('input[name="optionIds"]')];
if (unsure) {
  unsure.addEventListener("change", () => {
    if (unsure.checked) options.forEach((option) => (option.checked = false));
  });
  options.forEach((option) =>
    option.addEventListener("change", () => {
      if (option.checked) unsure.checked = false;
    }),
  );
}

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
      status.textContent = "Copied";
      setTimeout(() => (button.textContent = label), 2500);
    } catch {
      message.closest("details").open = true;
      message.focus();
      message.select();
      status.textContent = "Couldn't copy. The text is open and selected, copy it from there.";
    }
  });
});
