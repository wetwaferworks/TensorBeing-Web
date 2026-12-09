/* Tensor Beings, Crew C (Knowledge and Nourishment): the procedural
 * knowledge generator (directive section 8).
 *
 * Deterministic, seeded, local exercises: no network, no model. The
 * house RNG is mulberry32, the same generator app.js uses for its
 * tie-breaks and the easel painter uses for its pictures, so a seed
 * recorded in the experiment log replays byte-identically.
 *
 * Answer sealing: every exercise carries its expected answer in a
 * module-private WeakMap keyed by the exercise object itself. The
 * public face of an exercise (its own enumerable fields, and so its
 * JSON form) contains no answer and no path to one. Grading goes
 * through checkAnswer(exercise, candidate); the answer is never
 * handed to any inference context. A re-serialized exercise (parsed
 * back from JSON) has no sealed answer and fails closed in grading:
 * checkAnswer returns false and says why through gradeNote().
 *
 * House style note: this file is a plain script, like converter.js
 * and engine.js. It attaches window.TensorProcgen in the browser and
 * module.exports under Node (the smoke batteries load it in a vm).
 */
(function (root) {
  'use strict';

  var GENERATOR_VERSION = 'procgen-1.0.0';

  /* mulberry32, identical arithmetic to app.js rngFromSeed(). */
  function rngFromSeed(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function ri(rng, lo, hi) { return lo + Math.floor(rng() * (hi - lo + 1)); }
  function pick(rng, arr) { return arr[Math.floor(rng() * arr.length)]; }

  var sealedAnswers = new WeakMap();

  function makeExercise(category, seed, difficulty, statement, validationMethod, answer, extra) {
    var ex = {
      exercise_id: 'ex-' + category + '-' + (seed >>> 0).toString(16) + '-d' + difficulty,
      category: category,
      generator_version: GENERATOR_VERSION,
      seed: seed >>> 0,
      difficulty: difficulty,
      problem_statement: statement,
      validation_method: validationMethod,
      answer_sealed: true
    };
    if (extra) Object.keys(extra).forEach(function (k) { ex[k] = extra[k]; });
    sealedAnswers.set(ex, answer);
    return Object.freeze(ex);
  }

  var GEN = {
    arithmetic: function (rng, d) {
      var a = ri(rng, 2, 9 + d * 11), b = ri(rng, 2, 9 + d * 7);
      var op = pick(rng, ['+', '-', '*']);
      var ans = op === '+' ? a + b : op === '-' ? a - b : a * b;
      if (op === '-' && ans < 0) { var t = a; a = b; b = t; ans = a - b; }
      return { statement: 'Compute: ' + a + ' ' + op + ' ' + b + ' = ?', answer: String(ans) };
    },
    algebra: function (rng, d) {
      var x = ri(rng, 2, 12 + d * 3), c = ri(rng, 2, 9), m = ri(rng, 2, 5 + d);
      return { statement: 'Solve for x: ' + m + 'x + ' + c + ' = ' + (m * x + c), answer: String(x) };
    },
    geometry: function (rng, d) {
      var kind = pick(rng, ['rectangle', 'triangle', 'square']);
      if (kind === 'square') {
        var s = ri(rng, 3, 9 + d * 4);
        return { statement: 'A square has side ' + s + '. What is its area?', answer: String(s * s) };
      }
      var w = ri(rng, 3, 12 + d * 4), h = ri(rng, 3, 12 + d * 4);
      if (kind === 'rectangle') {
        return { statement: 'A rectangle is ' + w + ' by ' + h + '. What is its area?', answer: String(w * h) };
      }
      if ((w * h) % 2) w += 1;
      return { statement: 'A triangle has base ' + w + ' and height ' + h + '. What is its area?', answer: String(w * h / 2) };
    },
    logic: function (rng, d) {
      var name = pick(rng, ['Ada', 'Bex', 'Cy', 'Dee']);
      var thing = pick(rng, ['marbles', 'books', 'keys', 'shells']);
      var total = ri(rng, 5, 20 + d * 5), given = ri(rng, 1, total - 1);
      return {
        statement: 'All of ' + name + "'s " + thing + ' are in one box. ' + name + ' takes out '
          + given + ' and the box then holds ' + (total - given) + '. True or false: the box started with '
          + total + ' ' + thing + '.',
        answer: 'true'
      };
    },
    pattern: function (rng, d) {
      var start = ri(rng, 1, 9), step = ri(rng, 2, 4 + d * 2);
      var seq = [0, 1, 2, 3].map(function (i) { return start + step * i; });
      return {
        statement: 'What comes next in the pattern: ' + seq.join(', ') + ', ?',
        answer: String(start + step * 4)
      };
    },
    sequence: function (rng, d) {
      var a = ri(rng, 1, 6), b = ri(rng, 1, 6);
      var seq = [a, b];
      while (seq.length < 5) seq.push(seq[seq.length - 1] + seq[seq.length - 2]);
      return {
        statement: 'Each term after the first two is the sum of the two before it. '
          + 'Predict the next term: ' + seq.join(', ') + ', ?',
        answer: String(seq[4] + seq[3])
      };
    },
    'cross-domain': function (rng, d) {
      var pairs = [
        { a: 'a recipe that doubles', b: 'a rectangle whose sides both double', q: 'If a recipe doubles every ingredient and a rectangle doubles both sides, which quantity grows by a factor of four?', ans: 'the rectangle area' },
        { a: 'a song in 3/4 time', b: 'a triangle', q: 'A song in 3/4 time accents one beat in three; a triangle has three sides. How many accents fall in 12 beats?', ans: '4' },
        { a: 'a bookshelf sorted by height', b: 'a number line', q: 'Books stand sorted by height, shortest first, like points rising on a number line. If 5 books stand and a 6th, taller than all, is added at the end, how many books are now to the left of the tallest?', ans: '5' }
      ];
      var p = pick(rng, pairs);
      return {
        statement: 'Cross-domain association (' + p.a + ' / ' + p.b + '): ' + p.q,
        answer: p.ans
      };
    },
    spatial: function (rng, d) {
      var n = ri(rng, 2, 4 + d);
      return {
        statement: 'A row of ' + n + ' chairs faces north. You sit in the last chair and turn 180 degrees. '
          + 'How many chairs are now in front of you?',
        answer: String(n - 1)
      };
    },
    symbol: function (rng, d) {
      var a = ri(rng, 2, 9), b = ri(rng, 2, 9);
      return {
        statement: 'Let the symbol @ stand for "add the two neighbours and double the result". Compute: ' + a + ' @ ' + b,
        answer: String((a + b) * 2)
      };
    }
  };

  var CATEGORIES = Object.keys(GEN);

  /* generate(category, seed, difficulty 1..3): same inputs, same
   * exercise, byte-identical JSON, every time. */
  function generate(category, seed, difficulty) {
    if (!GEN[category]) throw new Error('procgen: unknown category "' + category + '"');
    var d = Math.max(1, Math.min(3, difficulty | 0 || 1));
    var rng = rngFromSeed((seed >>> 0) ^ (d * 0x9E3779B9));
    var g = GEN[category](rng, d);
    return makeExercise(category, seed, d, g.statement, 'exact-match-normalized', g.answer);
  }

  /* One exercise per supported category from a single seed: the
   * interleaved set the pantry stocks as vegetables, coffee and eggs. */
  function generateSet(seed, difficulty) {
    return CATEGORIES.map(function (c, i) { return generate(c, (seed >>> 0) + i * 7919, difficulty); });
  }

  function normalizeAnswer(v) {
    return String(v == null ? '' : v).trim().toLowerCase().replace(/\s+/g, ' ');
  }
  function gradeNote(exercise) {
    if (!exercise || typeof exercise !== 'object') return 'no exercise';
    if (!sealedAnswers.has(exercise)) return 'answer unavailable: this exercise object carries no sealed answer (it may have been re-serialized); grading fails closed';
    return 'sealed answer present; grade with checkAnswer';
  }
  function checkAnswer(exercise, candidate) {
    if (!exercise || !sealedAnswers.has(exercise)) return false;
    return normalizeAnswer(sealedAnswers.get(exercise)) === normalizeAnswer(candidate);
  }
  /* Test-only introspection is deliberately absent: nothing outside
   * this module can read a sealed answer. */

  var api = {
    GENERATOR_VERSION: GENERATOR_VERSION,
    CATEGORIES: CATEGORIES.slice(),
    rngFromSeed: rngFromSeed,
    generate: generate,
    generateSet: generateSet,
    checkAnswer: checkAnswer,
    gradeNote: gradeNote
  };
  root.TensorProcgen = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
