import {config, getBuilding} from './config.ts';
import {t} from './text.ts';
import type {Arrival} from './model.ts';
import {addDays, arrivalDay, dayInZone} from './dates.ts';
import {h, hidden, layout, houseArt, staffLinks} from './view-common.ts';
export function home() {
  return layout('House rules quiz', `
    <header>
      <h1>House rules <em>quiz</em></h1>
      <p>${h(t('home.ai'))}</p>
      <p>${h(t('home.text'))}</p>
    </header>
    <div class="choices">${config.buildings.map(b => `
      <section class="place">
        ${houseArt(b)}
        <h2 id="name-${h(b.id)}">${h(b.name)}</h2>
        <nav aria-labelledby="name-${h(b.id)}">
          <a class="button main" href="/buildings/${h(b.id)}" aria-label="Guest at ${h(b.name)}">Guest <span aria-hidden="true">→</span></a>
          ${staffLinks(b)}
          <a href="/manager?building=${h(b.id)}#quiz-making" aria-label="${h(t('home.make'))} for ${h(b.name)}">${h(t('home.make'))}</a>
        </nav>
      </section>`).join('')}
    </div>`, 'directory');
}

/** `problem` says what was wrong with the form that was just sent. */
export function registration(buildingId: string, now = new Date(), problem = '') {
  const b = getBuilding(buildingId), today = dayInZone(b.timeZone, now), last = addDays(today, config.arrivalWindowDays);
  const notice = problem === 'date' ? t('try.problem.date', { day: arrivalDay(last, today) }) : problem === 'name' ? t('try.problem.name') : '';
  return layout(`Guest · ${b.name}`, `
    <nav aria-label="Pages"><a href="/"><span aria-hidden="true">←</span> Buildings</a><span aria-current="page">Guest</span></nav>
    <section class="place">
      ${houseArt(b)}
      <div class="booking-body">
        <h1>${h(b.name)}</h1>
        <p>${h(t('try.text', {desk:b.desk}))}</p>
        <form method="post" action="/arrivals">
          ${hidden('buildingId', b.id)}${notice ? `<p class="notice" role="alert">${h(notice)}</p>` : ''}
          <label for="name">Made-up name</label>
          <input class="field" id="name" name="guestName" maxlength="${config.guestNameLimit}" required autocomplete="off">
          <label for="date">Arrival date</label>
          <input class="field" id="date" type="date" name="arrivalDate" min="${today}" max="${last}" aria-describedby="days" required>
          <p class="quiet small" id="days">${h(t('try.days', { day: arrivalDay(last, today) }))}</p>
          <button class="main">Open guest page <span aria-hidden="true">→</span></button>
        </form>
      </div>
    </section>
    <nav aria-label="Staff at ${h(b.name)}">${staffLinks(b)}</nav>`, 'booking');
}
