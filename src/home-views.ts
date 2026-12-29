import {config, getBuilding} from './config.ts';
import {t} from './text.ts';
import type {Arrival} from './model.ts';
import {addDays, arrivalDay, dayInZone} from './dates.ts';
import {h, hidden, layout, houseArt} from './view-common.ts';
import {requestId} from './idempotency.ts';
import {staffPage} from './staff-common.ts';

const arrow='<svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path d="M3 10h14m-6-6 6 6-6 6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';

export function home(open=false, full=false) {
  return layout(t('home.title'),`
    <header>
      <h1>${h(t('home.title'))}</h1>
      <p>${h(t('home.text'))}</p>
      ${full?`<p class="notice" role="alert">${h(t('home.limit'))}</p>`:''}
    </header>
    <div class="choices">${config.buildings.map(b=>`
      <section class="place" aria-labelledby="name-${h(b.id)}">
        ${houseArt(b)}
        <h2 id="name-${h(b.id)}">${h(b.name)}</h2>
        <form method="post" action="/try">
          ${hidden('buildingId',b.id)}${hidden('requestId',requestId())}
          <button class="main" aria-describedby="name-${h(b.id)}"${full?' disabled':''}>${h(t('home.try'))}${arrow}</button>
        </form>
      </section>`).join('')}</div>
    <p class="personal">${h(t('home.link'))}</p>
    <nav class="doors" aria-label="${h(t('home.staff'))}">
      <a href="/desk">${h(t('nav.desk'))}</a>
      <a href="/manager">${h(t('nav.manager'))}</a>
    </nav>
    ${open?`<p class="quiet small">${h(t('home.open'))}</p>`:''}`, 'directory');
}

export function registration(buildingId:string, now=new Date(), problem='') {
  const b=getBuilding(buildingId), today=dayInZone(b.timeZone,now), last=addDays(today,config.arrivalWindowDays);
  const notice=problem==='date'?t('try.problem.date',{day:arrivalDay(last,today)}):problem==='name'?t('try.problem.name'):'';
  return staffPage(b.id,'booking',t('try.title'),b.name,`
    <section class="booking"><div class="place">${houseArt(b)}
      <div class="booking-body">
        <p>${h(t('try.text'))}</p>
        <form method="post" action="/arrivals">
          ${hidden('buildingId',b.id)}${hidden('requestId',requestId())}
          ${notice?`<p class="notice" role="alert" id="problem">${h(notice)}</p>`:''}
          <label for="name">${h(t('try.name'))}</label>
          <input class="field" id="name" name="guestName" maxlength="${config.guestNameLimit}" required autocomplete="off"${problem==='name'?' aria-invalid="true" aria-describedby="problem" autofocus':''}>
          <label for="date">${h(t('try.date'))}</label>
          <input class="field" id="date" type="date" name="arrivalDate" min="${today}" max="${last}" required ${problem==='date'?'aria-invalid="true" aria-describedby="problem" autofocus':'aria-describedby="days"'}>
          <p class="quiet small" id="days">${h(t('try.days',{day:arrivalDay(last,today)}))}</p>
          <button class="main">${h(t('try.submit'))}${arrow}</button>
        </form>
      </div>
    </div></section>`);
}

export function bookingLink(arrival:Arrival, origin:string, now:Date) {
  const b=getBuilding(arrival.buildingId), url='/guest/'+encodeURIComponent(arrival.token);
  return staffPage(b.id,'booking',t('try.ready',{name:arrival.guestName}),'',`
    <section class="booking"><div class="place booking-body">
      <p>${h(t('try.when',{building:b.name,day:arrivalDay(arrival.arrivalDate,dayInZone(b.timeZone,now))}))}</p>
      <details open><summary>${h(t('try.url'))}</summary>
        <textarea readonly rows="3" aria-label="${h(t('try.url'))}" id="guest-link">${h(origin+url)}</textarea>
        <button class="main" hidden data-copy="guest-link">${h(t('try.copy'))}</button>
      </details>
      <p id="copy-status" role="status" data-copied="${h(t('try.copied'))}" data-failed="${h(t('try.failed'))}"></p>
      <nav><a href="${h(url)}">${h(t('try.view'))}</a>
        <a href="/desk?building=${h(b.id)}">${h(t('try.back'))}</a></nav>
    </div></section>`);
}
