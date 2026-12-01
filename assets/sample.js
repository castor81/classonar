// Kitalált szemléltető adatok a dashboard „Mintaadatok” kapcsolójához. Nem kerülnek adatbázisba.
function rng(seed) { let s = seed; return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; }; }

const PROJECTS = [
  { id: 'm1', title: 'Minta: Vezetéselmélet alapjai', group: 'Alapképzés', code: 'MINTA2', size: 48 },
  { id: 'm2', title: 'Minta: Harcászati döntéshozatal', group: 'Tiszti képzés', code: 'MINTA3', size: 24 },
  { id: 'm3', title: 'Minta: Kibervédelmi ismeretek', group: 'Továbbképzés', code: 'MINTA4', size: 36 },
];
const QUIZ = [
  ['m1', 'Melyik nem a vezetési ciklus eleme?', ['Tervezés', 'Szervezés', 'Véletlen', 'Ellenőrzés'], 2, .81],
  ['m2', 'Mi a döntéselőkészítés első lépése?', ['A feladat elemzése', 'A parancs kiadása', 'Az értékelés'], 0, .48],
  ['m3', 'Melyik a legerősebb hitelesítés?', ['Jelszó', 'PIN', 'Többtényezős', 'Biztonsági kérdés'], 2, .9],
  ['m1', 'Hány szintű a delegálás a tananyag szerint?', ['3', '5', '7'], 1, .57],
];

export function sampleAnalytics(days) {
  const r = rng(20261201);
  const span = days > 0 ? days : 120;
  const daily = []; const runs = [];
  const axes = [0, 1, 2].map(() => ({ neg: 0, pos: 0, warn: 0, alert: 0 }));
  const bias = [[.16, .42], [.07, .17], [.12, .06]];
  const per = new Map(PROJECTS.map((p) => [p.id, { ...p, runs: 0, participants: 0, signals: 0, alerts: 0, questions: 0, quizzes: 0, graded: 0, correct: 0 }]));
  const quiz = QUIZ.map(([pid, body]) => ({ title: PROJECTS.find((p) => p.id === pid).title, body, launches: 0, answered: 0, possible: 0, graded: 0, correct: 0 }));
  const T = { projects: PROJECTS.length, usedProjects: 0, runs: 0, participants: 0, signals: 0, alerts: 0, questions: 0, answered: 0, answerSeconds: 0, quizzes: 0, quizAnswers: 0, quizPossible: 0, quizGraded: 0, quizCorrect: 0 };

  // a legfrissebb naptól visszafelé: így a rövidebb és a hosszabb időszak közös napjai azonosak
  for (let i = 0; i < span; i += 1) {
    const date = new Date(Date.now() - i * 86400000);
    const day = date.toISOString().slice(0, 10);
    const d = { day, runs: 0, participants: 0, signals: 0, questions: 0 };
    const n = [0, 6].includes(date.getUTCDay()) || r() < .25 ? 0 : 1 + Math.floor(r() * 2);
    for (let k = 0; k < n; k += 1) {
      const p = PROJECTS[Math.floor(r() * PROJECTS.length)]; const acc = per.get(p.id);
      const participants = Math.round(p.size * (.7 + r() * .35));
      let signals = 0; let alerts = 0;
      axes.forEach((a, ax) => {
        const neg = Math.round(participants * bias[ax][0] * r() * 1.8); const pos = Math.round(participants * bias[ax][1] * r() * 1.8);
        const warn = Math.floor((neg + pos) / (participants * .45) + r() * .6); const alert = warn && r() < .35 ? 1 : 0;
        a.neg += neg; a.pos += pos; a.warn += warn; a.alert += alert; signals += neg + pos; alerts += warn + alert;
      });
      const questions = Math.floor(r() * 6); const answered = Math.max(0, questions - (r() < .25 ? 1 : 0));
      let quizzes = 0;
      QUIZ.forEach(([pid, , , , rate], qi) => {
        if (pid !== p.id || r() < .35) return;
        const got = Math.round(participants * (.65 + r() * .3)); const ok = Math.round(got * Math.min(1, rate * (.85 + r() * .3)));
        const q = quiz[qi]; q.launches += 1; q.answered += got; q.possible += participants; q.graded += got; q.correct += ok;
        quizzes += 1; acc.graded += got; acc.correct += ok;
        T.quizzes += 1; T.quizAnswers += got; T.quizPossible += participants; T.quizGraded += got; T.quizCorrect += ok;
      });
      const started = `${day}T${String(8 + k * 3).padStart(2, '0')}:00:00Z`;
      runs.push({ id: `s${runs.length}`, project: p.id, title: p.title, started, ended: new Date(Date.parse(started) + 45 * 60000).toISOString(), participants, peak: Math.round(participants * .94), signals, alerts, questions, quizzes });
      Object.assign(acc, { runs: acc.runs + 1, participants: acc.participants + participants, signals: acc.signals + signals, alerts: acc.alerts + alerts, questions: acc.questions + questions, quizzes: acc.quizzes + quizzes });
      d.runs += 1; d.participants += participants; d.signals += signals; d.questions += questions;
      T.runs += 1; T.participants += participants; T.signals += signals; T.alerts += alerts; T.questions += questions; T.answered += answered; T.answerSeconds += answered * Math.round(40 + r() * 150);
    }
    daily.unshift(d);
  }
  runs.sort((a, b) => b.started.localeCompare(a.started));
  const used = [...per.values()].filter((p) => p.runs);
  T.usedProjects = used.length;
  return { ok: true, totals: T, daily, axes, projects: used, runs, quizzes: quiz.filter((q) => q.launches) };
}

export function sampleRun(data, id) {
  const run = data.runs.find((x) => x.id === id);
  const r = rng(1000 + Number(id.slice(1)));
  const timeline = Array.from({ length: 45 }, (_, i) => {
    const connected = Math.round(run.peak * Math.min(1, .35 + i / 8) * (.92 + r() * .08));
    const wave = (center, amp) => Math.round(connected * Math.max(0, amp * Math.exp(-(((i - center) / 6) ** 2)) + r() * .06));
    return { t: new Date(Date.parse(run.started) + i * 60000).toISOString(), connected, v: [wave(6, .1), wave(24, .56), wave(35, .08), wave(18, .34), wave(40, .38), wave(12, .08)] };
  });
  // az összegek egyezzenek az órák táblázatában látható értékekkel
  const split = (total, weights) => { let rest = total; return weights.map((w, i) => { const v = i === weights.length - 1 ? rest : Math.min(rest, Math.round(total * w)); rest -= v; return v; }); };
  const s = split(run.signals, [.12, .38, .07, .18, .15, .1]);
  const al = split(run.alerts, [.5, .15, .2, .15]);
  const signals = [0, 1, 2].map((k) => ({ neg: s[k * 2], pos: s[k * 2 + 1], warn: al[k], alert: k === 0 ? al[3] : 0 }));
  const quizzes = QUIZ.filter(([pid]) => pid === run.project).slice(0, run.quizzes).map(([, body, options, correct, rate]) => {
    const answered = Math.round(run.participants * .82); const good = Math.round(answered * rate);
    const counts = options.map((_, i) => (i === correct ? good : Math.floor((answered - good) / (options.length - 1))));
    return { body, options, correct, result: { counts, answered: counts.reduce((a, b) => a + b, 0), participants: run.participants } };
  });
  return { ok: true, title: run.title, started: run.started, ended: run.ended, timeline,
    stats: { participants: run.participants, peak: run.peak, signals, questions: run.questions, answered: run.questions, answer_seconds: run.questions * 75, quizzes } };
}
