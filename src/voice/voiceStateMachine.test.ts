import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createInitialVoiceState,
  reduceVoiceState,
  VOICE_CONSTANTS,
} from './voiceStateMachine';
import {
  base64ToPcm16,
  computeFloatRms,
  downsampleTo16k,
  float32ToPcm16,
  pcm16ToBase64,
  pcm16ToFloat32,
} from './pcmUtils';

test('noise-only bursts shorter than MIN_VOICED_MS are ignored without entering THINKING', () => {
  let state = reduceVoiceState(createInitialVoiceState(), { type: 'START_SESSION' }).state;
  state = reduceVoiceState(state, { type: 'SETUP_COMPLETE' }).state;

  // 4 frames (80 ms) of loud transient click — well below 240 ms minimum voiced speech
  let now = 1000;
  for (let i = 0; i < 4; i++) {
    const res = reduceVoiceState(state, { type: 'MIC_FRAME', rms: 0.08, nowMs: now });
    assert.equal(res.shouldSendAudio, false);
    state = res.state;
    now += VOICE_CONSTANTS.FRAME_MS;
  }

  // Silence returns
  const afterClick = reduceVoiceState(state, { type: 'MIC_FRAME', rms: 0.005, nowMs: now });
  assert.equal(afterClick.state.assistantState, 'LISTENING');
  assert.equal(afterClick.state.debug.ignoredNoiseBursts, 1);
  assert.equal(afterClick.state.debug.lastEvent, 'noiseIgnored');
  assert.equal(afterClick.shouldStartWatchdog, false);
});

test('valid speech followed by 400ms silence transitions LISTENING -> THINKING -> SPEAKING and computes latency', () => {
  let state = reduceVoiceState(createInitialVoiceState(), { type: 'START_SESSION' }).state;
  state = reduceVoiceState(state, { type: 'SETUP_COMPLETE' }).state;

  let now = 2000;
  // 15 voiced frames (300 ms >= 240 ms min voiced)
  for (let i = 0; i < 15; i++) {
    const res = reduceVoiceState(state, { type: 'MIC_FRAME', rms: 0.09, nowMs: now });
    state = res.state;
    now += VOICE_CONSTANTS.FRAME_MS;
  }
  assert.equal(state.vad.inSpeech, true);
  assert.equal(state.debug.lastEvent, 'vadSpeechStart');

  // 20 silent frames (400 ms = END_OF_SPEECH_SILENCE_MS)
  let speechEndTime = 0;
  let startedWatchdog = false;
  for (let i = 0; i < 20; i++) {
    const res = reduceVoiceState(state, { type: 'MIC_FRAME', rms: 0.004, nowMs: now });
    state = res.state;
    if (res.shouldStartWatchdog) {
      startedWatchdog = true;
      speechEndTime = now;
    }
    now += VOICE_CONSTANTS.FRAME_MS;
  }

  assert.equal(startedWatchdog, true);
  assert.equal(state.assistantState, 'THINKING');
  assert.equal(state.debug.lastEvent, 'vadSpeechEnd');

  // First audio chunk arrives 320 ms after speech ended
  const firstAudio = reduceVoiceState(state, {
    type: 'AUDIO_CHUNK',
    nowMs: speechEndTime + 320,
  });
  assert.equal(firstAudio.shouldCancelWatchdog, true);
  assert.equal(firstAudio.state.assistantState, 'SPEAKING');
  assert.equal(firstAudio.state.debug.lastLatencyMs, 320);
  assert.equal(firstAudio.state.debug.lastEvent, 'firstAudioChunk');

  // Turn completes -> stays in LISTENING with persistent session open
  const done = reduceVoiceState(firstAudio.state, { type: 'TURN_COMPLETE' });
  assert.equal(done.state.assistantState, 'LISTENING');
  assert.equal(done.state.isSessionActive, true);
  assert.equal(done.state.debug.lastEvent, 'turnComplete');
});

test('local barge-in during SPEAKING flushes playback immediately and switches to LISTENING', () => {
  let state = reduceVoiceState(createInitialVoiceState(), { type: 'START_SESSION' }).state;
  state = reduceVoiceState(state, { type: 'SETUP_COMPLETE' }).state;
  state = reduceVoiceState(state, { type: 'MANUAL_USER_TURN', text: 'Hi', nowMs: 100 }).state;
  state = reduceVoiceState(state, { type: 'AUDIO_CHUNK', nowMs: 350 }).state;
  assert.equal(state.assistantState, 'SPEAKING');

  let flushed = false;
  let now = 500;
  for (let i = 0; i < VOICE_CONSTANTS.BARGE_IN_CONSECUTIVE_FRAMES; i++) {
    const res = reduceVoiceState(state, { type: 'MIC_FRAME', rms: 0.12, nowMs: now });
    state = res.state;
    if (res.shouldFlushPlayback) flushed = true;
    now += VOICE_CONSTANTS.FRAME_MS;
  }

  assert.equal(flushed, true);
  assert.equal(state.assistantState, 'LISTENING');
  assert.equal(state.debug.lastEvent, 'bargeIn');
  assert.equal(state.debug.bargeInCount, 1);
});

test('8-second thinking watchdog recovers stuck THINKING turn back to LISTENING', () => {
  let state = reduceVoiceState(createInitialVoiceState(), { type: 'START_SESSION' }).state;
  state = reduceVoiceState(state, { type: 'SETUP_COMPLETE' }).state;
  state = reduceVoiceState(state, { type: 'MANUAL_USER_TURN', text: 'Test', nowMs: 1000 }).state;
  assert.equal(state.assistantState, 'THINKING');

  const recovered = reduceVoiceState(state, { type: 'THINKING_WATCHDOG_TIMEOUT' });
  assert.equal(recovered.state.assistantState, 'LISTENING');
  assert.equal(recovered.state.debug.lastEvent, 'thinkingWatchdogTimeout');
});

test('session resumption handle persists across GoAway and network changes', () => {
  let state = reduceVoiceState(createInitialVoiceState(), { type: 'START_SESSION' }).state;
  state = reduceVoiceState(state, {
    type: 'SESSION_RESUMPTION_UPDATE',
    handle: 'resump_token_abc',
    resumable: true,
  }).state;

  const goAway = reduceVoiceState(state, { type: 'GO_AWAY' });
  assert.equal(goAway.shouldReconnect, true);
  assert.equal(goAway.state.debug.resumptionHandle, 'resump_token_abc');
  assert.equal(goAway.state.debug.reconnectCount, 1);

  const netChange = reduceVoiceState(goAway.state, { type: 'NETWORK_CHANGED' });
  assert.equal(netChange.shouldReconnect, true);
  assert.equal(netChange.state.debug.lastEvent, 'networkChanged');
  assert.equal(netChange.state.debug.reconnectCount, 2);
});

test('PCM16 base64 roundtrip and downsampling preserve signal integrity', () => {
  const input = new Float32Array([0, 0.5, -0.5, 0.25, -0.25]);
  const pcm = float32ToPcm16(input);
  const b64 = pcm16ToBase64(pcm);
  const decoded = base64ToPcm16(b64);
  const floats = pcm16ToFloat32(decoded);

  assert.equal(floats.length, input.length);
  for (let i = 0; i < input.length; i++) {
    assert.ok(Math.abs(floats[i] - input[i]) < 0.001);
  }

  assert.ok(computeFloatRms(new Float32Array([0.5, -0.5, 0.5, -0.5])) > 0.49);
  const downsampled = downsampleTo16k(new Float32Array(480), 48000);
  assert.equal(downsampled.length, 160);
});
