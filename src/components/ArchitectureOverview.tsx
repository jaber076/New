import React from 'react';
import { ANDROID_PROJECT_FILES, PACKAGE_GROUP_META, type AndroidPackageGroup } from '../data/androidProject';

const SPECS = [
  {
    label: 'Audio Capture',
    detail: 'AudioRecord · 16 kHz mono PCM16 · 20 ms chunks (640 B) · VOICE_COMMUNICATION + hardware AEC & NoiseSuppressor',
  },
  {
    label: 'Audio Playback',
    detail: 'AudioTrack · 24 kHz mono PCM16 · minimal stream buffer · starts on first chunk · atomic generation flush on barge-in',
  },
  {
    label: 'VAD & Barge-In',
    detail: '400 ms end-of-speech silence · adaptive noise floor + 240 ms min voiced gate · 80 ms sustained barge-in stops playback immediately',
  },
  {
    label: 'Session Resilience',
    detail: 'Single persistent Gemini Live WebSocket · sessionResumption handles · GoAway reconnect · 8 s thinking watchdog · ConnectivityManager auto-reconnect',
  },
  {
    label: 'Model & Languages',
    detail: 'gemini-4-live (v1beta) · ThinkingLevel.MINIMAL · concise replies matching Bangla, Banglish, English, or Hindi',
  },
  {
    label: 'Security',
    detail: 'GEMINI_API_KEY read from gitignored local.properties into BuildConfig at Gradle build time · zero hardcoded keys',
  },
];

const PACKAGES: AndroidPackageGroup[] = ['voice', 'ui', 'tools', 'data', 'service', 'config'];

export const ArchitectureOverview: React.FC = () => {
  return (
    <section
      id="architecture"
      aria-label="Android Architecture and Voice Core Specifications"
      className="grid grid-cols-1 gap-8 border-t border-[#E2DFD7] pt-10 lg:grid-cols-2 dark:border-[#21324D]"
    >
      {/* Package Layout */}
      <div>
        <h2 className="font-serif-editorial text-2xl font-medium text-[#0E1726] dark:text-[#F2EFE9]">
          Modular Package Architecture
        </h2>
        <p className="mt-1.5 text-sm leading-relaxed text-[#556277] dark:text-[#96A5BC]">
          Structured as Step 1 of a phone-controlling assistant. Future device tools register directly into the tools package without altering the voice core.
        </p>

        <div className="mt-5 divide-y divide-[#E2DFD7] border-y border-[#E2DFD7] dark:divide-[#21324D] dark:border-[#21324D]">
          {PACKAGES.map((pkg) => {
            const count = ANDROID_PROJECT_FILES.filter((f) => f.packageGroup === pkg).length;
            return (
              <div key={pkg} className="flex items-baseline justify-between gap-4 py-3">
                <div className="min-w-0">
                  <div className="font-mono-code text-xs font-medium text-[#B38B1D] dark:text-[#D4AF37]">
                    {pkg === 'config' ? 'gradle & manifest' : `com.aurelia.assistant.${pkg}`}
                  </div>
                  <p className="mt-0.5 text-xs leading-relaxed text-[#556277] dark:text-[#96A5BC]">
                    {PACKAGE_GROUP_META[pkg].description}
                  </p>
                </div>
                <span className="shrink-0 font-mono-code text-xs text-[#556277] dark:text-[#96A5BC]">
                  {count} {count === 1 ? 'file' : 'files'}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Voice Core Spec Table */}
      <div>
        <h2 className="font-serif-editorial text-2xl font-medium text-[#0E1726] dark:text-[#F2EFE9]">
          Voice Core Engineering Specs
        </h2>
        <p className="mt-1.5 text-sm leading-relaxed text-[#556277] dark:text-[#96A5BC]">
          Every audio path runs on background coroutines with audio focus management so the Compose UI never drops a frame.
        </p>

        <dl className="mt-5 divide-y divide-[#E2DFD7] border-y border-[#E2DFD7] dark:divide-[#21324D] dark:border-[#21324D]">
          {SPECS.map((spec) => (
            <div key={spec.label} className="py-3">
              <dt className="text-xs font-semibold text-[#0E1726] dark:text-[#F2EFE9]">
                {spec.label}
              </dt>
              <dd className="mt-0.5 text-xs leading-relaxed text-[#556277] dark:text-[#96A5BC]">
                {spec.detail}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
};
