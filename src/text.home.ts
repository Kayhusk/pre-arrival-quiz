/** The start page, the staff header, the sign-in and adding a booking. */
export const homeText = {
  'home.tab':'House rules before arrival',
  'home.title':'No surprises at the door',
  'home.text':'Your guests take a short quiz on the house rules before they arrive, and your front desk sees who needs a word.',
  'home.link':'A real guest gets their own link from the front desk.',
  'home.try':'Try it as a guest',
  'home.staff':'For staff',
  'home.open':'On this computer, both staff areas are open without a code.',
  'home.limit':'There are no more sample guests today. Please try again tomorrow, or add a booking at the front desk.',
  'nav.home':'Home', 'nav.desk':'Front desk', 'nav.manager':'Manager',
  'nav.arrivals':'Arrivals', 'nav.book':'Add a booking', 'nav.missed':'Missed rules', 'nav.ai':'Questions',
  'nav.exit':'Sign out', 'nav.pages':'Pages', 'nav.buildings':'Buildings',
  'nav.skip':'Skip to content', 'nav.back':'Back to start', 'nav.local':'Open without a code on this computer',
  'door.desk':'Front desk', 'door.manager':'Manager',
  // The role inside a sentence.
  'door.role.desk':'front desk', 'door.role.manager':'manager',
  'door.code':'Code for the {role}', 'door.hint':"You'll find it in your email.", 'door.button':'Sign in',
  'door.error':"That isn't the code for the {role}. Please copy it again from your email.",
  'door.closed':'Nobody can sign in here right now. Please ask the person who sent you the link.',
  'door.missing':"This page doesn't exist.", 'door.api':'Sign in with the correct staff code.',
  'try.title':'Add a booking at {building}',
  'try.name':'Made-up name', 'try.date':'Arrival date', 'try.submit':'Add booking',
  'try.days':'From today to {day}.', 'try.problem.date':"That day doesn't work. Pick one from today to {day}.",
  'try.problem.name':'Please type a made-up name, up to {max} characters.',
  // After adding: the message stands ready, the clerk sends it.
  'try.ready':'{name}, arriving {day}, is on your list', 'try.url':'Send them this message',
  'try.copy':'Copy message', 'try.copied':'Copied', 'try.failed':"Copying didn't work. The message is selected, so you can copy it by hand.", 'try.back':'See all arrivals',
} as const;
