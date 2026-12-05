/**
 * Pure, deterministic state machine mirroring Android's VoiceSessionController & AudioCaptureEngine VAD.
 * Kept completely decoupled from React & Web APIs so it can be unit-tested in milliseconds via node:test.
 */

export type AssistantState = 'IDLE' | 'LISTENING' | 'THINKING' | 'SPEAKING';

export type Speaker = 'user' | 'assistant';

export interface TranscriptEntry {
  id: string;
  speaker: Speaker;
  text: string;
  isFinal: boolean;
}

export interface DebugTelemetry {
  lastLatencyMs: number | null;
  lastEvent: string;
  isConnected: boolean;
  resumptionHandle: string | null;
  reconnectCount: number;
  bargeInCount: number;
  ignoredNoiseBursts: number;
}

export interface VadState {
  noiseFloor: number;
  inSpeech: boolean;
  voicedMs: number;
  silenceMs: number;
  bargeInFrames: number;
}

export interface VoiceMachineState {
  assistantState: AssistantState;
  isSessionActive: boolean;
  speechEndTimestampMs: number | null;
  awaitingFirstAudio: boolean;
  transcript: TranscriptEntry[];
  debug: DebugTelemetry;
  vad: VadState;
  errorMessage: string | null;
}

export const VOICE_CONSTANTS = {
  FRAME_MS: 20,
  END_OF_SPEECH_SILENCE_MS: 400, // 300-500 ms target
  MIN_VOICED_MS: 240, // Ignore brief noise-only bursts
  SPEECH_RMS_FLOOR: 0.026, // ~850 / 32768
  BARGE_IN_RMS_FLOOR: 0.044, // ~1450 / 32768
  BARGE_IN_CONSECUTIVE_FRAMES: 4, // 80 ms sustained speech
  THINKING_WATCHDOG_MS: 8000,
} as const;

export const STATE_LABELS: Record<AssistantState, string> = {
  IDLE: 'Tap to talk',
  LISTENING: 'Listening',
  THINKING: 'Thinking',
  SPEAKING: 'Speaking',
};

export function createInitialVoiceState(): VoiceMachineState {
  return {
    assistantState: 'IDLE',
    isSessionActive: false,
    speechEndTimestampMs: null,
    awaitingFirstAudio: false,
    transcript: [],
    debug: {
      lastLatencyMs: null,
      lastEvent: 'idle',
      isConnected: false,
      resumptionHandle: null,
      reconnectCount: 0,
      bargeInCount: 0,
      ignoredNoiseBursts: 0,
    },
    vad: {
      noiseFloor: 0.01,
      inSpeech: false,
      voicedMs: 0,
      silenceMs: 0,
      bargeInFrames: 0,
    },
    errorMessage: null,
  };
}

export type VoiceAction =
  | { type: 'START_SESSION' }
  | { type: 'STOP_SESSION' }
  | { type: 'SETUP_COMPLETE' }
  | { type: 'MIC_FRAME'; rms: number; nowMs: number }
  | { type: 'MANUAL_USER_TURN'; text: string; nowMs: number }
  | { type: 'INPUT_TRANSCRIPT'; text: string }
  | { type: 'OUTPUT_TRANSCRIPT'; text: string }
  | { type: 'AUDIO_CHUNK'; nowMs: number }
  | { type: 'TURN_COMPLETE' }
  | { type: 'SERVER_INTERRUPTED' }
  | { type: 'THINKING_WATCHDOG_TIMEOUT' }
  | { type: 'SESSION_RESUMPTION_UPDATE'; handle: string; resumable: boolean }
  | { type: 'GO_AWAY' }
  | { type: 'SOCKET_CLOSED'; code: number }
  | { type: 'SOCKET_ERROR'; message: string }
  | { type: 'NETWORK_CHANGED' }
  | { type: 'CLEAR_TRANSCRIPT' };

export interface VoiceTransitionResult {
  state: VoiceMachineState;
  shouldSendAudio: boolean;
  shouldFlushPlayback: boolean;
  shouldStartWatchdog: boolean;
  shouldCancelWatchdog: boolean;
  shouldReconnect: boolean;
}

