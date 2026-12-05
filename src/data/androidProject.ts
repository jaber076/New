import JSZip from 'jszip';
import {
  GRADLE_AND_CONFIG_FILES,
  type AndroidPackageGroup,
  type AndroidProjectFile,
} from './android/gradleFiles';
import { DATA_AND_TOOLS_FILES } from './android/dataAndToolsFiles';
import { VOICE_CORE_FILES } from './android/voiceCoreFiles';
import { SERVICE_AND_UI_FILES } from './android/serviceAndUiFiles';

export type { AndroidPackageGroup, AndroidProjectFile };

export const ANDROID_PROJECT_FILES: AndroidProjectFile[] = [
  ...GRADLE_AND_CONFIG_FILES,
  ...DATA_AND_TOOLS_FILES,
  ...VOICE_CORE_FILES,
  ...SERVICE_AND_UI_FILES,
];

export const PACKAGE_GROUP_META: Record<
  AndroidPackageGroup,
  { label: string; description: string }
> = {
  voice: {
    label: 'voice',
    description: '16 kHz capture, 24 kHz playback, VAD, barge-in, WebSocket, and session controller',
  },
  ui: {
    label: 'ui',
    description: 'Jetpack Compose HomeScreen, VoiceOrb, DebugOverlay, ViewModel, and Navy/Gold Theme',
  },
  tools: {
    label: 'tools',
    description: 'Modular Tool interface and empty ToolRegistry ready for Step 2 phone control',
  },
  data: {
    label: 'data',
    description: 'Secure BuildConfig config, audio/VAD constants, and immutable UI/Live state models',
  },
  service: {
    label: 'service',
    description: 'Microphone Foreground Service and lightweight manual DI Application container',
  },
  config: {
    label: 'gradle & manifest',
    description: 'Gradle version catalog, local.properties BuildConfig wiring, .gitignore, and Manifest',
  },
};

export function getFilesByGroup(group: AndroidPackageGroup | 'all'): AndroidProjectFile[] {
  if (group === 'all') return ANDROID_PROJECT_FILES;
  return ANDROID_PROJECT_FILES.filter((file) => file.packageGroup === group);
}

export function findAndroidFile(path: string): AndroidProjectFile | undefined {
  return ANDROID_PROJECT_FILES.find((file) => file.path === path);
}

export async function createAndroidProjectZipBlob(): Promise<Blob> {
  const zip = new JSZip();
  const root = zip.folder('AureliaAndroid');
  if (!root) {
    throw new Error('Could not initialize ZIP root folder.');
  }

  for (const file of ANDROID_PROJECT_FILES) {
    root.file(file.path, file.code);
  }

  root.file(
    'README.md',
    `# Aurelia — Android Personal AI Assistant (Step 1: Voice Core)

## Quick Start in Android Studio
1. Open the \`AureliaAndroid\` folder in Android Studio (Ladybug / Koala or newer, JDK 17).
2. Copy \`local.properties.example\` to \`local.properties\` (already gitignored).
3. Add your Gemini API key inside \`local.properties\`:
   \`\`\`properties
   GEMINI_API_KEY=your_key_here
   \`\`\`
4. Sync Gradle and run on a physical Android device (API 26+) for hardware AcousticEchoCanceler and NoiseSuppressor.

## Architecture
- \`com.aurelia.assistant.voice\`: Real-time Gemini Live API WebSocket, 16 kHz AudioRecord + AEC/NS, 24 kHz AudioTrack, tuned VAD, instant barge-in, 8s thinking watchdog, session resumption, and network auto-reconnect.
- \`com.aurelia.assistant.tools\`: Extensible \`Tool\` contract and \`ToolRegistry\` (empty in Step 1).
- \`com.aurelia.assistant.data\`: \`BuildConfig\` config and immutable voice/UI models.
- \`com.aurelia.assistant.service\`: Microphone Foreground Service and Application container.
- \`com.aurelia.assistant.ui\`: Jetpack Compose HomeScreen, animated VoiceOrb, DebugOverlay, and Light/Dark Navy + Gold theme.
`
  );

  return zip.generateAsync({ type: 'blob' });
}
