const fs = require('node:fs');
const html = fs.readFileSync('index.html', 'utf8');
const match = html.match(/const DB=(\{[\s\S]*?\}),key=/);
if (!match) throw new Error('Could not locate DB JSON');
const db = JSON.parse(match[1]);
if (!Array.isArray(db.topics) || !db.topics.length) throw new Error('DB.topics must be non-empty');
if (!Array.isArray(db.questions) || !db.questions.length) throw new Error('DB.questions must be non-empty');
const topicNames = new Set(db.topics.map(t => t.name));
if (topicNames.size !== db.topics.length) throw new Error('Topic names must be unique');
const counts = new Map([...topicNames].map(name => [name, 0]));
let failures = 0;
const expectedRevisions = [
  ['酸化マグネシウムを化学式で表すと', 'MgO'],
  ['電力量は何Jか', '135J'],
  ['電流計で回路に流れる電流', '電流計を直列につなぐ'],
  ['距離と時間の関係を表すグラフ', '台車は停止している。']
];
for (const [promptPart, expectedAnswer] of expectedRevisions) {
  const question = db.questions.find(item => String(item.q || '').includes(promptPart));
  const actualAnswer = question?.type === 'fill' ? question.answer : question?.options?.[question.a];
  if (!question || actualAnswer !== expectedAnswer) {
    console.error('Question revision regression: ' + promptPart);
    failures++;
  }
}

const semanticRevisionChecks = [
  ['水温が10℃から30℃に上がったとき', '約32％'],
  ['草刈り前に30匹いたバッタ', '40％'],
  ['水草を明るい場所と暗い場所に置いて観察', '光が当たる条件では、水草の光合成が進み'],
  ['ある区間が時間の経過に対して水平な直線', '台車は停止している。']
];
for (const [promptPart, expectedAnswer] of semanticRevisionChecks) {
  const question = db.questions.find(item => String(item.q || '').includes(promptPart));
  if (!question || !question.options?.[question.a]?.includes(expectedAnswer)) {
    console.error('Semantic overlap revision regression: ' + promptPart);
    failures++;
  }
}
const retiredPrompts = [
  '植物の減少後にバッタとカエルの数が減った記録',
  'この資料から、水草を減らしたことが小動物減少の原因だと断定できない理由'
];
for (const oldPrompt of retiredPrompts) {
  if (db.questions.some(item => String(item.q || '').includes(oldPrompt))) {
    console.error('Retired repeated inference prompt remains: ' + oldPrompt);
    failures++;
  }
}


const targetedDistinctnessChecks = [
  ['容器A〜Cの結果を水温の違いと溶存酸素量の関係として比べるうえで', '水量・測定器・測定時間を同じにしたため'],
  ['これをkm/hで表すといくらか', '18km/h'],
  ['水草の量と小動物の数の関係を調べる実験で', '水草の量以外の条件による影響を抑え']
];
for (const [promptPart, expectedAnswer] of targetedDistinctnessChecks) {
  const question = db.questions.find(item => String(item.q || '').includes(promptPart));
  const actualAnswer = question?.type === 'fill' ? question.answer : question?.options?.[question.a];
  if (!question || !String(actualAnswer || '').includes(expectedAnswer)) {
    console.error('Targeted distinctness regression: ' + promptPart);
    failures++;
  }
}
const retiredSciencePrompts = [
  '10℃の容器Aと30℃の容器Cを比べると',
  '30秒で150m進む人が、同じ速さで50秒走ったとき',
  'この実験から言えることとして最も適切なのはどれか。'
];
for (const oldPrompt of retiredSciencePrompts) {
  if (db.questions.some(item => String(item.q || '').includes(oldPrompt))) {
    console.error('Retired overlapping prompt remains: ' + oldPrompt);
    failures++;
  }
}

