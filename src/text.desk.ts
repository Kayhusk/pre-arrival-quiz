/** What the front desk reads. */
export const deskText = {
  'desk.title': 'Arriving at {building}', 'desk.empty': 'No bookings yet.', 'desk.sample': 'Sample',
  'desk.sum.contact': '{a} to contact', 'desk.sum.waiting': '{w} waiting for a reply', 'desk.sum.past': '{y} left from yesterday', 'desk.sum.none': '{n} not answered yet', 'desk.sum.clear': 'Nobody to contact right now',
  'desk.day.today': 'Today', 'desk.day.tomorrow': 'Tomorrow', 'desk.day.yesterday': 'Yesterday',
  'desk.soon.none': 'Nobody arrives today or in the next {d} days.', 'desk.later': 'Arriving later ({l})', 'desk.earlier': 'Arrived in the last {d} days ({n})',

  // Why somebody stands on the list. {topics}: "parking and animals".
  'desk.why.help': 'Asked for help with {topics}', 'desk.why.help.any': 'Would like to hear from you', 'desk.why.arrange': 'Arrange before arrival', 'desk.why.costly': 'Missed a rule that matters for them', 'desk.why.changed': 'A rule we told them about has changed', 'desk.why.blank': 'Sent no answers',
  'desk.new': 'New', 'desk.works': "Says it works for them, but it isn't arranged yet.", 'desk.quiet': "{says}. Knows the rule, but hasn't said if it works for them.",
  'desk.picked': 'Picked {options}', 'desk.missed': "Didn't pick {options}", 'desk.unsure': "Wasn't sure", 'desk.open': 'Left it open', 'desk.unasked': "We didn't ask them about this", 'desk.knew': 'Knew the rule', 'desk.more': 'Also missed ({x})',
  'desk.without': 'Not answered yet ({x})', 'desk.state.none': "Hasn't started", 'desk.started': "Started, but hasn't sent the answers", 'desk.tell': 'Good to tell them ({x})', 'desk.nothing': 'Nothing to do ({x})',

  'desk.copy': 'Copy message', 'desk.copied': 'Copied', 'desk.copy.next': 'Copied. Now send it to the guest yourself.', 'desk.copy.failed': "Copying didn't work. The message is selected, so you can copy it by hand.", 'desk.show': 'Show message', 'desk.message': 'Message to {name}',
  'desk.sent': 'Mark as sent', 'desk.arranged': 'Arranged', 'desk.notabout': 'Not about this guest', 'desk.undo': 'Undo', 'desk.for': '{label}, {name}',
  'desk.sentby': 'Message sent at {time}. Waiting for a reply.', 'desk.sentby.none': 'Message sent at {time}.', 'desk.arrangedby': 'Arranged at {time}.', 'desk.notaboutby': 'Marked as not about this guest at {time}.', 'desk.settledby': 'Marked as done at {time}.',
  'desk.did.sent': 'Marked as sent.', 'desk.did.arranged': 'Marked as arranged.', 'desk.did.not_about': 'Marked as not about this guest.', 'desk.did.undo': 'Undone.', 'desk.did.changed': "This guest was changed in another window, so your click wasn't saved. This is how it stands now.",

  'desk.rules': 'Read the house rules', 'desk.changed.one': "The house rules have changed. One guest was told something that no longer applies. It's marked below.", 'desk.changed.some': "The house rules have changed. {c} guests were told something that no longer applies. It's marked below.",
  'desk.changed.none': 'The house rules have changed. What these guests were told still applies.', 'desk.paused': 'New guests get the house rules until there are new questions.', 'desk.noquiz': 'There are no questions for this building yet, so guests get the house rules.',
  'desk.fresh': 'This list has changed.', 'desk.refresh': 'Refresh', 'desk.unread': "We haven't been able to load the house rules since {since}. Until we can, this page uses the ones from {read}.",
  'desk.gone': "The guest was told this, but it's no longer in the house rules:", 'desk.nomessage': "The rule has changed, so there's no ready message. Read the house rules and write to the guest yourself.", 'desk.partmessage': 'The message leaves out what has changed. Please add it from the house rules.',
} as const;
