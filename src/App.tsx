import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { AndroidHomePreview } from './components/AndroidHomePreview';
import { ArchitectureOverview } from './components/ArchitectureOverview';
import { CodeExplorer } from './components/CodeExplorer';
import { ANDROID_PROJECT_FILES, createAndroidProjectZipBlob } from './data/androidProject';
import { useLiveVoiceSession } from './voice/useLiveVoiceSession';

export default function App() {
  const [isDark, setIsDark] = useState(true);
  const [isExporting, setIsExporting] = useState(false);
  const voice = useLiveVoiceSession();

  useEffect(() => {
    const root = document.documentElement;
    if (isDark) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [isDark]);

  const handleDownloadZip = async () => {
    setIsExporting(true);
    try {
      const blob = await createAndroidProjectZipBlob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'AureliaAndroid-Step1.zip';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8F7F4] text-[#0E1726] transition-colors duration-200 dark:bg-[#09111E] dark:text-[#F2EFE9]">
      {/* Top Bar Contract: Single Wordmark — Clean Text Nav Links — 1 Primary Action */}
      <header className="sticky top-0 z-30 border-b border-[#E2DFD7] bg-[#F8F7F4]/92 backdrop-blur-md dark:border-[#21324D] dark:bg-[#09111E]/92">
        <div className="mx-auto flex max-w-[1400px] items-center justify-between gap-8 px-6 py-3.5">
          <a
            href="#top"
            className="font-serif-editorial text-2xl font-semibold tracking-tight whitespace-nowrap shrink-0 text-[#0E1726] dark:text-[#F2EFE9]"
          >
            Aurelia
          </a>

          <nav
            aria-label="Primary navigation"
            className="hidden items-center gap-6 text-sm font-medium text-[#556277] md:flex dark:text-[#96A5BC]"
          >
            <a
              href="#voice-core"
              className="whitespace-nowrap shrink-0 transition-colors hover:text-[#0E1726] dark:hover:text-[#F2EFE9]"
            >
              Voice Core
            </a>
            <a
              href="#codebase"
              className="whitespace-nowrap shrink-0 transition-colors hover:text-[#0E1726] dark:hover:text-[#F2EFE9]"
            >
              Kotlin Codebase
            </a>
            <a
              href="#architecture"
              className="whitespace-nowrap shrink-0 transition-colors hover:text-[#0E1726] dark:hover:text-[#F2EFE9]"
            >
              Architecture
            </a>
          </nav>

          <div className="flex shrink-0 items-center">
            <button
              type="button"
              onClick={() => {
                void handleDownloadZip();
              }}
              disabled={isExporting}
              className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-[#B38B1D] px-4 py-2 text-xs font-semibold whitespace-nowrap shrink-0 text-white transition-colors hover:bg-[#9C7817] disabled:opacity-60 dark:bg-[#D4AF37] dark:text-[#09111E] dark:hover:bg-[#E0BE52]"
            >
              <Download className="h-3.5 w-3.5" />
              {isExporting ? 'Preparing ZIP...' : 'Download Android ZIP'}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main id="top" className="mx-auto max-w-[1400px] px-6 py-5">
        {/* Clean Editorial Intro */}
        <div className="mb-5 flex flex-col justify-between gap-2 sm:flex-row sm:items-end">
          <div>
            <h1 className="font-serif-editorial text-3xl font-medium tracking-tight text-balance text-[#0E1726] sm:text-[34px] dark:text-[#F2EFE9]">
              Android Personal Assistant Foundation
            </h1>
            <p className="mt-1 max-w-2xl text-sm text-[#556277] dark:text-[#96A5BC]">
              Kotlin &amp; Jetpack Compose voice core powered by Gemini Live native audio — interactive prototype on the left, complete Android Studio codebase on the right.
            </p>
          </div>
          <div className="flex items-center gap-2 font-mono-code text-xs text-[#556277] dark:text-[#96A5BC]">
            <span>{ANDROID_PROJECT_FILES.length} files</span>
            <span aria-hidden="true">·</span>
            <span>5 packages</span>
            <span aria-hidden="true">·</span>
            <span>API 26–35</span>
          </div>
        </div>

        {/* Two-Column Workbench: Interactive Compose Preview + Full Code Explorer */}
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[410px_minmax(0,1fr)]">
          <div id="voice-core">
            <AndroidHomePreview
              voice={voice}
              isDark={isDark}
              onToggleTheme={() => setIsDark((prev) => !prev)}
            />
          </div>

          <div id="codebase" className="min-w-0">
            <CodeExplorer />
          </div>
        </div>

        {/* Architecture & Specifications */}
        <div className="mt-12">
          <ArchitectureOverview />
        </div>
      </main>
    </div>
  );
}
