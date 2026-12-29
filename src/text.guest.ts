/** What a guest reads, and the messages the desk sends them. */
export const guestText = {
  'guest.start.title': 'Before you come to', 'guest.start.for': '{name}, you arrive {day}.', 'guest.start.for.past': 'These questions are for {name}.',
  'guest.start.what': '{n} short questions about the house, so {desk} can sort things out with you before you arrive.',
  'guest.start.points': "Not sure about one? Say so, that helps just as much. A wrong pick costs points, so ticking everything earns nothing. The points decide nothing about your stay.",
  'guest.start.button': 'Start', 'guest.start.resume': 'Go on', 'guest.start.rules': 'Read the house rules first',
  'guest.start.who': '{desk} sees your answers. The manager only sees how many guests missed each rule.',

  'guest.stay.title': 'Your stay', 'guest.stay.text': 'So we only bother you with what concerns you.',
  'guest.stay.yes': 'Yes', 'guest.stay.no': 'No', 'guest.stay.unsure': 'Not sure', 'guest.stay.next': 'Go on',

  'guest.q.progress': 'Question {k} of {n}', 'guest.q.one': 'Pick one.', 'guest.q.several': "Pick everything that's right.",
  'guest.q.unsure': "I'm not sure", 'guest.q.next': 'Next', 'guest.q.back': 'Back',
  'guest.elsewhere': 'This was changed on another page. Check it and go on.',

  'guest.open.title.none': 'Ready to send', 'guest.open.title.one': 'One question is still open', 'guest.open.title.many': '{m} questions are still open',
  'guest.open.again': 'Look at them again', 'guest.open.answer': 'Answer it', 'guest.open.answer.many': 'Answer them', 'guest.open.anyway': 'Send without them', 'guest.open.anyway.one': 'Send without it',
  'guest.open.send': 'Send my answers', 'guest.open.note': "Afterwards you can read them, but not change them.", 'guest.open.stay': 'Change “Your stay”',

  'guest.done.title': 'Thanks, {name}', 'guest.done.sent': '{desk} has your answers.', 'guest.done.late': 'These answers were already sent. What you changed on the older page was not saved.',
  'guest.done.allright': 'You knew everything we asked about.', 'guest.done.before': 'Before you arrive', 'guest.done.know': 'Good to know for your stay',
  'guest.done.picked': 'You picked {options}', 'guest.done.unsure': "You weren't sure", 'guest.done.skipped': 'You left this open', 'guest.done.half': 'Right, and also {options}',
  'guest.done.unasked.topic': "We didn't ask about this.", 'guest.done.unasked.link': 'Read what the house rules say',
  'guest.reply.ask': 'Does this work for you?', 'guest.reply.works': 'Works for me', 'guest.reply.help': 'I need help',
  'guest.reply.works.said': 'You said this works for you.', 'guest.reply.works.arrange': 'You said this works for you. {desk} still has to arrange it with you.',
  'guest.reply.help.said': '{desk} can see that you need help with this.', 'guest.reply.change': 'Change',
  'guest.done.unasked': "What we didn't ask", 'guest.done.unasked.all': 'Not at all:', 'guest.done.unasked.some': 'Only in part:', 'guest.done.unasked.many': '{x} headings', 'guest.done.rules': 'Read all the house rules',
  'guest.ask.title': 'Anything else?', 'guest.ask.text': 'Reply to the message that brought you here, or ask {desk} to write to you.', 'guest.ask.button': 'Please write to me',
  'guest.ask.said': '{desk} can see that you want to hear from them.', 'guest.ask.undo': 'No longer needed', 'guest.ask.call': 'Contact {desk}',
  'guest.done.all': 'All questions and your answers', 'guest.done.no': 'You told us this is not about you.', 'guest.opt.right': 'Right', 'guest.opt.picked': 'your pick',
  'guest.done.points': 'Your points: {s} of {max}. They decide nothing.',
  'guest.changed': 'The house rules page has changed since your questions were made. What you read here is still on it.', 'guest.changed.some': 'The house rules page has changed since your questions were made. Rules that read differently now are marked.',
  'guest.rule.gone': 'This rule reads differently now.', 'guest.rule.current': 'Read the current rules', 'guest.rule.then': 'What it said when you answered',

  'guest.wait.changed': "The house rules have changed, so our questions are on hold. Please read the current rules before you arrive. You don't need to send anything.",
  'guest.wait.none': "There are no questions for this house yet. Please read the house rules before you arrive. You don't need to send anything.", 'guest.wait.reply': 'Questions? Just reply to the message that brought you here.',

  'rules.back': 'Back', 'rules.unread': "We can't read the rules page right now. This is how it stood on {date}.",
  'lost.link.title': "This link doesn't open anything", 'lost.link.text': 'A part of it may be missing. Open it again from the message you got, or reply to that message and ask for a new one.',
  'lost.page.title': 'There is no such page', 'lost.page.text': 'The address may be mistyped.', 'lost.home': 'Go to the start page',
  'lost.old.title': 'This page is out of date', 'lost.old.text': 'What you saved is still there.', 'lost.old.go': 'Go on',
  'lost.busy.title': "That didn't work just now", 'lost.busy.text': 'What you saved is still there. Try again in a moment.', 'lost.busy.go': 'Try again',

  'message.hello': 'Hi {name}, this is {desk} at {building}.',
  'message.open': 'Before you arrive {arriving}, a few things that are different here:', 'message.open.past': 'A few things that are different here:', 'message.open.works': 'Before you arrive {arriving}:',
  'message.help': '{topics}: you asked for help. What do you need?', 'message.help.any': 'You asked us to write to you. What do you need?', 'message.works': "you said this works for you. Reply here and we'll arrange it.",
  'message.blank': 'You sent the questions without answers, so please read the house rules before you arrive {arriving}:', 'message.blank.past': 'You sent the questions without answers, so please read the house rules:',
  'message.plans': 'Is one of these true for you? Then please tell us here:', 'message.all': 'All the house rules:', 'message.reply': "Something doesn't fit, or you have a question? Just reply here.",
  'message.quiz': 'Here are {n} short questions about the house, so we can sort things out before you arrive {arriving}:', 'message.rules': 'Before you arrive, please read the house rules:', 'message.rules.past': 'Please read the house rules:',
} as const;
