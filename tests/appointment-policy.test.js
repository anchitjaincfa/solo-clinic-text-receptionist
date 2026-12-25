'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  sendEligibility, parseReply, matchReply,
  rescheduleEligibility, filterAvailableSlots
} = require('../lib/appointment-policy');

const base = {
  phone: '+14155550123',
  optedInAt: '2026-01-01T00:00:00Z',
  appointmentStart: '2026-03-08T20:00:00Z',
  now: '2026-03-07T21:00:00Z',
  timeZone: 'America/Los_Angeles'
};

test('reminder sends only inside lead window with recorded consent', () => {
  assert.deepEqual(sendEligibility(base), { eligible: true, reason: 'ready' });
  assert.equal(sendEligibility({ ...base, optedInAt: null }).reason, 'no_consent');
  assert.equal(sendEligibility({ ...base, optedOutAt: '2026-03-07T00:00:00Z' }).reason, 'opted_out');
  assert.equal(sendEligibility({ ...base, alreadySent: true }).reason, 'already_sent');
  assert.equal(sendEligibility({ ...base, now: '2026-03-06T21:00:00Z' }).reason, 'too_early');
  assert.equal(sendEligibility({ ...base, status: 'cancelled' }).reason, 'not_scheduled');
  assert.equal(sendEligibility({ ...base, timeZone: undefined }).reason, 'missing_time_zone');
  assert.throws(() => sendEligibility({ ...base, reminderLeadHours: NaN }), RangeError);
});

test('send hours use clinic local time across DST boundaries', () => {
  assert.equal(sendEligibility({ ...base, now: '2026-03-08T14:59:00Z' }).reason, 'outside_send_hours');
  assert.equal(sendEligibility({ ...base, now: '2026-03-08T15:00:00Z' }).reason, 'ready');
  assert.throws(() => sendEligibility({ ...base, timeZone: 'Invalid/Zone' }), RangeError);
});

test('reply parser recognizes control words before scheduling intent', () => {
  assert.equal(parseReply(' STOP '), 'opt_out');
  assert.equal(parseReply('Stop!'), 'opt_out');
  assert.equal(parseReply('stop texting me'), 'opt_out');
  assert.equal(parseReply('Please do not text me'), 'opt_out');
  for (const text of ['OPT OUT', 'opt-out', 'STOP ALL', 'please stop',
    'Please stop texting me', 'STOP, thanks', 'unsubscribe me',
    'stop these messages', 'no more texts', 'dont text me',
    "Don't send me any more texts", 'Please do not send me messages',
    'Stop reminding me', 'Stop the reminders']) {
    assert.equal(parseReply(text), 'opt_out', text);
  }
  assert.equal(parseReply('I need to cancel my appointment'), 'cancel_request');
  assert.equal(parseReply('CANCEL'), 'opt_out');
  assert.equal(parseReply('YES'), 'confirm');
  assert.equal(parseReply('Yes!'), 'confirm');
  assert.equal(parseReply('Can we move to Friday?'), 'reschedule');
  assert.equal(parseReply('I can’t make it'), 'reschedule');
  assert.equal(parseReply('HELP'), 'help');
  assert.equal(parseReply('The address?'), 'unknown');
});

const reminder = {
  id: 'r1', appointmentId: 'a1', from: '+14155550000',
  to: '+14155550123', sentAt: '2026-03-07T20:00:00Z',
  expiresAt: '2026-03-08T20:00:00Z'
};

test('inbound reply matches one active reminder for exact phone pair', () => {
  const args = { from: reminder.to, to: reminder.from, receivedAt: '2026-03-07T21:00:00Z', reminders: [reminder] };
  assert.deepEqual(matchReply(args), { status: 'matched', appointmentId: 'a1', reminderId: 'r1' });
  assert.equal(matchReply({ ...args, from: '+14155550999' }).status, 'unmatched');
  assert.equal(matchReply({ ...args, receivedAt: reminder.expiresAt }).status, 'unmatched');
  assert.equal(matchReply({ ...args, reminders: [{ ...reminder, consumedAt: '2026-03-07T20:30:00Z' }] }).status, 'unmatched');
  assert.equal(matchReply({ ...args, reminders: [reminder, { ...reminder, id: 'r2' }] }).status, 'ambiguous');
});

test('reschedule cutoff is inclusive and rejects inactive visits', () => {
  const args = { appointmentStart: '2026-03-08T20:00:00Z', now: '2026-03-08T15:59:59Z' };
  assert.equal(rescheduleEligibility(args).eligible, true);
  assert.equal(rescheduleEligibility({ ...args, now: '2026-03-08T16:00:00Z' }).reason, 'cutoff_passed');
  assert.equal(rescheduleEligibility({ ...args, status: 'cancelled' }).reason, 'not_active');
});

test('available slots exclude buffered conflicts and honor offsets', () => {
  const slots = [
    { start: '2026-03-08T09:00:00-07:00', end: '2026-03-08T09:30:00-07:00' },
    { start: '2026-03-08T10:00:00-07:00', end: '2026-03-08T11:00:00-07:00' },
    { start: '2026-03-08T11:30:00-07:00', end: '2026-03-08T12:00:00-07:00' }
  ];
  const busy = [{ start: '2026-03-08T17:00:00Z', end: '2026-03-08T18:00:00Z' }];
  const result = filterAvailableSlots({
    slots, busy, now: '2026-03-08T14:00:00Z',
    durationMinutes: 30, bufferMinutes: 15
  });
  assert.deepEqual(result, [slots[0], slots[2]]);
  assert.deepEqual(filterAvailableSlots({
    slots: [slots[0]], busy: [{ start: '2026-03-08T16:00:00Z', end: '2026-03-08T16:00:00Z' }],
    now: '2026-03-08T14:00:00Z', durationMinutes: 30
  }), [slots[0]]);
});

test('available slots respect notice, horizon, and duration', () => {
  const slots = [
    { start: '2026-01-01T10:00:00Z', end: '2026-01-01T10:30:00Z' },
    { start: '2026-01-01T11:00:00Z', end: '2026-01-01T11:30:00Z' },
    { start: '2026-02-02T11:00:00Z', end: '2026-02-02T11:30:00Z' }
  ];
  assert.deepEqual(filterAvailableSlots({
    slots, now: '2026-01-01T10:00:00Z',
    durationMinutes: 30, minimumNoticeMinutes: 60, horizonDays: 30
  }), [slots[1]]);
});

test('reject naive timestamps to avoid ambiguous calendar math', () => {
  assert.throws(() => rescheduleEligibility({ appointmentStart: '2026-03-08T20:00:00', now: '2026-03-08T10:00:00Z' }), RangeError);
  assert.throws(() => rescheduleEligibility({ appointmentStart: '2026-02-30T20:00:00Z', now: '2026-02-28T10:00:00Z' }), RangeError);
});