const prompts = new Set();
const formats = {choice:0, tf:0, fill:0};
const difficultyCounts = {基礎:0, 標準:0, 応用:0};
const answerPositions = [0,0,0,0];
let passageCount = 0;
for (const [index, q] of db.questions.entries()) {
  const where = 'Question #' + (index + 1);
  if (!q || typeof q !== 'object' || Array.isArray(q)) { console.error(where + ': question must be an object'); failures++; continue; }
  if (!topicNames.has(q.topic)) { console.error(where + ': unknown topic: ' + q.topic); failures++; }
  else counts.set(q.topic, counts.get(q.topic) + 1);
  if (typeof q.q !== 'string' || !q.q.trim()) { console.error(where + ': missing prompt'); failures++; }
  const normalized = String(q.q || '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (prompts.has(normalized)) { console.error(where + ': duplicate prompt: ' + q.q); failures++; }
  prompts.add(normalized);
  if (!Object.hasOwn(difficultyCounts, q.difficulty)) { console.error(where + ': difficulty must be 基礎, 標準, or 応用'); failures++; }
  else difficultyCounts[q.difficulty]++;
  const type = q.type || 'choice';
  if (!Object.hasOwn(formats, type)) { console.error(where + ': unsupported type ' + type); failures++; }
  else formats[type]++;
  if (type === 'choice') {
    if (!Array.isArray(q.options) || q.options.length !== 4 || q.options.some(v => typeof v !== 'string' || !v.trim())) { console.error(where + ': choice must have four options'); failures++; }
    else if (new Set(q.options.map(v => String(v).normalize('NFKC').trim())).size !== q.options.length) { console.error(where + ': choice options must be unique'); failures++; }
    if (!Number.isInteger(q.a) || !Array.isArray(q.options) || q.a < 0 || q.a >= q.options.length) { console.error(where + ': invalid choice answer index'); failures++; }
    else answerPositions[q.a]++;
  } else if (type === 'tf') {
    if (!Array.isArray(q.options) || q.options.length !== 2 || q.options.some(v => typeof v !== 'string' || !v.trim())) { console.error(where + ': true/false must have two options'); failures++; }
    if (![0,1].includes(q.a)) { console.error(where + ': true/false answer must be 0 or 1'); failures++; }
  } else if (type === 'fill') {
    if (typeof q.answer !== 'string' || !q.answer.trim() || !Array.isArray(q.answers) || !q.answers.length) { console.error(where + ': fill needs an answer and accepted answers'); failures++; }
    else if (!q.answers.some(value => String(value).normalize('NFKC').replace(/\\s+/g, '').toLowerCase() === q.answer.normalize('NFKC').replace(/\\s+/g, '').toLowerCase())) { console.error(where + ': canonical fill answer must be included in accepted answers'); failures++; }
  }
  if (q.passage) {
    passageCount++;
    if (typeof q.passage.title !== 'string' || typeof q.passage.text !== 'string' || q.passage.text.trim().length < 100) { console.error(where + ': passage must contain at least 100 characters'); failures++; }
  }
  if (typeof q.ex !== 'string' || !q.ex.trim()) { console.error(where + ': missing explanation'); failures++; }
}
for (const topic of db.topics) {
  const count = counts.get(topic.name) || 0;
  if (count < 2) { console.error('Topic "' + topic.name + '" has only ' + count + ' questions; minimum is 2'); failures++; }
}
if (!formats.tf || !formats.fill) { console.error('Both true/false and fill-in questions are required'); failures++; }
if (Object.values(difficultyCounts).some(count => count < 2)) { console.error('Each difficulty level must have at least two questions: ' + JSON.stringify(difficultyCounts)); failures++; }
if (passageCount < 6) { console.error('At least six passage-linked questions are required'); failures++; }
const nonzero = answerPositions.filter(n => n > 0);
if (nonzero.length < 3 || Math.max(...answerPositions) - Math.min(...answerPositions) > 1) {
  console.error('Correct answer positions are not sufficiently balanced: ' + answerPositions.join(','));
  failures++;
}
console.log('Topics: ' + db.topics.length + '; questions: ' + db.questions.length);
console.log('Formats: ' + JSON.stringify(formats) + '; difficulty: ' + JSON.stringify(difficultyCounts) + '; passage-linked: ' + passageCount);
console.log('Choice answer positions A-D: ' + answerPositions.join(', '));
for (const [name, count] of counts) console.log(' - ' + name + ': ' + count);
if (failures) { console.error('Entrance-bank validation failed with ' + failures + ' issue(s).'); process.exit(1); }
console.log('Entrance-bank structural validation passed.');
