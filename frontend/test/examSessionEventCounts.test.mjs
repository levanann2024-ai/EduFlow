import test from 'node:test';
import assert from 'node:assert/strict';
import { countStudentTabSwitches } from '../src/pages/teacher/examSessionEventCounts.ts';

test('counts tab switches from behavior logs and browser events only', () => {
  assert.equal(countStudentTabSwitches({
    behaviorLogs: [
      { eventType: 'tab_hidden' },
      { eventType: 'face_missing' },
      { eventType: 'speech_activity' },
    ],
    events: [
      { label: 'Chuyển sang tab khác' },
      { label: 'Rời khỏi cửa sổ bài thi' },
      { label: 'tab-hidden' },
    ],
  }), 3);
});

test('returns zero for other recorded events', () => {
  assert.equal(countStudentTabSwitches({
    behaviorLogs: [{ eventType: 'face_missing' }],
    events: [{ label: 'Thoát chế độ toàn màn hình' }],
  }), 0);
});
