// Optional comfort. Every page works without this file.
window.addEventListener("pageshow", (event) => {
  if (event.persisted) window.location.reload();
});

// "I'm not sure" and an answer exclude each other: whatever is pressed last counts.
const asked = document.querySelector('form[action$="/answer"]');
if (asked) {
  const key = asked.action + " " + asked.elements.questionId.value,
    boxes = [...asked.querySelectorAll(".option input")],
    unsure = asked.elements.notSure;
  asked.addEventListener("change", ({ target }) => {
    if (!unsure || !target.checked) return;
    if (target === unsure)
      boxes.forEach((box) => {
        box.checked = box === unsure;
      });
    else unsure.checked = false;
  });
  // Ticks that weren't sent yet survive the browser's Back: this tab keeps them until the question is sent.
  try {
    const kept = sessionStorage.getItem(key);
    if (kept !== null)
      boxes.forEach((box) => {
        box.checked = kept.split(" ").includes(box.value);
      });
    asked.addEventListener("change", () =>
      sessionStorage.setItem(
        key,
        boxes
          .filter((box) => box.checked)
          .map((box) => box.value)
          .join(" "),
      ),
    );
    asked.addEventListener("submit", () => sessionStorage.removeItem(key));
  } catch {
    /* No storage: only ticks that were sent are kept. */
  }
}

// After an action the desk opens at that guest. Start reading there. Jumping to the guest takes the focus away, so this waits for it.
addEventListener("load", () =>
  (
    document.querySelector('#rule-updates [role="status"], #rule-updates[role="status"]') ??
    document.querySelector(".did")
  )?.focus({ preventScroll: true }),
);

// Somebody comes back to the desk page: ask once whether it still reads the same. Nothing moves or closes by itself.
const fresh = document.getElementById("fresh");
if (fresh) {
  // Every form carries a key of its own, new each time. It says nothing about the guests.
  const words = (page) => page.querySelector("main")?.innerHTML.replace(/<input[^>]*name="requestId"[^>]*>/g, ""),
    shown = words(document);
  let asking = false;
  const ask = async () => {
    if (document.hidden || asking || !fresh.hidden) return;
    asking = true;
    try {
      const answer = await fetch(location.href);
      if (answer.ok) fresh.hidden = words(new DOMParser().parseFromString(await answer.text(), "text/html")) === shown;
    } catch {
      /* No connection: the page stays as it is. */
    }
    asking = false;
  };
  addEventListener("focus", ask);
  document.addEventListener("visibilitychange", ask);
  fresh.querySelector("button").addEventListener("click", () => {
    const clean = new URL("/desk", location.origin);
    const building = new URL(location.href).searchParams.get("building");
    if (building) clean.searchParams.set("building", building);
    location.assign(clean.href);
  });
}

// While the AI writes, the page follows along by itself.
const progress = document.querySelector("[data-progress]");
if (progress) {
  let asking = false;
  const ask = async () => {
    if (document.hidden || asking) return;
    asking = true;
    try {
      const answer = await fetch(location.href),
        next =
          answer.ok &&
          new DOMParser().parseFromString(await answer.text(), "text/html").querySelector("[data-progress]");
      if (next && next.innerHTML !== progress.innerHTML) progress.replaceChildren(...next.childNodes);
      // The run is over. Whoever is just taking a question out keeps the page until that is done.
      if (next === null && !document.querySelector(".remove[open]")) {
        const to = new URL(location.href);
        to.searchParams.set("made", "1");
        to.hash = "";
        location.replace(to);
      }
    } catch {
      /* No connection: it asks again. */
    }
    asking = false;
  };
  setInterval(ask, 4000);
  document.addEventListener("visibilitychange", ask);
}
document.querySelectorAll("#quiz-making form").forEach((form) =>
  form.addEventListener("submit", () => {
    form.querySelector("button").disabled = true;
  }),
);

