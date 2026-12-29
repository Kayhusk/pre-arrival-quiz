/** What a guest reads, and the messages the desk sends them. A sentence that starts with {desk} gets it with a capital letter. */
export const guestText = {
  'guest.start.title': 'Before you come to', 'guest.start.for': '{name}, you arrive {day}.', 'guest.start.for.past': 'This page is for {name}.',
  'guest.start.what': 'Please answer {n} short questions about the house rules. {desk} sees your answers and can sort things out with you.',
  'guest.start.unsure': "If you're not sure about one, say so. That helps just as much.",
  'guest.start.score': "You get a score at the end. Wrong picks lower it, so ticking everything gets you nothing. The score doesn't affect your booking or check-in.",
  'guest.start.button': 'Start', 'guest.start.resume': 'Continue', 'guest.start.rules': 'Read the house rules first',
  'guest.start.who': 'The manager sees how many guests knew each rule, without names.',

  'guest.stay.title': 'Your stay', 'guest.stay.text': 'This tells {desk} which rules matter for you. The questions after it are the same for every guest.',
  'guest.stay.yes': 'Yes', 'guest.stay.no': 'No', 'guest.stay.unsure': 'Not sure yet', 'guest.stay.next': 'Next',

  'guest.q.progress': 'Question {k} of {n}', 'guest.q.one': 'Pick one.', 'guest.q.several': "Pick everything that's right.",
  'guest.q.unsure': "I'm not sure", 'guest.q.next': 'Next', 'guest.q.back': 'Back',
  'guest.elsewhere': "You changed this in another window. What you see here is what's saved. Check it, then go on.",

  'guest.open.tab': 'Before you send', 'guest.open.title.none': 'You answered every question', 'guest.open.title.one': 'You left one question open', 'guest.open.title.many': 'You left {m} questions open',
  'guest.open.again': 'Check my answers', 'guest.open.answer': 'Answer it', 'guest.open.answer.many': 'Answer them', 'guest.open.anyway': 'Send without them', 'guest.open.anyway.one': 'Send without it',
  'guest.open.send': 'Send my answers', 'guest.open.note': "You can't change your answers after sending.", 'guest.open.stay': 'Change “Your stay”',
  'guest.open.changed': 'You changed your answers in another window, and those are saved. Check them before you send.',

  'guest.done.tab': 'Your answers', 'guest.done.title': 'Thanks, {name}', 'guest.done.sent': '{desk} has your answers.',
  'guest.done.late': "Your answers were already sent, so your last change wasn't saved. This is what {desk} has.",
  'guest.done.allright': 'You knew every rule we asked about.', 'guest.done.before': 'Before you arrive', 'guest.done.know': 'Good to know for your stay',
  // The house rule stands right below these four.
  'guest.done.picked': 'You picked {options}, but:', 'guest.done.unsure': "You weren't sure", 'guest.done.skipped': 'You left this open', 'guest.done.half': "Right, and there's one more: {options}",
  'guest.done.unasked.topic': "We didn't ask you about this.", 'guest.done.unasked.link': 'Read the house rules',
  'guest.reply.ask': 'Does this work for you?', 'guest.reply.works': 'That works for me', 'guest.reply.help': 'I need help with this',
  'guest.reply.works.said': 'You said this works for you.', 'guest.reply.works.arrange': "You said this works for you. It isn't arranged yet, so please reply to the message with your link.",
  'guest.reply.help.said': '{desk} can see that you need help with this.', 'guest.reply.change': 'Change this',
  'guest.done.unasked': "What we didn't ask", 'guest.done.unasked.all': 'Please read these in the house rules:', 'guest.done.unasked.some': 'We asked about only part of these:', 'guest.done.unasked.many': '{x} parts', 'guest.done.rules': 'Read the house rules',
  'guest.ask.title': 'Anything else?', 'guest.ask.text': 'If you have a question, reply to the message with your link, or ask {desk} to write to you.', 'guest.ask.button': 'Please write to me',
  'guest.ask.said': "{desk} can see that you'd like to hear from them.", 'guest.ask.undo': "I don't need that any more", 'guest.ask.call': 'Contact {desk}',
  'guest.done.all': 'All questions and your answers', 'guest.done.no': "You told us this isn't about you.", 'guest.opt.right': 'Right', 'guest.opt.picked': 'you picked this',
  'guest.done.knew': 'You knew {r} of {n} rules.', 'guest.done.points': 'Your score is {s} out of {max}.',
  'guest.changed': 'The house rules have changed since you started. The rules on this page are still the same.', 'guest.changed.some': "The house rules have changed since you started. We marked what's different below.",
  'guest.rule.gone': 'This rule has changed.', 'guest.rule.current': 'Read the house rules', 'guest.rule.then': 'What it said before',

  'guest.wait': "There's nothing to answer right now, so please read the house rules.", 'guest.wait.reply': 'If you have a question, reply to the message with your link.',

  'rules.back': 'Back', 'rules.unread': "We can't load the current house rules right now. These are from {date}.",
  'lost.link.title': "This link doesn't work", 'lost.link.text': "Part of it may be missing. Please open it again from the message you got. If that doesn't help, reply to the message and ask for a new link.",
  'lost.page.title': "This page doesn't exist", 'lost.page.text': 'The address may be mistyped.', 'lost.home': 'Back to start',
  'lost.old.title': 'This page is out of date', 'lost.old.text': "If you just sent something, it wasn't saved. Everything you saved before is still there.", 'lost.old.go': 'Back to your page',
  'lost.form.title': "That didn't go through", 'lost.form.text': 'This page was out of date, so nothing was changed.', 'lost.form.go': 'Back to the list',
  'lost.busy.title': "This page isn't working right now", 'lost.busy.text': 'Your last step may not be saved, but everything before it is. Please try again in a few minutes.', 'lost.busy.go': 'Try again',

  'message.hello': 'Hi {name}, this is {desk} at {building}.',
  'message.quiz': 'You arrive {arriving}. Please answer {n} short questions about the house rules, so we can sort things out before you come:',
  'message.rules': 'Please read the house rules before you arrive:', 'message.rules.past': 'Please read the house rules:',
  // Three ways to open: somebody to contact, somebody whose rule only has to be arranged, and "good to tell them".
  'message.open': "You arrive {arriving}, and we'd like to sort this out with you first.", 'message.open.past': "We'd like to sort this out with you.",
  'message.open.works': 'You arrive {arriving}.', 'message.open.tell': 'This is good to know for your stay.',
  'message.works': "you told us this works for you, but it isn't arranged yet.",
  'message.ask': 'Does this work for you? Just reply here.', 'message.ask.works': 'Please reply here, so we can arrange it.', 'message.reply': 'If you have a question, just reply here.',
  'message.help': 'You asked for help with {topics}. What can we do for you? Just reply here.', 'message.help.any': 'You asked us to write to you. What can we do for you? Just reply here.',
  'message.help.more': 'Please also read this before you come.', 'message.help.more.past': 'Please also read this.',
  'message.blank': 'The questions came back without answers, so please read the house rules before you come:', 'message.blank.past': 'The questions came back without answers, so please read the house rules:',
  'message.plans': 'Is one of these true for you? Then just reply here:', 'message.blank.ask': "Is there anything you'd like to ask or arrange first? Just reply here.", 'message.blank.ask.past': "Is there anything you'd like to ask? Just reply here.",
  'message.unasked': 'please read what the house rules say about it:',
  'message.all': "We couldn't ask about everything. Here are all the house rules:",
} as const;
