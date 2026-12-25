const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

const source = fs.readFileSync('app.js', 'utf8');

function demo() {
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      id, textContent: '', innerHTML: '', value: '', scrollHeight: 0,
      classList: { add() {}, remove() {}, toggle() { return false; } },
      setAttribute() {}, removeAttribute() {}, addEventListener() {},
      focus() {}, querySelector() { return element('heading'); }
    });
    return elements.get(id);
  }
  const document = {
    getElementById: element,
    querySelectorAll() { return []; },
    querySelector() { return element('sidebar'); },
    addEventListener() {},
    title: ''
  };
  const context = vm.createContext({
    document,
    window: { scrollTo() {}, matchMedia() { return { matches: false }; } },
    setTimeout() { return 1; },
    clearTimeout() {},
    FormData
  });
  vm.runInContext(source, context, { filename: 'app.js' });
  return (expression) => vm.runInContext(expression, context);
}

test('opening an appointment without a seeded conversation creates its own thread', () => {
  const run = demo();
  assert.equal(run('thread(4).id'), 4);
  assert.equal(run('thread(5).id'), 5);
  assert.match(run('thread(4).messages[0].text'), /Mia/);
  assert.notEqual(run('thread(4)'), run('thread(5)'));
});

test('slot offers remain tied to the client and YES does not accept an old time', () => {
  const run = demo();
  run("activeThread=2; simulateReply('Friday')");
  assert.equal(run('thread(2).offeredSlots.length'), 3);
  run("activeThread=3; simulateReply('YES')");
  assert.equal(run("appointment(3).status"), 'confirmed');
  assert.equal(run('thread(2).offeredSlots.length'), 3);
  run("activeThread=2; simulateReply('YES')");
  assert.equal(run("appointment(2).status"), 'awaiting');
  assert.match(run('thread(2).messages.at(-1).text'), /reply with a number/i);
});

test('a selected demo slot cannot be offered to another client', () => {
  const run = demo();
  run("activeThread=2; simulateReply('Friday'); simulateReply('1')");
  assert.equal(run("appointment(2).status"), 'rescheduled');
  assert.equal(run("appointment(2).time"), '10:00 AM');
  run("activeThread=4; simulateReply('Friday')");
  assert.equal(run("thread(4).offeredSlots.includes('Friday, 10:00 AM')"), false);
});

test('STOP preserves appointment status and repeated STOP sends no second acknowledgment', () => {
  const run = demo();
  run("activeThread=1; simulateReply('STOP.')");
  const messageCount = run('thread(1).messages.length');
  assert.equal(run('appointment(1).consent'), false);
  assert.equal(run("appointment(1).status"), 'confirmed');
  run("simulateReply('STOP')");
  assert.equal(run('thread(1).messages.length'), messageCount + 1);
});

test('repeated unclear replies can be handled and the review card quotes the client', () => {
  const run = demo();
  run("activeThread=3; simulateReply('Friday')");
  run("currentView='review'; render()");
  const card = run("document.getElementById('main-content').innerHTML");
  assert.match(card, /“Friday”/);
  assert.doesNotMatch(card, /“Here are open demo times/);
  run("simulateReply('<img src=x>'); simulateReply('maybe')");
  run('markHandled(3)');
  assert.equal(run("appointment(3).status"), 'awaiting');
  assert.equal(run("appointment(3).previousStatus"), undefined);
});

test('a slot taken after an offer is rejected when another client selects it', () => {
  const run = demo();
  run("activeThread=2; simulateReply('Friday'); activeThread=4; simulateReply('Friday')");
  run("activeThread=2; simulateReply('1')");
  run("activeThread=4; simulateReply('1')");
  assert.equal(run("appointment(4).day"), 'Tomorrow');
  assert.equal(run("appointment(4).time"), '10:00 AM');
  assert.equal(run("appointment(4).status"), 'awaiting');
  assert.equal(run("thread(4).offeredSlots"), null);
});