// House rules: "Change" and "Add a rule" put the cursor where the typing starts. The one price in a rule is selected, so a new one replaces it.
document.querySelectorAll("details.edit").forEach((details) =>
  details.addEventListener("toggle", () => {
    if (!details.open) return;
    const field = details.querySelector("textarea"),
      prices = [...field.value.matchAll(/\$(\d+(?:\.\d+)?)/g)];
    field.focus({ preventScroll: true });
    if (prices.length === 1) field.setSelectionRange(prices[0].index + 1, prices[0].index + prices[0][0].length);
    details.scrollIntoView({ block: "nearest" });
  }),
);

// The copy buttons only show when there is a script to serve them. Their words stand on the page.
const status = document.getElementById("copy-status");
const copiedKey = (form) => "copied:" + form.elements.arrivalId.value;
// A successful send clears only that copied draft; a failed press or a newer Copy keeps its evidence.
try {
  const accepted = new URL(location.href).searchParams,
    guest = accepted.get("guest"),
    draft = accepted.get("sentDraft");
  if (accepted.get("did") === "sent" && draft && sessionStorage.getItem("copied:" + guest) === draft) {
    sessionStorage.removeItem("copied:" + guest);
    sessionStorage.removeItem("copied-ok:" + guest);
  }
} catch {
  /* Copy will offer manual selection if this tab cannot keep its draft number. */
}
document.querySelectorAll('form[action="/desk/actions"]').forEach((form) => {
  if (!form.elements.draftId) return;
  form.dataset.drawn = form.elements.draftId.value;
  let confirmed = false;
  form.addEventListener("submit", (event) => {
    const { submitter } = event;
    form.elements.draftId.value = form.dataset.drawn;
    if (submitter?.value !== "sent") return;
    try {
      form.elements.draftId.value = sessionStorage.getItem(copiedKey(form)) ?? form.dataset.drawn;
    } catch {
      /* Without storage, the form still records the shown draft. */
    }
    if (confirmed) {
      confirmed = false;
      return;
    }
    const earlier = form.elements.draftId.value !== form.dataset.drawn && form.dataset.lastSent;
    let copied = false;
    try {
      copied = sessionStorage.getItem("copied-ok:" + form.elements.arrivalId.value) === form.elements.draftId.value;
    } catch {
      /* A hand-copied message can still be confirmed. */
    }
    if (copied && !earlier) return;
    const dialog = document.getElementById("send-confirm");
    if (!dialog?.showModal) return;
    event.preventDefault();
    document.getElementById("send-confirm-text").textContent = earlier
      ? form.dataset.confirmOlder
      : form.dataset.confirm;
    dialog.returnValue = "";
    dialog.addEventListener(
      "close",
      () => {
        if (dialog.returnValue !== "yes") return;
        confirmed = true;
        form.requestSubmit(submitter);
      },
      { once: true },
    );
    dialog.showModal();
  });
});
document.querySelectorAll("[data-copy]").forEach((button) => {
  const message = document.getElementById(button.dataset.copy),
    label = button.textContent;
  button.hidden = false;
  button.addEventListener("click", async () => {
    try {
      if (button.dataset.draftId)
        sessionStorage.setItem("copied:" + button.dataset.copy.slice(2), button.dataset.draftId);
      await navigator.clipboard.writeText(message.value);
      if (button.dataset.draftId)
        sessionStorage.setItem("copied-ok:" + button.dataset.copy.slice(2), button.dataset.draftId);
      button.textContent = status.dataset.copied;
      status.textContent = status.dataset.next ?? status.dataset.copied;
      setTimeout(() => {
        button.textContent = label;
        status.textContent = "";
      }, 4000);
    } catch {
      const fold = message.closest("details");
      if (fold) fold.open = true;
      message.focus();
      message.select();
      status.textContent = status.dataset.failed;
    }
  });
});

document.querySelectorAll("[data-review-toggle]").forEach((button) => {
  const questions = document.getElementById(button.getAttribute("aria-controls"));
  if (!questions) return;
  button.addEventListener("click", (event) => {
    event.preventDefault();
    questions.hidden = !questions.hidden;
    button.setAttribute("aria-expanded", String(!questions.hidden));
    button.textContent = questions.hidden ? button.dataset.open : button.dataset.close;
  });
});