function appendTranscript(
  entries: TranscriptEntry[],
  speaker: Speaker,
  chunk: string,
  isFinal = false
): TranscriptEntry[] {
  const clean = chunk;
  if (!clean.trim()) return entries;

  const last = entries[entries.length - 1];
  if (last && last.speaker === speaker && !last.isFinal) {
    const next = [...entries];
    const separator =
      last.text.endsWith(' ') || clean.startsWith(' ') || /^[.,!?;:]/.test(clean) ? '' : '';
    next[next.length - 1] = {
      ...last,
      text: (last.text + separator + clean).trimStart(),
      isFinal,
    };
    return next;
  }

  return [
    ...entries,
    {
      id: `${speaker}-${entries.length + 1}-${clean.slice(0, 10)}`,
      speaker,
      text: clean.trim(),
      isFinal,
    },
  ];
}

export function reduceVoiceState(
  state: VoiceMachineState,
  action: VoiceAction
): VoiceTransitionResult {
  const base: Omit<VoiceTransitionResult, 'state'> = {
    shouldSendAudio: false,
    shouldFlushPlayback: false,
    shouldStartWatchdog: false,
    shouldCancelWatchdog: false,
    shouldReconnect: false,
  };

  switch (action.type) {
    case 'START_SESSION':
      return {
        ...base,
        state: {
          ...state,
          isSessionActive: true,
          assistantState: 'LISTENING',
          errorMessage: null,
          speechEndTimestampMs: null,
          awaitingFirstAudio: false,
          vad: {
            ...state.vad,
            inSpeech: false,
            voicedMs: 0,
            silenceMs: 0,
            bargeInFrames: 0,
          },
          debug: {
            ...state.debug,
            lastEvent: 'connecting',
          },
        },
      };

    case 'STOP_SESSION':
      return {
        ...base,
        shouldFlushPlayback: true,
        shouldCancelWatchdog: true,
        state: {
          ...state,
          isSessionActive: false,
          assistantState: 'IDLE',
          speechEndTimestampMs: null,
          awaitingFirstAudio: false,
          vad: {
            ...state.vad,
            inSpeech: false,
            voicedMs: 0,
            silenceMs: 0,
            bargeInFrames: 0,
          },
          debug: {
            ...state.debug,
            isConnected: false,
            lastEvent: 'sessionStopped',
          },
        },
      };

    case 'SETUP_COMPLETE':
      return {
        ...base,
        state: {
          ...state,
          assistantState: state.isSessionActive ? 'LISTENING' : 'IDLE',
          errorMessage: null,
          debug: {
            ...state.debug,
            isConnected: true,
            lastEvent: 'setupComplete',
          },
        },
      };

    case 'MIC_FRAME': {
      if (!state.isSessionActive) {
        return { ...base, state };
      }

      const { rms, nowMs } = action;
      const vad = { ...state.vad };

      // 1. Barge-in detection while assistant is speaking
      if (state.assistantState === 'SPEAKING') {
        const bargeThreshold = Math.max(
          VOICE_CONSTANTS.BARGE_IN_RMS_FLOOR,
          vad.noiseFloor * 3.2
        );
        if (rms >= bargeThreshold) {
          vad.bargeInFrames += 1;
          if (vad.bargeInFrames >= VOICE_CONSTANTS.BARGE_IN_CONSECUTIVE_FRAMES) {
            vad.bargeInFrames = 0;
            vad.inSpeech = true;
            vad.voicedMs = VOICE_CONSTANTS.MIN_VOICED_MS;
            vad.silenceMs = 0;
            return {
              ...base,
              shouldFlushPlayback: true,
              shouldCancelWatchdog: true,
              shouldSendAudio: true,
              state: {
                ...state,
                assistantState: 'LISTENING',
                speechEndTimestampMs: null,
                awaitingFirstAudio: false,
                vad,
                debug: {
                  ...state.debug,
                  lastEvent: 'bargeIn',
                  bargeInCount: state.debug.bargeInCount + 1,
                },
              },
            };
          }
        } else {
          vad.bargeInFrames = 0;
        }
        return { ...base, state: { ...state, vad } };
      }

      vad.bargeInFrames = 0;
      const speechThreshold = Math.max(
        VOICE_CONSTANTS.SPEECH_RMS_FLOOR,
        vad.noiseFloor * 2.4
      );
      const isVoiced = rms >= speechThreshold;

      // 2. Not yet in confirmed speech — gate out noise-only bursts
      if (!vad.inSpeech) {
        if (isVoiced) {
          vad.voicedMs += VOICE_CONSTANTS.FRAME_MS;
          if (vad.voicedMs >= VOICE_CONSTANTS.MIN_VOICED_MS) {
            vad.inSpeech = true;
            vad.silenceMs = 0;
            return {
              ...base,
              shouldSendAudio: true,
              shouldCancelWatchdog: true,
              state: {
                ...state,
                assistantState: 'LISTENING',
                vad,
                debug: {
                  ...state.debug,
                  lastEvent: 'vadSpeechStart',
                },
              },
            };
          }
          return { ...base, state: { ...state, vad } };
        }

        // Brief noise burst ended before MIN_VOICED_MS -> ignore noise-only turn!
        const ignoredBurst = vad.voicedMs > 0 ? 1 : 0;
        vad.voicedMs = 0;
        vad.noiseFloor = vad.noiseFloor * 0.95 + rms * 0.05;
        return {
          ...base,
          state: {
            ...state,
            vad,
            debug:
              ignoredBurst > 0
                ? {
                    ...state.debug,
                    ignoredNoiseBursts: state.debug.ignoredNoiseBursts + 1,
                    lastEvent: 'noiseIgnored',
                  }
                : state.debug,
          },
        };
      }

      // 3. Actively speaking — detect 400ms end-of-speech silence
      if (isVoiced) {
        vad.silenceMs = 0;
        return {
          ...base,
          shouldSendAudio: true,
          state: { ...state, vad },
        };
      }

      vad.silenceMs += VOICE_CONSTANTS.FRAME_MS;
      if (vad.silenceMs >= VOICE_CONSTANTS.END_OF_SPEECH_SILENCE_MS) {
        vad.inSpeech = false;
        vad.voicedMs = 0;
        vad.silenceMs = 0;
        return {
          ...base,
          shouldSendAudio: true,
          shouldStartWatchdog: true,
          state: {
            ...state,
            assistantState: 'THINKING',
            speechEndTimestampMs: nowMs,
            awaitingFirstAudio: true,
            vad,
            debug: {
              ...state.debug,
              lastEvent: 'vadSpeechEnd',
            },
          },
        };
      }

      return {
        ...base,
        shouldSendAudio: true,
        state: { ...state, vad },
      };
    }

    case 'MANUAL_USER_TURN':
      return {
        ...base,
        shouldFlushPlayback: state.assistantState === 'SPEAKING',
        shouldStartWatchdog: true,
        state: {
          ...state,
          isSessionActive: true,
          assistantState: 'THINKING',
          speechEndTimestampMs: action.nowMs,
          awaitingFirstAudio: true,
          transcript: appendTranscript(state.transcript, 'user', action.text, true),
          debug: {
            ...state.debug,
            lastEvent: 'vadSpeechEnd',
          },
        },
      };

    case 'INPUT_TRANSCRIPT':
      return {
        ...base,
        state: {
          ...state,
          transcript: appendTranscript(state.transcript, 'user', action.text, false),
          debug: {
            ...state.debug,
            lastEvent: 'inputTranscript',
          },
        },
      };

    case 'OUTPUT_TRANSCRIPT':
      return {
        ...base,
        shouldCancelWatchdog: true,
        state: {
          ...state,
          transcript: appendTranscript(state.transcript, 'assistant', action.text, false),
          debug: {
            ...state.debug,
            lastEvent: 'outputTranscript',
          },
        },
      };

    case 'AUDIO_CHUNK': {
      if (!state.isSessionActive) return { ...base, state };
      const isFirst = state.awaitingFirstAudio;
      const computedLatency =
        isFirst && state.speechEndTimestampMs !== null
          ? Math.max(0, Math.round(action.nowMs - state.speechEndTimestampMs))
          : state.debug.lastLatencyMs;

      return {
        ...base,
        shouldCancelWatchdog: true,
        state: {
          ...state,
          assistantState: 'SPEAKING',
          awaitingFirstAudio: false,
          speechEndTimestampMs: isFirst ? null : state.speechEndTimestampMs,
          debug: {
            ...state.debug,
            lastLatencyMs: computedLatency,
            lastEvent: isFirst ? 'firstAudioChunk' : 'audioChunk',
          },
        },
      };
    }

    case 'TURN_COMPLETE':
      return {
        ...base,
        shouldCancelWatchdog: true,
        state: {
          ...state,
          assistantState: state.isSessionActive ? 'LISTENING' : 'IDLE',
          awaitingFirstAudio: true,
          transcript: state.transcript.map((entry) => ({ ...entry, isFinal: true })),
          debug: {
            ...state.debug,
            lastEvent: 'turnComplete',
          },
        },
      };

    case 'SERVER_INTERRUPTED':
      return {
        ...base,
        shouldFlushPlayback: true,
        shouldCancelWatchdog: true,
        state: {
          ...state,
          assistantState: state.isSessionActive ? 'LISTENING' : 'IDLE',
          awaitingFirstAudio: true,
          transcript: state.transcript.map((entry) => ({ ...entry, isFinal: true })),
          debug: {
            ...state.debug,
            lastEvent: 'interrupted',
            bargeInCount: state.debug.bargeInCount + 1,
          },
        },
      };

    case 'THINKING_WATCHDOG_TIMEOUT':
      if (!state.isSessionActive || state.assistantState !== 'THINKING') {
        return { ...base, state };
      }
      return {
        ...base,
        shouldCancelWatchdog: true,
        shouldReconnect: !state.debug.isConnected,
        state: {
          ...state,
          assistantState: 'LISTENING',
          speechEndTimestampMs: null,
          awaitingFirstAudio: false,
          debug: {
            ...state.debug,
            lastEvent: 'thinkingWatchdogTimeout',
          },
        },
      };

    case 'SESSION_RESUMPTION_UPDATE':
      return {
        ...base,
        state: {
          ...state,
          debug: {
            ...state.debug,
            resumptionHandle: action.resumable ? action.handle : state.debug.resumptionHandle,
            lastEvent: 'sessionResumptionUpdate',
          },
        },
      };

    case 'GO_AWAY':
      return {
        ...base,
        shouldReconnect: state.isSessionActive,
        state: {
          ...state,
          debug: {
            ...state.debug,
            lastEvent: 'goAway',
            reconnectCount: state.isSessionActive
              ? state.debug.reconnectCount + 1
              : state.debug.reconnectCount,
          },
        },
      };

    case 'NETWORK_CHANGED':
      return {
        ...base,
        shouldReconnect: state.isSessionActive,
        state: {
          ...state,
          debug: {
            ...state.debug,
            lastEvent: 'networkChanged',
            reconnectCount: state.isSessionActive
              ? state.debug.reconnectCount + 1
              : state.debug.reconnectCount,
          },
        },
      };

    case 'SOCKET_CLOSED':
      return {
        ...base,
        shouldReconnect: state.isSessionActive,
        state: {
          ...state,
          debug: {
            ...state.debug,
            isConnected: false,
            lastEvent: `onClose(${action.code})`,
            reconnectCount: state.isSessionActive
              ? state.debug.reconnectCount + 1
              : state.debug.reconnectCount,
          },
        },
      };

    case 'SOCKET_ERROR':
      return {
        ...base,
        shouldCancelWatchdog: true,
        shouldReconnect: state.isSessionActive,
        state: {
          ...state,
          errorMessage: action.message,
          debug: {
            ...state.debug,
            isConnected: false,
            lastEvent: 'onFailure',
          },
        },
      };

    case 'CLEAR_TRANSCRIPT':
      return {
        ...base,
        state: {
          ...state,
          transcript: [],
        },
      };
  }
}
