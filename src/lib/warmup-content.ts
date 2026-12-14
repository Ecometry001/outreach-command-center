// Natural-looking messages that connected inboxes send each other during warm-up.
const pick = <T,>(items: readonly T[]) => items[Math.floor(Math.random() * items.length)]!;

const SUBJECTS = [
  'Quick question', 'Catching up', 'Notes from today', 'Plans for next week', 'Following up', 'Thoughts on the draft',
  'Coffee sometime?', 'Weekend plans', 'That article you mentioned', 'Small update', 'Can you check this?', 'Meeting recap',
  'Idea for the project', 'Thank you!', 'Schedule for Thursday', 'Re-thinking the plan', 'Book recommendation', 'Lunch tomorrow?',
] as const;
const OPENERS = ['Hi {name},', 'Hey {name},', 'Hello {name},', 'Good morning {name},', 'Hi there,'] as const;
const LINES = [
  'I hope your week is going well.', 'Just wanted to check in on how things are going on your side.',
  'I went through the notes from our last chat and they look good to me.', 'Do you have some time later this week to talk it through?',
  'I think we can keep the timeline as it is for now.', 'Let me know what you think when you get a chance.',
  'I found a couple of ideas that might be useful, happy to share more.', 'Thanks again for the help with this, I really appreciate it.',
  'I moved a few things around so Thursday works better.', 'No rush on this, whenever suits you is fine.',
  'I read the article you sent, it was a great read.', 'The first part is done, the rest should be ready soon.',
  'Can you remind me what we decided about the second point?', 'I will send over the updated version by tomorrow.',
  'It would be great to catch up properly soon.', 'Everything looks on track from my side.',
] as const;
const CLOSERS = ['Thanks,', 'Best,', 'Cheers,', 'Talk soon,', 'Regards,', 'Thanks a lot,'] as const;
const REPLIES = [
  'Thanks for this, sounds good to me.', 'Got it, thank you! I will take a look today.', 'Great, that works for me.',
  'Thanks for the update, appreciate it.', 'Sounds like a plan. Talk soon.', 'Perfect, thanks for letting me know.',
  'Yes, Thursday works. See you then.', 'Thanks! I will get back to you on the details shortly.', 'Good to hear, thanks for checking in.',
] as const;

const firstName = (name: string) => name.trim().split(/\s+/)[0] || 'there';

export function warmupMessage(fromName: string, toName: string) {
  const count = 2 + Math.floor(Math.random() * 2);
  const body = new Set<string>();
  while (body.size < count) body.add(pick(LINES));
  return {
    subject: pick(SUBJECTS),
    body: `${pick(OPENERS).replace('{name}', firstName(toName))}\n\n${[...body].join(' ')}\n\n${pick(CLOSERS)}\n${firstName(fromName)}`,
  };
}

export function warmupReply(fromName: string) {
  return `${pick(REPLIES)}\n\n${pick(CLOSERS)}\n${firstName(fromName)}`;
}
