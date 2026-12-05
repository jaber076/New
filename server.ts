import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import {
  GoogleGenAI,
  LiveServerMessage,
  Modality,
  StartSensitivity,
  EndSensitivity,
  ThinkingLevel,
} from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

// Live API (BidiGenerateContent) requires apiVersion: "v1beta"
const liveAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const SYSTEM_INSTRUCTION =
  'You are Aurelia, a calm, concise personal voice assistant on Android. ' +
  'Always reply naturally in the exact language or mix the user speaks ' +
  '(Bangla, Banglish, English, or Hindi). ' +
  'Keep replies brief—one to two short spoken sentences—with no bullet lists or formatting.';

async function startServer() {
  const app = express();
  app.use(express.json());

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      hasGeminiKey: Boolean(process.env.GEMINI_API_KEY?.trim()),
      model: 'gemini-4-live',
    });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws/live' });

  wss.on('connection', async (clientWs: WebSocket, req) => {
    const url = new URL(req.url ?? '/ws/live', `http://${req.headers.host ?? 'localhost'}`);
    const resumptionHandle = url.searchParams.get('handle') || undefined;

    if (!process.env.GEMINI_API_KEY?.trim()) {
      clientWs.send(
        JSON.stringify({
          type: 'error',
          message: 'GEMINI_API_KEY is not configured in the environment.',
        })
      );
      clientWs.close(1008, 'Missing API key');
      return;
    }

    const sendSafe = (payload: Record<string, unknown>) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    try {
      const session = await liveAi.live.connect({
        model: 'gemini-4-live',
        config: {
          responseModalities: [Modality.AUDIO],
          thinkingConfig: {
            thinkingLevel: ThinkingLevel.MINIMAL,
          },
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: 'Zephyr' },
            },
          },
          systemInstruction: SYSTEM_INSTRUCTION,
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          realtimeInputConfig: {
            automaticActivityDetection: {
              disabled: false,
              startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_HIGH,
              endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_HIGH,
              prefixPaddingMs: 120,
              silenceDurationMs: 400,
            },
          },
          sessionResumption: resumptionHandle ? { handle: resumptionHandle } : {},
        },
        callbacks: {
          onmessage: (message: LiveServerMessage) => {
            if (message.setupComplete) {
              sendSafe({ type: 'setupComplete' });
            }

            if (message.sessionResumptionUpdate?.newHandle) {
              sendSafe({
                type: 'sessionResumptionUpdate',
                handle: message.sessionResumptionUpdate.newHandle,
                resumable: message.sessionResumptionUpdate.resumable ?? true,
              });
            }

            if (message.goAway) {
              sendSafe({
                type: 'goAway',
                timeLeft: message.goAway.timeLeft ?? null,
              });
            }

            const content = message.serverContent;
            if (!content) return;

            if (content.interrupted) {
              sendSafe({ type: 'interrupted' });
            }

            if (content.inputTranscription?.text) {
              sendSafe({
                type: 'inputTranscript',
                text: content.inputTranscription.text,
              });
            }

            if (content.outputTranscription?.text) {
              sendSafe({
                type: 'outputTranscript',
                text: content.outputTranscription.text,
              });
            }

            for (const part of content.modelTurn?.parts ?? []) {
              if (part.inlineData?.data && part.inlineData.mimeType?.startsWith('audio/pcm')) {
                sendSafe({
                  type: 'audio',
                  data: part.inlineData.data,
                });
              }
            }

            if (content.turnComplete) {
              sendSafe({ type: 'turnComplete' });
            }
          },
          onerror: (event) => {
            sendSafe({
              type: 'error',
              message: event?.message || 'Live API upstream error',
            });
          },
          onclose: (event) => {
            sendSafe({
              type: 'closed',
              code: event?.code ?? 1000,
              reason: event?.reason ?? '',
            });
          },
        },
      });

      clientWs.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString()) as {
            type?: string;
            audio?: string;
            text?: string;
          };
          if (msg.type === 'audio' && msg.audio) {
            session.sendRealtimeInput({
              audio: {
                data: msg.audio,
                mimeType: 'audio/pcm;rate=16000',
              },
            });
          } else if (msg.type === 'text' && msg.text?.trim()) {
            session.sendClientContent({
              turns: [{ role: 'user', parts: [{ text: msg.text.trim() }] }],
              turnComplete: true,
            });
          }
        } catch (err) {
          sendSafe({
            type: 'error',
            message: err instanceof Error ? err.message : 'Invalid client message',
          });
        }
      });

      clientWs.on('close', () => {
        try {
          session.close();
        } catch {
          // Session already closed
        }
      });
    } catch (err) {
      sendSafe({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to connect to Gemini Live API',
      });
      clientWs.close(1011, 'Upstream connect failed');
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Aurelia Voice Core server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
