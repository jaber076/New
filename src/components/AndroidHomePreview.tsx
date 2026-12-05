import React, { useEffect, useRef, useState } from 'react';
import { Moon, Send, Sun, Trash2, VolumeX } from 'lucide-react';
import { VoiceOrb } from './VoiceOrb';
import type { LiveVoiceController } from '../voice/useLiveVoiceSession';

interface AndroidHomePreviewProps {
  voice: LiveVoiceController;
  isDark: boolean;
  onToggleTheme: () => void;
}

const SAMPLE_PROMPTS: { lang: string; text: string }[] = [
  { lang: 'English', text: 'Hello Aurelia, say a quick hello.' },
  { lang: 'Banglish', text: 'Aurelia, ajke kemon acho?' },
  { lang: 'বাংলা', text: 'আজকের দিনটা কেমন যাবে?' },
  { lang: 'हिन्दी', text: 'नमस्ते, आज क्या हाल है?' },
];

function getTimeGreeting(): string {
  const hour = new Date().getHours();
  if (hour >= 5 && hour <= 11) return 'Good morning.';
  if (hour >= 12 && hour <= 16) return 'Good afternoon.';
  if (hour >= 17 && hour <= 21) return 'Good evening.';
  return 'Good night.';
}

export const AndroidHomePreview: React.FC<AndroidHomePreviewProps> = ({
  voice,
  isDark,
  onToggleTheme,
}) => {
  const { state, audioLevel, micAvailable } = voice;
  const [draft, setDraft] = useState('');
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const greeting = getTimeGreeting();

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [state.transcript]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.trim()) return;
    voice.sendTextTurn(draft);
    setDraft('');
  };

  const latencyText =
    state.debug.lastLatencyMs !== null ? `${state.debug.lastLatencyMs} ms` : '-- ms';

  return (
    <section aria-label="Android Jetpack Compose Home Screen Preview" className="flex flex-col gap-3.5">
      {/* Compose Home Screen Frame */}
      <div className="relative flex min-h-[545px] flex-col justify-between overflow-hidden rounded-[28px] border border-[#E2DFD7] bg-[#F8F7F4] p-5 text-[#0E1726] shadow-sm transition-colors duration-200 dark:border-[#21324D] dark:bg-[#09111E] dark:text-[#F2EFE9]">
        {/* Top Row: Serif Greeting + Light/Dark Toggle */}
        <div className="flex items-center justify-between gap-4">
          <h2 className="font-serif-editorial text-[30px] leading-tight font-medium tracking-tight text-[#0E1726] dark:text-[#F2EFE9]">
            {greeting}
          </h2>
          <div className="flex items-center gap-1">
            {state.transcript.length > 0 && (
              <button
                type="button"
                onClick={voice.clearTranscript}
                aria-label="Clear transcript"
                className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full text-[#556277] transition-colors hover:bg-[#EFEDE7] hover:text-[#0E1726] dark:text-[#96A5BC] dark:hover:bg-[#172742] dark:hover:text-[#F2EFE9]"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
              className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full text-[#556277] transition-colors hover:bg-[#EFEDE7] hover:text-[#0E1726] dark:text-[#96A5BC] dark:hover:bg-[#172742] dark:hover:text-[#F2EFE9]"
            >
              {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {/* Live Two-Way Transcript */}
        <div
          aria-label="Live conversation transcript"
          aria-live="polite"
          className="my-3 flex-1 overflow-y-auto pr-1"
          style={{ maxHeight: '235px' }}
        >
          {state.transcript.length === 0 ? (
            <div className="flex h-full min-h-[160px] flex-col items-center justify-center px-4 text-center">
              <p className="max-w-[26ch] text-sm leading-relaxed text-[#556277] dark:text-[#96A5BC]">
                Speak naturally in Bangla, Banglish, English, or Hindi.
              </p>
              <p className="mt-2 text-xs text-[#556277]/80 dark:text-[#96A5BC]/75">
                {micAvailable
                  ? 'Tap the orb to open a live Gemini audio session.'
                  : 'Microphone unavailable in this browser — use a quick turn below.'}
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {state.transcript.map((entry) => {
                const isUser = entry.speaker === 'user';
                return (
                  <div
                    key={entry.id}
                    className={`flex w-full ${isUser ? 'justify-end' : 'justify-start'}`}
                  >
                    <div
                      className={`max-w-[84%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${
                        isUser
                          ? 'bg-[#EFEDE7] text-[#0E1726] dark:bg-[#172742] dark:text-[#F2EFE9]'
                          : 'border border-[#E2DFD7] bg-white text-[#0E1726] dark:border-[#21324D] dark:bg-[#101C30] dark:text-[#F2EFE9]'
                      }`}
                    >
                      <div
                        className={`mb-0.5 text-[11px] font-medium ${
                          isUser
                            ? 'text-[#556277] dark:text-[#96A5BC]'
                            : 'text-[#B38B1D] dark:text-[#D4AF37]'
                        }`}
                      >
                        {isUser ? 'You' : 'Aurelia'}
                      </div>
                      <p className="whitespace-pre-wrap">{entry.text}</p>
                    </div>
                  </div>
                );
              })}
              <div ref={transcriptEndRef} />
            </div>
          )}
        </div>

        {/* Error Line */}
        {state.errorMessage && (
          <p
            role="alert"
            className="mb-2 text-center text-xs font-medium text-[#B38B1D] dark:text-[#D4AF37]"
          >
            {state.errorMessage}
          </p>
        )}

        {/* Focal Anchor: Round Orb Mic Button + State Label */}
        <div className="flex flex-col items-center py-2">
          <VoiceOrb
            assistantState={state.assistantState}
            audioLevel={audioLevel}
            onClick={() => {
              void voice.toggleSession();
            }}
          />
        </div>

        {/* Compact Debug Overlay (Latency + Last Event) */}
        <div
          data-testid="debug-overlay"
          className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-[#E2DFD7] bg-white/85 px-3.5 py-2 font-mono-code text-[11px] dark:border-[#21324D] dark:bg-[#101C30]/90"
        >
          <span className="whitespace-nowrap text-[#556277] dark:text-[#96A5BC]">
            Latency{' '}
            <strong className="font-medium text-[#0E1726] dark:text-[#F2EFE9]">
              {latencyText}
            </strong>
          </span>
          <span className="truncate text-[#B38B1D] dark:text-[#D4AF37]">
            Event {state.debug.lastEvent}
          </span>
        </div>
      </div>

      {/* Live Turn & Reliability Tester (Companion to Compose Preview) */}
      <div className="rounded-2xl border border-[#E2DFD7] bg-white p-4 dark:border-[#21324D] dark:bg-[#101C30]">
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-[#556277] dark:text-[#96A5BC]">
            Test live multilingual turn
          </span>
          {state.assistantState === 'SPEAKING' && (
            <button
              type="button"
              onClick={voice.simulateBargeIn}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#B38B1D]/40 px-2.5 py-1 text-xs font-medium whitespace-nowrap text-[#B38B1D] transition-colors hover:bg-[#B38B1D]/10 dark:border-[#D4AF37]/40 dark:text-[#D4AF37] dark:hover:bg-[#D4AF37]/10"
            >
              <VolumeX className="h-3.5 w-3.5" />
              Barge-in
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="flex items-center gap-2">
          <label htmlFor="live-turn-input" className="sr-only">
            Send a text turn to Gemini Live
          </label>
          <input
            id="live-turn-input"
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Type in Bangla, Banglish, English, or Hindi..."
            className="h-10 min-w-0 flex-1 rounded-lg border border-[#E2DFD7] bg-[#F8F7F4] px-3 text-sm text-[#0E1726] placeholder:text-[#556277]/75 focus:border-[#B38B1D] focus:outline-none dark:border-[#21324D] dark:bg-[#09111E] dark:text-[#F2EFE9] dark:placeholder:text-[#96A5BC]/70 dark:focus:border-[#D4AF37]"
          />
          <button
            type="submit"
            aria-label="Send turn"
            className="inline-flex h-10 cursor-pointer items-center justify-center rounded-lg bg-[#B38B1D] px-3.5 text-white transition-colors hover:bg-[#9C7817] disabled:opacity-50 dark:bg-[#D4AF37] dark:text-[#09111E] dark:hover:bg-[#E0BE52]"
          >
            <Send className="h-4 w-4" />
          </button>
        </form>

        <div className="mt-3 flex flex-wrap gap-1.5">
          {SAMPLE_PROMPTS.map((sample) => (
            <button
              key={sample.lang}
              type="button"
              onClick={() => voice.sendTextTurn(sample.text)}
              className="cursor-pointer rounded-md border border-[#E2DFD7] bg-[#F8F7F4] px-2.5 py-1 text-xs font-medium whitespace-nowrap text-[#556277] transition-colors hover:border-[#B38B1D]/50 hover:text-[#0E1726] dark:border-[#21324D] dark:bg-[#09111E] dark:text-[#96A5BC] dark:hover:border-[#D4AF37]/50 dark:hover:text-[#F2EFE9]"
            >
              {sample.lang}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
};
