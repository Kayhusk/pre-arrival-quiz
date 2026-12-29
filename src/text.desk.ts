/** What the front desk reads. */
export const deskText = {
  'desk.title': 'Arriving at {building}', 'desk.empty': 'Nobody is arriving yet', 'desk.sample': 'Sample guest',
  'desk.sum.contact': '{a} to contact', 'desk.sum.waiting': '{w} waiting for an answer', 'desk.sum.past': '{y} still open from yesterday', 'desk.sum.none': '{n} without the quiz', 'desk.sum.later': '{l} later', 'desk.sum.clear': 'Nobody to contact',
  'desk.day.today': 'Today', 'desk.day.tomorrow': 'Tomorrow', 'desk.day.yesterday': 'Yesterday',
  'desk.soon.none': 'Nobody arrives in the next {d} days.', 'desk.later': 'Later ({l})', 'desk.earlier': 'Arrived in the last {d} days ({n})',

  'desk.why.help': 'Asks for help: {topics}', 'desk.why.help.any': 'Wants to hear from you', 'desk.why.arrange': 'Arrange before arrival', 'desk.why.costly': 'Could cost this guest', 'desk.why.changed': 'Was told something that has changed', 'desk.why.blank': 'Sent no answers',
  'desk.new': 'New', 'desk.works': 'Has read the rule and says it works. Still to be arranged.', 'desk.quiet': "{says}. Knows the rule, hasn't said whether it works.",
  'desk.picked': 'Picked {options}', 'desk.missed': "Didn't pick {options}", 'desk.unsure': "Wasn't sure", 'desk.open': 'Left it open', 'desk.knew': 'Knew the rule', 'desk.more': 'Also missed ({x})',
  'desk.without': 'Without the quiz ({x})', 'desk.state.none': 'Not started', 'desk.started': 'Started, not sent', 'desk.tell': 'Good to tell them ({x})', 'desk.nothing': 'Nothing to do ({x})',

  'desk.copy': 'Copy message', 'desk.copy.link': 'Copy quiz link', 'desk.copy.rules': 'Copy house rules', 'desk.copied': 'Copied', 'desk.copy.failed': "Couldn't copy. The text is selected, copy it from there.", 'desk.show': 'Read the message', 'desk.message': 'Message to {name}',
  'desk.sent': 'Mark sent', 'desk.arranged': 'Mark arranged', 'desk.notabout': "Doesn't apply", 'desk.undo': 'Undo', 'desk.for': '{label}, {name}',
  'desk.sentby': 'Message sent, {time}. Waiting for an answer.', 'desk.sentby.none': 'Reminder sent, {time}', 'desk.arrangedby': 'Arranged, {time}', 'desk.notaboutby': "Doesn't apply to this guest, {time}", 'desk.settledby': 'Settled, {time}',
  'desk.did.sent': 'Marked as sent.', 'desk.did.arranged': 'Marked as arranged.', 'desk.did.not_about': "Marked as doesn't apply.", 'desk.did.undo': 'Undone.', 'desk.did.changed': 'Something changed for this guest in the meantime. Nothing was saved, this is how it stands now.',
  'desk.zone': 'Times are in {zone}, the time zone of {building}.',

  'desk.rules': 'Read the house rules', 'desk.changed.one': 'The house rules have changed. 1 guest was told something that is no longer true, marked below.', 'desk.changed.some': 'The house rules have changed. {c} guests were told something that is no longer true, marked below.',
  'desk.changed.none': 'The house rules have changed. Everything these guests were told is still true.', 'desk.paused': "New guests get the house rules instead of the quiz until there is a new one.", 'desk.noquiz': 'There is no quiz for this house yet, so guests get the house rules.',
  'desk.fresh': 'Something changed here.', 'desk.refresh': 'Refresh', 'desk.unread': "The house rules page can't be read since {since}. Everything here stands as on the page from {read}.",
  'desk.gone': 'No longer on the rules page:', 'desk.nomessage': 'The rule has changed, so there is no ready message. Read the house rules and write to the guest yourself.', 'desk.partmessage': 'The ready message leaves out what has changed.',
} as const;
