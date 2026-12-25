'use strict';

// Calendar timestamps must include an offset. Convert once to instants so DST
// transitions and differing calendar time zones cannot affect overlap checks.
function instant(value, field) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(value)) {
    throw new RangeError(field + ' must be an ISO timestamp with a time zone offset');
  }
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  const calendarDate = new Date(Date.UTC(year, month - 1, day));
  if (calendarDate.getUTCFullYear() !== year ||
      calendarDate.getUTCMonth() !== month - 1 ||
      calendarDate.getUTCDate() !== day) throw new RangeError(field + ' has an invalid calendar date');
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) throw new RangeError(field + ' is invalid');
  return ms;
}

function localHour(value, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hour: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date(instant(value, 'timestamp')));
  return Number(parts.find(part => part.type === 'hour').value);
}

function sendEligibility({
  phone, optedInAt, optedOutAt, appointmentStart, now,
  status = 'scheduled', alreadySent = false, timeZone,
  reminderLeadHours = 24, sendHours = [8, 20]
}) {
  if (typeof phone !== 'string' || !/^\+[1-9]\d{6,14}$/.test(phone)) return { eligible: false, reason: 'invalid_phone' };
  if (!optedInAt) return { eligible: false, reason: 'no_consent' };
  const nowMs = instant(now, 'now');
  const optedInMs = instant(optedInAt, 'optedInAt');
  if (optedInMs > nowMs) return { eligible: false, reason: 'no_consent' };
  if (optedOutAt && instant(optedOutAt, 'optedOutAt') >= optedInMs) return { eligible: false, reason: 'opted_out' };
  if (status !== 'scheduled') return { eligible: false, reason: 'not_scheduled' };
  if (alreadySent) return { eligible: false, reason: 'already_sent' };
  if (!timeZone) return { eligible: false, reason: 'missing_time_zone' };
  if (!Number.isFinite(reminderLeadHours) || reminderLeadHours <= 0) throw new RangeError('reminderLeadHours must be positive');
  const remaining = instant(appointmentStart, 'appointmentStart') - nowMs;
  if (remaining <= 0) return { eligible: false, reason: 'appointment_started' };
  if (remaining > reminderLeadHours * 3600000) return { eligible: false, reason: 'too_early' };
  {
    if (!Array.isArray(sendHours) || sendHours.length !== 2 || !sendHours.every(n => Number.isInteger(n) && n >= 0 && n <= 24) || sendHours[0] >= sendHours[1]) {
      throw new RangeError('sendHours must be [startHour, endHour]');
    }
    const hour = localHour(now, timeZone);
    if (hour < sendHours[0] || hour >= sendHours[1]) return { eligible: false, reason: 'outside_send_hours' };
  }
  return { eligible: true, reason: 'ready' };
}

function parseReply(body) {
  const text = String(body || '').trim().toLowerCase().replace(/’/g, "'")
    .replace(/[^\p{L}\p{N}']+/gu, ' ').trim();
  // Revocation takes precedence over any appointment intent. The caller must
  // persist it even when a reminder cannot be matched.
  if (/^(?:please\s+)?(?:stop(?:\s+all)?|unsubscribe|opt\s*out|cancel|end|quit|revoke)(?:\s+(?:please|thanks|thank you))?$/.test(text) ||
      /\b(?:stop|quit)\s+(?:(?:the|these|those|your|all|sending|me|any)\s+)*(?:texts?|texting|messages?|messaging)\b/.test(text) ||
      /\b(?:unsubscribe(?:\s+me)?|opt\s+(?:me\s+)?out|remove\s+me|no\s+more\s+(?:texts|messages))\b/.test(text) ||
      /\b(?:do not|don'?t)\s+(?:text|message|contact)\s+me\b/.test(text) ||
      /\b(?:do not|don'?t)\s+send\s+(?:me\s+)?(?:(?:any|more|these|those|your)\s+)*(?:texts?|messages?|reminders?)\b/.test(text) ||
      /\b(?:stop|quit)\s+(?:(?:the|these|those|your|all|sending|me|any)\s+)*(?:reminders?|reminding\s+me)\b/.test(text)) return 'opt_out';
  if (/\b(?:cancel|call off)\b.{0,30}\b(?:appointment|visit|booking|session)\b/.test(text) ||
      /\b(?:appointment|visit|booking|session)\b.{0,30}\bcancel\b/.test(text)) return 'cancel_request';
  if (/^(help|info)$/.test(text)) return 'help';
  if (/^(yes|y|confirm|confirmed|ok|okay|1)$/.test(text)) return 'confirm';
  if (/\b(reschedul(?:e|ing)|mov(?:e|ing)|change|different (day|time)|another (day|time)|can'?t make|cannot make)\b/.test(text)) return 'reschedule';
  return 'unknown';
}

// Only a single unconsumed reminder for this exact sender/recipient pair may
// own an inbound reply. Ambiguity is escalated rather than updating a guess.
function matchReply({ from, to, receivedAt, reminders }) {
  const at = instant(receivedAt, 'receivedAt');
  const candidates = reminders.filter(reminder =>
    reminder.from === to && reminder.to === from &&
    !reminder.consumedAt &&
    instant(reminder.sentAt, 'sentAt') <= at &&
    at < instant(reminder.expiresAt, 'expiresAt')
  );
  if (candidates.length === 0) return { status: 'unmatched' };
  if (candidates.length > 1) return { status: 'ambiguous' };
  return { status: 'matched', appointmentId: candidates[0].appointmentId, reminderId: candidates[0].id };
}

function rescheduleEligibility({ appointmentStart, now, status = 'scheduled', minimumNoticeHours = 4 }) {
  if (status !== 'scheduled' && status !== 'confirmed') return { eligible: false, reason: 'not_active' };
  if (!Number.isFinite(minimumNoticeHours) || minimumNoticeHours < 0) throw new RangeError('minimumNoticeHours must be nonnegative');
  const remaining = instant(appointmentStart, 'appointmentStart') - instant(now, 'now');
  if (remaining <= minimumNoticeHours * 3600000) return { eligible: false, reason: 'cutoff_passed' };
  return { eligible: true, reason: 'ready' };
}

function filterAvailableSlots({
  slots, busy = [], now, durationMinutes, bufferMinutes = 0,
  minimumNoticeMinutes = 0, horizonDays = 30
}) {
  if (![durationMinutes, bufferMinutes, minimumNoticeMinutes, horizonDays].every(Number.isFinite) ||
      durationMinutes <= 0 || bufferMinutes < 0 || minimumNoticeMinutes < 0 || horizonDays <= 0) {
    throw new RangeError('duration and limits must be valid positive values');
  }
  const nowMs = instant(now, 'now');
  const earliest = nowMs + minimumNoticeMinutes * 60000;
  const latest = nowMs + horizonDays * 86400000;
  const busyIntervals = busy.flatMap(event => {
    const start = instant(event.start, 'busy.start');
    const end = instant(event.end, 'busy.end');
    if (end < start) throw new RangeError('busy end must follow start');
    if (end === start) return [];
    return [[start - bufferMinutes * 60000, end + bufferMinutes * 60000]];
  });
  return slots.filter(slot => {
    const start = instant(slot.start, 'slot.start');
    const end = instant(slot.end, 'slot.end');
    if (end <= start) throw new RangeError('slot end must follow start');
    if (start < earliest || end > latest || end - start < durationMinutes * 60000) return false;
    return busyIntervals.every(([busyStart, busyEnd]) => end <= busyStart || start >= busyEnd);
  });
}

module.exports = { sendEligibility, parseReply, matchReply, rescheduleEligibility, filterAvailableSlots };
