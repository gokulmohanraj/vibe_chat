const SMART_REPLIES = {
  priya: [
    "Love that idea! Should we pull up the prototype in our next sync?",
    "Just checked the spacing on mobile — feels super crisp now.",
    "Haha yes! Grabbing a coffee first and then jumping into Figma.",
    "Ooh send a screenshot when you can, I'd love to see how it looks!",
    "That works for me. Let's lock the palette and keep it airy.",
    "Totally agreed — subtle animations make a huge difference."
  ],
  maya: [
    "Nice! I'll update the milestone tracker right after lunch.",
    "That sounds really solid. Let me loop in the rest of the team.",
    "Yep, I just pinned the notes in *Studio Vibe* so nobody misses them.",
    "Can we test this on a narrow viewport too? Always catches tiny quirks.",
    "Appreciate the heads-up! Let me know if you want a quick huddle.",
    "Awesome progress — the whole vibe feels super cohesive!"
  ],
  kabir: [
    "Bro the sunrise up there was unreal — you've gotta come next trip!",
    "Sending over the full-res trail shots in a bit.",
    "Count me in for sure! What time are we leaving?",
    "Just wrapped packing. Weather looks clear all weekend.",
    "Haha fair point, chai stop at the viewpoint is mandatory.",
    "Good call — let's drop a poll in the group to finalize."
  ],
  rohan: [
    "Spinning that exact record right now! So good.",
    "Wait I'm adding that track to the weekend playlist immediately.",
    "Let's catch up Saturday evening — vinyl + tacos?",
    "Just finished a 5K along the coast, feeling energized!",
    "For sure, ping me whenever you're free for a quick call.",
    "Solid recommendation as always!"
  ]
};

function pickContextualReply(botUsername, incomingText = '') {
  const lower = String(incomingText).toLowerCase();
  if (lower.includes('hi') || lower.includes('hello') || lower.includes('hey')) {
    const greetings = {
      priya: "Hey! How's your day going?",
      maya: "Hey there! Good to hear from you.",
      kabir: "Hey! What's the plan today?",
      rohan: "Yo! What's the vibe today?"
    };
    return greetings[botUsername] || "Hey! What's up?";
  }
  if (lower.includes('call') || lower.includes('meet') || lower.includes('sync')) {
    return "I'm free in about 10 minutes — feel free to ring me on Vibe Chat anytime!";
  }
  if (lower.includes('thanks') || lower.includes('thank you')) {
    return "Anytime! Happy to help.";
  }
  if (lower.includes('photo') || lower.includes('pic') || lower.includes('image')) {
    return "Looks amazing! Loving the tones in that shot.";
  }
  if (lower.includes('?')) {
    const answers = [
      "Yes, definitely! Let's go with that.",
      "I think that's a great call — let's lock it in.",
      "Give me a quick moment to double-check, sounds good so far!"
    ];
    return answers[Math.floor(Math.random() * answers.length)];
  }
  const pool = SMART_REPLIES[botUsername] || [
    "Sounds great! Let's keep in touch.",
    "Got it, thanks for sharing!"
  ];
  return pool[Math.floor(Math.random() * pool.length)];
}

module.exports = { pickContextualReply };
