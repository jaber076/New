import { useCallback, useEffect, useRef, useState } from 'react';
import {
  base64ToPcm16,
  computeFloatRms,
  downsampleTo16k,
  float32ToPcm16,
  pcm16ToBase64,
  pcm16ToFloat32,
} from './pcmUtils';
import {
  createInitialVoiceState,
  reduceVoiceState,
  VOICE_CONSTANTS,
  type VoiceAction,
  type VoiceMachineState,
} from './voiceStateMachine';

export interface LiveVoiceController {
  state: VoiceMachineState;
  audioLevel: number;
  micAvailable: boolean;
  toggleSession: () => Promise<void>;
  sendTextTurn: (text: string) => void;
  simulateBargeIn: () => void;
  simulateWatchdog: () => void;
  simulateGoAway: () => void;
  clearTranscript: () => void;
}

export function useLiveVoiceSession(): LiveVoiceController {
  const [state, setState] = useState<VoiceMachineState>(createInitialVoiceState);
  const [audioLevel, setAudioLevel] = useState(0);
  const [micAvailable, setMicAvailable] = useState(true);

  const stateRef = useRef<VoiceMachineState>(state);
  const wsRef = useRef<WebSocket | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const nextPlaybackTimeRef = useRef<number>(0);
  const watchdogTimerRef = useRef<number | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const pendingTextQueueRef = useRef<string[]>([]);

  const cancelWatchdog = useCallback(() => {
    if (watchdogTimerRef.current !== null) {
      window.clearTimeout(watchdogTimerRef.current);
      watchdogTimerRef.current = null;
    }
  }, []);

  const flushPlayback = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // Already stopped
      }
    }
    activeSourcesRef.current.clear();
    if (outputCtxRef.current) {
      nextPlaybackTimeRef.current = outputCtxRef.current.currentTime;
    }
  }, []);

  const playPcm24kBase64 = useCallback((base64: string) => {
    if (!outputCtxRef.current) {
      outputCtxRef.current = new AudioContext({ sampleRate: 24000 });
    }
    const ctx = outputCtxRef.current;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }

    const pcm16 = base64ToPcm16(base64);
    const floats = pcm16ToFloat32(pcm16);
    const buffer = ctx.createBuffer(1, floats.length, 24000);
    buffer.copyToChannel(floats, 0);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.01, nextPlaybackTimeRef.current);
    source.start(startAt);
    nextPlaybackTimeRef.current = startAt + buffer.duration;

    activeSourcesRef.current.add(source);
    source.onended = () => {
      activeSourcesRef.current.delete(source);
    };
  }, []);

  const connectSocketRef = useRef<(handle?: string | null) => void>(() => {});

  const dispatch = useCallback(
    (action: VoiceAction) => {
      const result = reduceVoiceState(stateRef.current, action);
      stateRef.current = result.state;
      setState(result.state);

      if (result.shouldFlushPlayback) {
        flushPlayback();
      }
      if (result.shouldCancelWatchdog) {
        cancelWatchdog();
      }
      if (result.shouldStartWatchdog) {
        cancelWatchdog();
        watchdogTimerRef.current = window.setTimeout(() => {
          dispatch({ type: 'THINKING_WATCHDOG_TIMEOUT' });
        }, VOICE_CONSTANTS.THINKING_WATCHDOG_MS);
      }
      if (result.shouldReconnect && stateRef.current.isSessionActive) {
        if (reconnectTimerRef.current !== null) {
          window.clearTimeout(reconnectTimerRef.current);
        }
        reconnectTimerRef.current = window.setTimeout(() => {
          if (stateRef.current.isSessionActive) {
            connectSocketRef.current(stateRef.current.debug.resumptionHandle);
          }
        }, 500);
      }
      return result;
    },
    [cancelWatchdog, flushPlayback]
  );

  const connectSocket = useCallback(
    (resumptionHandle?: string | null) => {
      if (wsRef.current) {
        try {
          wsRef.current.close(1000, 'Reconnecting');
        } catch {
          // Ignore close errors
        }
        wsRef.current = null;
      }

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const query = resumptionHandle ? `?handle=${encodeURIComponent(resumptionHandle)}` : '';
      const ws = new WebSocket(`${protocol}//${window.location.host}/ws/live${query}`);
      wsRef.current = ws;

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data as string) as {
            type: string;
            data?: string;
            text?: string;
            handle?: string;
            resumable?: boolean;
            code?: number;
            message?: string;
          };

          switch (msg.type) {
            case 'setupComplete':
              dispatch({ type: 'SETUP_COMPLETE' });
              // Flush any queued text turn waiting for connection
              while (pendingTextQueueRef.current.length > 0 && ws.readyState === WebSocket.OPEN) {
                const queued = pendingTextQueueRef.current.shift();
                if (queued) {
                  ws.send(JSON.stringify({ type: 'text', text: queued }));
                }
              }
              break;
            case 'audio':
              if (msg.data) {
                dispatch({ type: 'AUDIO_CHUNK', nowMs: performance.now() });
                playPcm24kBase64(msg.data);
              }
              break;
            case 'inputTranscript':
              if (msg.text) dispatch({ type: 'INPUT_TRANSCRIPT', text: msg.text });
              break;
            case 'outputTranscript':
              if (msg.text) dispatch({ type: 'OUTPUT_TRANSCRIPT', text: msg.text });
              break;
            case 'turnComplete':
              dispatch({ type: 'TURN_COMPLETE' });
              break;
            case 'interrupted':
              dispatch({ type: 'SERVER_INTERRUPTED' });
              break;
            case 'sessionResumptionUpdate':
              if (msg.handle) {
                dispatch({
                  type: 'SESSION_RESUMPTION_UPDATE',
                  handle: msg.handle,
                  resumable: Boolean(msg.resumable),
                });
              }
              break;
            case 'goAway':
              dispatch({ type: 'GO_AWAY' });
              break;
            case 'closed':
              if (wsRef.current === ws) wsRef.current = null;
              dispatch({ type: 'SOCKET_CLOSED', code: msg.code ?? 1000 });
              break;
            case 'error':
              dispatch({
                type: 'SOCKET_ERROR',
                message: msg.message || 'Live API error',
              });
              break;
          }
        } catch {
          // Ignore malformed frames
        }
      };

      ws.onerror = () => {
        if (wsRef.current === ws) {
          dispatch({ type: 'SOCKET_ERROR', message: 'WebSocket connection interrupted' });
        }
      };

      ws.onclose = (evt) => {
        if (wsRef.current === ws) {
          wsRef.current = null;
          if (stateRef.current.isSessionActive) {
            dispatch({ type: 'SOCKET_CLOSED', code: evt.code || 1006 });
          }
        }
      };
    },
    [dispatch, playPcm24kBase64]
  );

  connectSocketRef.current = connectSocket;

  const stopAudioCapture = useCallback(() => {
    if (processorRef.current) {
      processorRef.current.disconnect();
      processorRef.current.onaudioprocess = null;
      processorRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    if (inputCtxRef.current) {
      void inputCtxRef.current.close();
      inputCtxRef.current = null;
    }
    setAudioLevel(0);
  }, []);

  const stopSession = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    stopAudioCapture();
    if (wsRef.current) {
      try {
        wsRef.current.close(1000, 'User stopped');
      } catch {
        // Ignore
      }
      wsRef.current = null;
    }
    dispatch({ type: 'STOP_SESSION' });
  }, [dispatch, stopAudioCapture]);

  const startSession = useCallback(async () => {
    dispatch({ type: 'START_SESSION' });
    connectSocket(stateRef.current.debug.resumptionHandle);

    if (!navigator.mediaDevices?.getUserMedia) {
      setMicAvailable(false);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      setMicAvailable(true);
      mediaStreamRef.current = stream;

      const ctx = new AudioContext();
      inputCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      // 1024 samples @ 48kHz ~= 21 ms chunks (mirrors 20-40ms Android AudioRecord chunks)
      const processor = ctx.createScriptProcessor(1024, 1, 1);
      processorRef.current = processor;

      processor.onaudioprocess = (e) => {
        if (!stateRef.current.isSessionActive) return;
        const raw = e.inputBuffer.getChannelData(0);
        const downsampled = downsampleTo16k(raw, ctx.sampleRate);
        const rms = computeFloatRms(downsampled);
        setAudioLevel(Math.min(1, rms * 6));

        const transition = dispatch({
          type: 'MIC_FRAME',
          rms,
          nowMs: performance.now(),
        });

        if (transition.shouldSendAudio && wsRef.current?.readyState === WebSocket.OPEN) {
          const pcm = float32ToPcm16(downsampled);
          wsRef.current.send(
            JSON.stringify({
              type: 'audio',
              audio: pcm16ToBase64(pcm),
            })
          );
        }
      };

      source.connect(processor);
      processor.connect(ctx.destination);
    } catch {
      // Gracefully keep Live session open for typed multilingual turns if mic is denied/absent
      setMicAvailable(false);
    }
  }, [connectSocket, dispatch]);

  const toggleSession = useCallback(async () => {
    if (stateRef.current.isSessionActive) {
      stopSession();
    } else {
      await startSession();
    }
  }, [startSession, stopSession]);

  const sendTextTurn = useCallback(
    (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      if (!stateRef.current.isSessionActive) {
        dispatch({ type: 'START_SESSION' });
        connectSocket(stateRef.current.debug.resumptionHandle);
      }
      dispatch({ type: 'MANUAL_USER_TURN', text: trimmed, nowMs: performance.now() });

      if (wsRef.current?.readyState === WebSocket.OPEN && stateRef.current.debug.isConnected) {
        wsRef.current.send(JSON.stringify({ type: 'text', text: trimmed }));
      } else {
        pendingTextQueueRef.current.push(trimmed);
      }
    },
    [connectSocket, dispatch]
  );

  const simulateBargeIn = useCallback(() => {
    if (!stateRef.current.isSessionActive) return;
    dispatch({ type: 'SERVER_INTERRUPTED' });
  }, [dispatch]);

  const simulateWatchdog = useCallback(() => {
    if (!stateRef.current.isSessionActive) return;
    dispatch({ type: 'THINKING_WATCHDOG_TIMEOUT' });
  }, [dispatch]);

  const simulateGoAway = useCallback(() => {
    if (!stateRef.current.isSessionActive) return;
    dispatch({ type: 'GO_AWAY' });
  }, [dispatch]);

  const clearTranscript = useCallback(() => {
    dispatch({ type: 'CLEAR_TRANSCRIPT' });
  }, [dispatch]);

  // Automatic reconnect on browser network change (mirrors Android ConnectivityManager callback)
  useEffect(() => {
    const handleOnline = () => {
      if (stateRef.current.isSessionActive) {
        dispatch({ type: 'NETWORK_CHANGED' });
      }
    };
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('online', handleOnline);
      stopSession();
    };
  }, [dispatch, stopSession]);

  return {
    state,
    audioLevel,
    micAvailable,
    toggleSession,
    sendTextTurn,
    simulateBargeIn,
    simulateWatchdog,
    simulateGoAway,
    clearTranscript,
  };
}
