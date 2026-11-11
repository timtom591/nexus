'use strict';

// A fixed, hand-written, pre-scored example for GET /api/sample-report.
// No providers are called and nothing is counted against any limit.
// Shape: { sample: true, report: Report, transcript: { text, durationSec } } (see docs/contract.md).

const TEXT =
  'I will tell you about my time as treasurer of the university finance society. ' +
  'Three weeks before our flagship careers fair, our biggest sponsor pulled out and left us four thousand pounds short. ' +
  'Um, my job was to keep the fair running without cutting the quality for students. ' +
  'I called every committee member and we split the sponsor list into small groups. ' +
  'I personally wrote to twelve local firms and offered a cheaper bronze package with a stall and a short talk. ' +
  'I also negotiated a lower venue fee by agreeing to a longer booking, which saved six hundred pounds. ' +
  'You know, the hardest part was staying calm when two firms said no on the same day. ' +
  'In the end we raised three thousand eight hundred pounds and the fair went ahead with over two hundred students. ' +
  'Eleven of the firms said they would come back next year. ' +
  'Um, what I took from it is that honest early communication with sponsors matters more than a perfect pitch. ' +
  'Next time I would build a backup plan before a problem appears.';

// 179 words in 78 s is 138 words per minute. Three fillers (um, um, you know) in 1.3 minutes is
// 2.3 per minute, under the allowance of 3. One 3.4 s pause costs one point: 15 - 1 = 14.
const fluency = {
  score: 14,
  maxScore: 15,
  fillerCount: 3,
  fillersPerMin: 2.3,
  longPauses: 1,
  longestPauseSec: 3.4,
  wpm: 138,
  usedFraction: 0.65,
  deductions: [{ reason: '1 pause longer than 3 seconds', points: 1 }],
};

const report = {
  total: 79,
  parts: {
    star: {
      score: 25,
      max: 30,
      situation: {
        score: 5,
        max: 6,
        quote: 'Three weeks before our flagship careers fair, our biggest sponsor pulled out and left us four thousand pounds short.',
        tip: 'Clear problem with a number. Add one short line on why it mattered to you personally.',
      },
      action: {
        score: 10,
        max: 12,
        quote: 'I personally wrote to twelve local firms and offered a cheaper bronze package with a stall and a short talk.',
        tip: 'Specific and in the first person. Say why you chose a cheaper package rather than another route.',
      },
      result: {
        score: 7,
        max: 8,
        quote: 'In the end we raised three thousand eight hundred pounds and the fair went ahead with over two hundred students.',
        tip: 'Good numbers. Say how close this got to the original four thousand pound gap.',
      },
      takeaway: {
        score: 3,
        max: 4,
        quote: 'Next time I would build a backup plan before a problem appears.',
        tip: 'A real lesson. Make it concrete by naming one backup you would set up first.',
      },
    },
    answersQuestion: {
      score: 19,
      max: 25,
      direct: {
        score: 7,
        max: 10,
        quote: 'my job was to keep the fair running without cutting the quality for students.',
        tip: 'The answer to the question only appears after the setup. Open with one sentence that says what you did.',
      },
      onTopic: {
        score: 7,
        max: 8,
        quote: 'I called every committee member and we split the sponsor list into small groups.',
        tip: 'Stayed on the question throughout. Keep every detail tied to the point you are making.',
      },
      complete: {
        score: 5,
        max: 7,
        quote: 'Eleven of the firms said they would come back next year.',
        tip: 'Most parts are covered. Say what you would change, not only what worked.',
      },
    },
    fluency,
    values: {
      score: 11,
      max: 15,
      quote: 'honest early communication with sponsors matters more than a perfect pitch',
      tip: 'This shows integrity and teamwork. Name the company value you are echoing so the link is not left to the listener.',
    },
    role: {
      score: 10,
      max: 15,
      quote: 'I also negotiated a lower venue fee by agreeing to a longer booking, which saved six hundred pounds.',
      tip: 'Negotiation and budget skills are relevant. Tie them to a task you would do in the role.',
    },
  },
  topTwoFixes: [
    'Open with one sentence that answers the question, then tell the story.',
    'Finish by linking the lesson to a specific task in the role and a value the company states.',
  ],
  notes: [],
  strongerVersion:
    'Three weeks before our flagship careers fair, our biggest sponsor pulled out and left us four thousand pounds short. ' +
    'As treasurer, my job was to keep the fair running without cutting the quality for students. ' +
    'I personally wrote to twelve local firms and offered a cheaper bronze package, and I negotiated a lower venue fee, which saved six hundred pounds. ' +
    'We raised three thousand eight hundred pounds and the fair went ahead with over two hundred students. ' +
    'It taught me that honest early communication matters more than a perfect pitch, and in this role I would [say where you would use that].',
  nextQuestion: 'Tell me about a time you had to change your plan at short notice. What did you do first?',
};

report.delivery = require('./scoring/delivery').computeDelivery(TEXT);

const sample = {
  sample: true,
  report,
  transcript: { text: TEXT, durationSec: 78 },
};

module.exports = { sample };
