import React from 'react';
import { Mic, Square } from 'lucide-react';
import { STATE_LABELS, type AssistantState } from '../voice/voiceStateMachine';

interface VoiceOrbProps {
  assistantState: AssistantState;
  audioLevel: number;
  onClick: () => void;
}

export const VoiceOrb: React.FC<VoiceOrbProps> = ({
  assistantState,
  audioLevel,
  onClick,
}) => {
  const isActive = assistantState !== 'IDLE';
  const reactiveScale =
    assistantState === 'LISTENING'
      ? 1 + Math.min(0.18, audioLevel * 0.2)
      : assistantState === 'SPEAKING'
        ? 1.07
        : assistantState === 'THINKING'
          ? 1.03
          : 1;

  const haloOpacity =
    assistantState === 'IDLE'
      ? 0.22
      : assistantState === 'THINKING'
        ? 0.34
        : 0.42;

  return (
    <div className="flex flex-col items-center">
      <button
        type="button"
        onClick={onClick}
        aria-label={isActive ? 'Stop voice session' : 'Start voice session'}
        aria-pressed={isActive}
        data-state={assistantState}
        className="group relative flex h-40 w-40 cursor-pointer items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#B38B1D] dark:focus-visible:outline-[#D4AF37]"
      >
        {/* Outer reactive gold halo */}
        <span
          aria-hidden="true"
          style={{
            transform: `scale(${reactiveScale * 1.16})`,
            opacity: isActive ? haloOpacity : 0.14,
          }}
          className={`pointer-events-none absolute inset-3 rounded-full bg-[#B38B1D]/20 transition-transform duration-150 ease-out dark:bg-[#D4AF37]/20 ${
            assistantState === 'THINKING' ? 'animate-pulse' : ''
          }`}
        />

        {/* Mid gold hairline ring */}
        <span
          aria-hidden="true"
          style={{
            transform: `scale(${reactiveScale * 1.04})`,
          }}
          className={`pointer-events-none absolute inset-5 rounded-full border transition-all duration-150 ease-out ${
            isActive
              ? 'border-[#B38B1D]/70 dark:border-[#D4AF37]/75'
              : 'border-[#B38B1D]/35 group-hover:border-[#B38B1D]/65 dark:border-[#D4AF37]/35 dark:group-hover:border-[#D4AF37]/70'
          }`}
        />

        {/* Core tactile orb */}
        <span
          className={`relative flex h-24 w-24 items-center justify-center rounded-full border transition-all duration-200 ${
            isActive
              ? 'border-transparent bg-[#B38B1D] text-white shadow-lg shadow-[#B38B1D]/20 dark:bg-[#D4AF37] dark:text-[#09111E] dark:shadow-[#D4AF37]/15'
              : 'border-[#B38B1D]/55 bg-white text-[#B38B1D] group-hover:scale-[1.03] dark:border-[#D4AF37]/55 dark:bg-[#101C30] dark:text-[#D4AF37]'
          }`}
        >
          {isActive ? (
            <Square className="h-7 w-7 fill-current" strokeWidth={1.75} />
          ) : (
            <Mic className="h-8 w-8" strokeWidth={1.75} />
          )}
        </span>
      </button>

      <span
        data-testid="assistant-state-label"
        className="mt-1 text-base font-medium tracking-tight text-[#0E1726] dark:text-[#F2EFE9]"
      >
        {STATE_LABELS[assistantState]}
      </span>
    </div>
  );
};
