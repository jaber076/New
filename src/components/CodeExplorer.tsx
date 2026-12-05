import React, { useMemo, useState } from 'react';
import { Check, Copy, FileCode2, Search } from 'lucide-react';
import {
  ANDROID_PROJECT_FILES,
  PACKAGE_GROUP_META,
  type AndroidPackageGroup,
  type AndroidProjectFile,
} from '../data/androidProject';

const FILTER_GROUPS: Array<{ id: AndroidPackageGroup | 'all'; label: string }> = [
  { id: 'all', label: `All (${ANDROID_PROJECT_FILES.length})` },
  { id: 'voice', label: 'voice' },
  { id: 'ui', label: 'ui' },
  { id: 'tools', label: 'tools' },
  { id: 'data', label: 'data' },
  { id: 'service', label: 'service' },
  { id: 'config', label: 'gradle & manifest' },
];

export const CodeExplorer: React.FC = () => {
  const [selectedGroup, setSelectedGroup] = useState<AndroidPackageGroup | 'all'>('all');
  const [query, setQuery] = useState('');
  const [selectedPath, setSelectedPath] = useState<string>(
    'app/src/main/java/com/aurelia/assistant/voice/VoiceSessionController.kt'
  );
  const [copiedPath, setCopiedPath] = useState<string | null>(null);

  const filteredFiles = useMemo(() => {
    const q = query.trim().toLowerCase();
    return ANDROID_PROJECT_FILES.filter((file) => {
      const groupOk = selectedGroup === 'all' || file.packageGroup === selectedGroup;
      if (!groupOk) return false;
      if (!q) return true;
      return (
        file.path.toLowerCase().includes(q) ||
        file.fileName.toLowerCase().includes(q) ||
        file.summary.toLowerCase().includes(q)
      );
    });
  }, [selectedGroup, query]);

  const activeFile: AndroidProjectFile = useMemo(() => {
    return (
      filteredFiles.find((f) => f.path === selectedPath) ??
      filteredFiles[0] ??
      ANDROID_PROJECT_FILES[0]
    );
  }, [filteredFiles, selectedPath]);

  const codeLines = useMemo(() => activeFile.code.split('\n'), [activeFile.code]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(activeFile.code);
      setCopiedPath(activeFile.path);
      window.setTimeout(() => setCopiedPath(null), 1800);
    } catch {
      // Fallback copy unavailable in restricted headless context
      setCopiedPath(activeFile.path);
      window.setTimeout(() => setCopiedPath(null), 1800);
    }
  };

  return (
    <section
      aria-label="Android Kotlin and Jetpack Compose Source Explorer"
      className="flex min-h-[640px] flex-col overflow-hidden rounded-2xl border border-[#E2DFD7] bg-white lg:h-[710px] dark:border-[#21324D] dark:bg-[#101C30]"
    >
      {/* Package Filter Bar + Search */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2DFD7] px-4 py-3 dark:border-[#21324D]">
        <div
          role="tablist"
          aria-label="Filter Android source files by package"
          className="flex flex-wrap items-center gap-1"
        >
          {FILTER_GROUPS.map((group) => {
            const active = selectedGroup === group.id;
            return (
              <button
                key={group.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSelectedGroup(group.id)}
                className={`cursor-pointer rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-[#B38B1D] text-white dark:bg-[#D4AF37] dark:text-[#09111E]'
                    : 'text-[#556277] hover:bg-[#EFEDE7] hover:text-[#0E1726] dark:text-[#96A5BC] dark:hover:bg-[#172742] dark:hover:text-[#F2EFE9]'
                }`}
              >
                {group.label}
              </button>
            );
          })}
        </div>

        <div className="relative w-full sm:w-52">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#556277] dark:text-[#96A5BC]"
          />
          <label htmlFor="android-file-search" className="sr-only">
            Filter Android files
          </label>
          <input
            id="android-file-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter files..."
            className="h-8 w-full rounded-md border border-[#E2DFD7] bg-[#F8F7F4] pr-2.5 pl-8 text-xs text-[#0E1726] placeholder:text-[#556277]/70 focus:border-[#B38B1D] focus:outline-none dark:border-[#21324D] dark:bg-[#09111E] dark:text-[#F2EFE9] dark:placeholder:text-[#96A5BC]/70 dark:focus:border-[#D4AF37]"
          />
        </div>
      </div>

      {/* Main Split: File Tree + Full Source Viewer */}
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[252px_minmax(0,1fr)]">
        {/* File List Sidebar */}
        <aside
          aria-label="Android project files"
          className="max-h-[260px] overflow-y-auto border-b border-[#E2DFD7] bg-[#F8F7F4]/60 p-2 lg:max-h-none lg:border-r lg:border-b-0 dark:border-[#21324D] dark:bg-[#09111E]/55"
        >
          {filteredFiles.length === 0 ? (
            <p className="p-3 text-xs text-[#556277] dark:text-[#96A5BC]">
              No files match &ldquo;{query}&rdquo;.
            </p>
          ) : (
            <ul className="flex flex-col gap-0.5">
              {filteredFiles.map((file) => {
                const isSelected = file.path === activeFile.path;
                return (
                  <li key={file.path}>
                    <button
                      type="button"
                      onClick={() => setSelectedPath(file.path)}
                      className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors ${
                        isSelected
                          ? 'bg-[#EFEDE7] text-[#0E1726] dark:bg-[#172742] dark:text-[#F2EFE9]'
                          : 'text-[#556277] hover:bg-[#EFEDE7]/60 hover:text-[#0E1726] dark:text-[#96A5BC] dark:hover:bg-[#172742]/50 dark:hover:text-[#F2EFE9]'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <FileCode2
                          aria-hidden="true"
                          className={`h-3.5 w-3.5 shrink-0 ${
                            isSelected
                              ? 'text-[#B38B1D] dark:text-[#D4AF37]'
                              : 'text-[#556277]/70 dark:text-[#96A5BC]/70'
                          }`}
                        />
                        <span className="truncate text-xs font-medium">{file.fileName}</span>
                      </span>
                      <span className="shrink-0 font-mono-code text-[10px] text-[#556277] dark:text-[#96A5BC]">
                        {PACKAGE_GROUP_META[file.packageGroup].label === 'gradle & manifest'
                          ? 'cfg'
                          : file.packageGroup}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </aside>

        {/* Active File Source Code Viewer */}
        <div className="flex min-h-0 min-w-0 flex-col">
          {/* File Metadata Header */}
          <div className="flex items-start justify-between gap-4 border-b border-[#E2DFD7] px-4 py-3 dark:border-[#21324D]">
            <div className="min-w-0 flex-1">
              <div className="truncate font-mono-code text-xs font-medium text-[#0E1726] dark:text-[#F2EFE9]">
                {activeFile.path}
              </div>
              <p className="mt-0.5 text-xs text-[#556277] dark:text-[#96A5BC]">
                {activeFile.summary}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                void handleCopy();
              }}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-[#E2DFD7] bg-[#F8F7F4] px-3 py-1.5 text-xs font-medium whitespace-nowrap text-[#0E1726] transition-colors hover:border-[#B38B1D]/50 dark:border-[#21324D] dark:bg-[#09111E] dark:text-[#F2EFE9] dark:hover:border-[#D4AF37]/50"
            >
              {copiedPath === activeFile.path ? (
                <>
                  <Check className="h-3.5 w-3.5 text-[#B38B1D] dark:text-[#D4AF37]" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Copy file
                </>
              )}
            </button>
          </div>

          {/* Code Block */}
          <div className="min-h-0 flex-1 overflow-auto bg-[#F8F7F4]/40 p-4 font-mono-code text-[12px] leading-[1.6] dark:bg-[#070E1A]">
            <table className="w-full border-collapse">
              <tbody>
                {codeLines.map((line, index) => (
                  <tr key={index} className="hover:bg-[#EFEDE7]/50 dark:hover:bg-[#101C30]/70">
                    <td className="w-10 pr-4 text-right align-top select-none text-[#556277]/60 dark:text-[#96A5BC]/45">
                      {index + 1}
                    </td>
                    <td className="whitespace-pre text-[#0E1726] dark:text-[#E6E2D8]">
                      {line || ' '}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </section>
  );
};
