import test from 'node:test';
import assert from 'node:assert/strict';
import { executeSequence } from './sequenceRunner.ts';

const seq = (step) => ({ id: 'q', name: 'Steal', enabled: true, triggers: [], steps: [{ id: 's1', type: 'moderation', ...step }] });
const redeem = (input) => ({ username: 'Thief', userLogin: 'thief', userInput: input, source: 'channel_points' });

function sinks(stealResult, extra = {}) {
  const calls = { steal: [], chat: [], granted: [], removed: [], moderation: [] };
  return {
    calls,
    sinks: {
      language: 'en',
      stealVip: async (thief, target) => {
        calls.steal.push([thief, target]);
        return stealResult;
      },
      sendChatMessage: async (m) => {
        calls.chat.push(m);
        return true;
      },
      onTimedVipGranted: (login, streams) => calls.granted.push([login, streams]),
      onVipRemoved: (login) => calls.removed.push(login),
      executeModerationAction: async (action, target) => {
        calls.moderation.push([action, target]);
        return { ok: true };
      },
      // a shield must never stop a steal
      isModerationProtected: () => true,
      ...extra,
    },
  };
}

test('steal VIP: the redeemer takes the named viewer\'s VIP, timed when the step says so', async () => {
  const { calls, sinks: s } = sinks({ ok: true, thiefLostMod: false });
  const res = await executeSequence(seq({ moderationAction: 'steal_vip', targetUser: '{input}', vipStreams: 3 }), redeem('@Noura'), s);
  assert.equal(res.ok, true);
  assert.deepEqual(calls.steal, [['thief', 'Noura']]);
  assert.deepEqual(calls.moderation, [], 'no plain moderation call');
  assert.deepEqual(calls.removed, ['Noura'], 'the target loses any stream limit with the VIP');
  assert.deepEqual(calls.granted, [['thief', 3]]);
  assert.deepEqual(calls.chat, ['@Thief stole the VIP from @Noura!']);
});

test('steal VIP without a stream limit forgets an old limit of the thief', async () => {
  const { calls, sinks: s } = sinks({ ok: true });
  await executeSequence(seq({ moderationAction: 'steal_vip', targetUser: '{input}' }), redeem('noura'), s);
  assert.deepEqual(calls.granted, []);
  assert.deepEqual(calls.removed, ['noura', 'thief']);
});

test('steal VIP from someone who is not a VIP says so and stops', async () => {
  const { calls, sinks: s } = sinks({ ok: false, error: 'TARGET_NOT_VIP' });
  const res = await executeSequence(
    seq({ moderationAction: 'steal_vip', targetUser: '{input}', stealVipNotVipMessage: 'لا يا {username}، {target} مو VIP' }),
    redeem('khalid'),
    s,
  );
  assert.equal(res.ok, false);
  assert.deepEqual(calls.chat, ['لا يا Thief، khalid مو VIP']);
  assert.deepEqual(calls.granted, []);
  assert.deepEqual(calls.removed, []);
});

test('steal VIP with no name typed is refused before Twitch is asked', async () => {
  const { calls, sinks: s } = sinks({ ok: true });
  const res = await executeSequence(seq({ moderationAction: 'steal_vip', targetUser: '{input}' }), redeem(''), s);
  assert.equal(res.ok, false);
  assert.deepEqual(calls.steal, []);
});

test('VIP step with a stream limit records it; Remove VIP forgets it', async () => {
  const { calls, sinks: s } = sinks({ ok: true });
  await executeSequence(seq({ moderationAction: 'vip', targetUser: '{username}', vipStreams: 3 }), redeem(''), s);
  assert.deepEqual(calls.moderation, [['vip', 'Thief']]);
  assert.deepEqual(calls.granted, [['Thief', 3]]);
  await executeSequence(seq({ moderationAction: 'vip', targetUser: '{username}' }), redeem(''), s);
  assert.equal(calls.granted.length, 1, 'no limit, nothing recorded');
  await executeSequence(seq({ moderationAction: 'unvip', targetUser: '{input}' }), redeem('@noura'), s);
  assert.deepEqual(calls.removed, ['noura']);
});
