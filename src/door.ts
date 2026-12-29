import { sessionText } from "./text.session.ts";
import type { StaffRole } from "./roles.ts";
import { t } from "./text.ts";
import { h } from "./view-common.ts";
// The entry page loads before the app. It takes no code, path or guest data.
export function doorPage(
  wrong = false,
  role: StaffRole = "desk",
  closed = false,
  expired = false,
  switching?: StaffRole,
): string {
  const title = h(t(role === "desk" ? "door.desk" : "door.manager")),
    name = t(role === "desk" ? "door.role.desk" : "door.role.manager");
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <link rel="stylesheet" href="/door.css">
</head>
<body>
  <main>
    ${entrance}
    <div class="paper">
      <h1>${title}</h1>
      ${
        closed
          ? `<p>${h(t("door.closed"))}</p>`
          : `
      ${expired ? `<p role="alert">${h(sessionText.expired)}</p>` : ""}
      ${switching ? `<p role="status">${h(sessionText[switching])}</p>` : ""}
      <form method="post">
        <label for="code">${h(t("door.code", { role: name }))}</label>
        <input id="code" name="code" type="password" autocomplete="current-password"
          autocapitalize="none" spellcheck="false" required
          ${wrong ? 'aria-invalid="true" aria-describedby="problem" autofocus' : 'aria-describedby="hint"'}>
        ${wrong ? `<p id="problem" role="alert">${h(t("door.error", { role: name }))}</p>` : `<p id="hint">${h(t("door.hint"))}</p>`}
        <button type="submit">${h(t("door.button"))}</button>
      </form>`
      }
      <a href="/">${h(t("nav.back"))}</a>
    </div>
  </main>
</body>
</html>`;
}

// Original postcard illustration. The fanlight and envelope stay centred at phone widths.
const entrance = `<svg viewBox="0 0 480 192" aria-hidden="true" focusable="false">
  <path fill="var(--stucco)" d="M0 0h480v192H0z"/>
  <path fill="var(--shade)" d="M0 0h139L0 134zM369 0h111v192H287z"/>
  <path fill="var(--trim)" d="M0 0h480v6H0z"/>
  <path fill="var(--brick)" d="M0 6h480v4H0zM94 80h24v5H94zm9 8h33v5h-33zm241 70h28v5h-28zm12 8h35v5h-35z"/>
  <g id="shutter">
    <path fill="var(--shade)" d="M0 33h88v159H0z"/>
    <path fill="var(--trim)" d="M0 25h78v153H0z"/>
    <path fill="var(--deep)" d="M0 30h71v141H0z"/>
    <path fill="var(--glass)" d="M0 34h21v56H0zm0 61h21v70H0z"/>
    <path fill="var(--paint)" d="M24 30h47v141H24z"/>
    <path stroke="var(--deep)" stroke-width="4" d="M31 41h33m-33 10h33m-33 10h33m-33 10h33m-33 10h33m-33 18h33m-33 10h33m-33 10h33m-33 10h33m-33 10h33m-33 10h33m-33 10h33"/>
    <path fill="var(--trim)" d="M0 171h85v9H0z"/>
  </g>
  <use href="#shutter" transform="translate(480) scale(-1 1)"/>
  <path fill="var(--brick)" d="M153 192v-74a95 95 0 0 1 190 0v74z"/>
  <path fill="var(--trim)" d="M145 192v-82a95 95 0 0 1 190 0v82z"/>
  <path fill="var(--deep)" d="M159 192v-81a81 81 0 0 1 162 0v81z"/>
  <path fill="var(--glass)" d="M166 108a74 71 0 0 1 148 0z"/>
  <path d="M194 108a46 44 0 0 1 92 0m-46-74v74m0 0-54-52m54 52 54-52m-54 52-72-27m72 27 72-27" stroke="var(--deep)" fill="none" stroke-width="4"/>
  <path fill="var(--paint)" d="M166 192v-77h148v77z"/>
  <path stroke="var(--deep)" fill="none" stroke-width="3" d="M176 192v-67h128v67"/>
  <path fill="var(--deep)" d="M198 144h84v14h-84z"/>
  <path fill="#e6ad54" d="M198 141h84v13h-84z"/>
  <path fill="var(--deep)" d="M202 145h76v6h-76z"/>
  <path fill="var(--deep)" opacity=".43" d="m214 151 62 1 4 30-66 8z"/>
  <path fill="#fff6dc" d="M208 148h63l4 27-62 9z"/>
  <path fill="#ffdfab" d="m213 184 24-28 38 19z"/>
  <path fill="#fff8e6" stroke="#d68c51" stroke-width="1.5" d="m209 149 33 15 27-16"/>
  <circle fill="#ba4c2d" cx="242" cy="163" r="5"/>
  <g transform="translate(365 74)">
    <circle r="37" fill="var(--glow)" opacity=".36"/>
    <path fill="var(--deep)" d="M-2-35h4v14l16 8-5 34H-13l-5-34 16-8z"/>
    <path fill="var(--glow)" d="M-13-9h11v25h-8zm15 0h11l-3 25H2z"/>
  </g>
  <g id="sprig">
    <path stroke="var(--deep)" stroke-width="3" fill="none" d="M83 203Q67 155 30 110m40 69 4-49m-11 30-40-11"/>
    <path fill="var(--leaf)" d="M55 144Q21 142 16 97q31 12 39 47m16 17q-12-41 14-56 5 31-14 56m-16-3Q28 167 6 140q37-4 49 18z"/>
    <path fill="var(--deep)" d="M74 190Q22 191 2 166q55-3 72 24m1-2q6-43 43-56-8 34-43 56z"/>
    <path fill="var(--leaf)" d="M88 192q18-21 54-19l-20 19z"/>
  </g>
  <use href="#sprig" transform="translate(480 40) scale(-.84 .82)"/>
</svg>`;
