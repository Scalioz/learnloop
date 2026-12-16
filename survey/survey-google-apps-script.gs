/**
 * LearnLoop survey collector (Google Apps Script)
 *
 * What it does
 *  - Saves every survey answer as a new row in the "Responses" tab of this Google Sheet.
 *  - Gives the results page anonymous totals and averages (never names or schools).
 *
 * Setup (one time)
 *  1. Create a new Google Sheet, e.g. "LearnLoop Survey Responses".
 *  2. Extensions → Apps Script. Delete what is there and paste this whole file. Save.
 *  3. Deploy → New deployment → type "Web app".
 *       Execute as: Me      Who has access: Anyone
 *  4. Click Deploy, allow access, and copy the "Web app URL".
 *  5. Put that URL into config.js as window.LEARNLOOP_SURVEY.
 */

const SHEET_NAME = 'Responses';
const MAX_CELL = 2000;

// Question labels (must match survey.html)
const Q = {
  board: 'Your board', grade: 'Your class / grade', device: 'What did you mostly use LearnLoop on?',
  usage: 'How many times have you used LearnLoop?', features: 'Which features did you try?',
  ease: 'Overall, how easy was LearnLoop to use?', easeFirst: 'Making my first study set was easy.',
  easeFind: 'I could find the features I needed without help.', easeLook: 'The app looks clean and is pleasant to use.',
  firstTime: 'How long did it take to make your first study set?',
  useful: 'Overall, how useful was LearnLoop for your studies?',
  saved: 'LearnLoop saved me time compared to making notes by hand.', remember: 'I remembered the chapter better after using LearnLoop.',
  understand: 'LearnLoop helped me understand hard topics.',
  accuracy: "Did you notice any mistakes in the AI's notes or answers?", best: 'Which feature helped you the most?',
  compare: 'Compared to how you normally study, LearnLoop is…',
  nps: 'How likely are you to recommend LearnLoop to a friend?', exam: 'Will you use LearnLoop to prepare for your exams?',
  teacher: 'Should teachers use LearnLoop in class?', improve: 'What is one thing we should improve?',
  wanted: 'Which new features would you like?',
  consent: 'I agree that my answers can be used for this school project. My name will not be shown in the results.'
};

function sheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  return ss.getSheetByName(SHEET_NAME) || ss.insertSheet(SHEET_NAME);
}
function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
function clean_(v) {
  let s = String(v == null ? '' : v).slice(0, MAX_CELL);
  if (/^[=+\-@]/.test(s)) s = "'" + s; // stop spreadsheet formulas
  return s;
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const row = Array.isArray(body.row) ? body.row.slice(0, 80) : null;
    if (!row || !row.length) return out_({ ok: false, error: 'empty' });

    const sh = sheet_();
    let headers = sh.getLastRow() ? sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String) : [];
    if (!headers.length) {
      headers = ['Submitted at'];
      sh.getRange(1, 1).setValue('Submitted at');
    }
    const values = {};
    row.forEach(pair => {
      if (!Array.isArray(pair) || pair.length < 2) return;
      const label = String(pair[0]).slice(0, 200);
      if (!label) return;
      if (headers.indexOf(label) < 0) {
        headers.push(label);
        sh.getRange(1, headers.length).setValue(label);
      }
      values[label] = clean_(pair[1]);
    });
    const line = headers.map(h => h === 'Submitted at' ? new Date() : (values[h] || ''));
    sh.appendRow(line);
    sh.setFrozenRows(1);
    return out_({ ok: true });
  } catch (err) {
    return out_({ ok: false, error: String(err).slice(0, 200) });
  } finally {
    try { lock.releaseLock(); } catch (x) {}
  }
}

function doGet(e) {
  const action = (e && e.parameter && e.parameter.action) || 'summary';
  if (action !== 'summary') return out_({ ok: false, error: 'unknown action' });
  return out_(summary_());
}

function summary_() {
  const sh = sheet_();
  if (sh.getLastRow() < 2) return { ok: true, count: 0 };
  const data = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues();
  const head = data[0].map(String);
  const col = label => head.indexOf(label);
  const rows = data.slice(1).filter(r => col(Q.consent) < 0 || String(r[col(Q.consent)]) === 'Yes');

  const get = (r, label) => { const i = col(label); return i < 0 ? '' : String(r[i] == null ? '' : r[i]).trim(); };
  const num = s => { const m = String(s).match(/^-?\d+(\.\d+)?/); return m ? Number(m[0]) : null; };
  const avg = label => {
    const xs = rows.map(r => num(get(r, label))).filter(x => x !== null);
    return xs.length ? { avg: Math.round(xs.reduce((a, b) => a + b, 0) / xs.length * 100) / 100, n: xs.length } : { avg: null, n: 0 };
  };
  const dist = (label, multi) => {
    const c = {};
    rows.forEach(r => {
      const v = get(r, label); if (!v) return;
      (multi ? v.split(' | ') : [v]).forEach(x => { x = x.trim(); if (x) c[x] = (c[x] || 0) + 1; });
    });
    return c;
  };

  const ratings = {};
  head.forEach(h => { if (h.indexOf('Rating: ') === 0) ratings[h.slice(8)] = avg(h); });

  const npsXs = rows.map(r => num(get(r, Q.nps))).filter(x => x !== null);
  const pro = npsXs.filter(x => x >= 9).length, det = npsXs.filter(x => x <= 6).length;
  const nps = { n: npsXs.length, promoters: pro, passives: npsXs.length - pro - det, detractors: det,
    score: npsXs.length ? Math.round((pro - det) / npsXs.length * 100) : null,
    avg: npsXs.length ? Math.round(npsXs.reduce((a, b) => a + b, 0) / npsXs.length * 10) / 10 : null };

  const improve = rows.map(r => get(r, Q.improve)).filter(Boolean).slice(-30).reverse();

  return {
    ok: true, count: rows.length, updated: new Date().toISOString(),
    board: dist(Q.board), grade: dist(Q.grade), device: dist(Q.device), usage: dist(Q.usage), featuresUsed: dist(Q.features, true),
    ease: avg(Q.ease), easeFirst: avg(Q.easeFirst), easeFind: avg(Q.easeFind), easeLook: avg(Q.easeLook), firstTime: dist(Q.firstTime),
    useful: avg(Q.useful), saved: avg(Q.saved), remember: avg(Q.remember), understand: avg(Q.understand),
    accuracy: dist(Q.accuracy), best: dist(Q.best), compare: dist(Q.compare), ratings: ratings,
    nps: nps, exam: dist(Q.exam), teacher: dist(Q.teacher), wanted: dist(Q.wanted, true), improve: improve
  };
}
