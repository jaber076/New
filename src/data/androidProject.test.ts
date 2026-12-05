import test from 'node:test';
import assert from 'node:assert/strict';
import { ANDROID_PROJECT_FILES, findAndroidFile } from './androidProject';

test('Android project contains all 5 requested packages plus Gradle/Manifest config', () => {
  const groups = new Set(ANDROID_PROJECT_FILES.map((f) => f.packageGroup));
  for (const expected of ['ui', 'voice', 'tools', 'data', 'service', 'config'] as const) {
    assert.ok(groups.has(expected), `Missing package group: ${expected}`);
  }
  assert.ok(ANDROID_PROJECT_FILES.length >= 20);
});

test('security invariant: API key is read from local.properties via BuildConfig and never hardcoded', () => {
  const gradleApp = findAndroidFile('app/build.gradle.kts');
  assert.ok(gradleApp, 'app/build.gradle.kts missing');
  assert.ok(gradleApp.code.includes('local.properties'));
  assert.ok(gradleApp.code.includes('buildConfigField("String", "GEMINI_API_KEY"'));

  const gitignore = findAndroidFile('.gitignore');
  assert.ok(gitignore?.code.includes('local.properties'));

  const config = findAndroidFile('app/src/main/java/com/aurelia/assistant/data/AssistantConfig.kt');
  assert.ok(config?.code.includes('BuildConfig.GEMINI_API_KEY'));

  // Ensure no real API key literal appears anywhere
  for (const file of ANDROID_PROJECT_FILES) {
    assert.equal(
      /AIza[0-9A-Za-z_-]{20,}/.test(file.code),
      false,
      `Found hardcoded API key pattern in ${file.path}`
    );
  }
});

test('voice core Kotlin files implement required low-latency Android audio & resilience APIs', () => {
  const capture = findAndroidFile('app/src/main/java/com/aurelia/assistant/voice/AudioCaptureEngine.kt');
  assert.ok(capture);
  assert.ok(capture.code.includes('VOICE_COMMUNICATION'));
  assert.ok(capture.code.includes('AcousticEchoCanceler'));
  assert.ok(capture.code.includes('NoiseSuppressor'));
  assert.ok(capture.code.includes('AudioRecord'));

  const playback = findAndroidFile('app/src/main/java/com/aurelia/assistant/voice/AudioPlaybackEngine.kt');
  assert.ok(playback);
  assert.ok(playback.code.includes('AudioTrack'));
  assert.ok(playback.code.includes('interruptImmediately'));

  const client = findAndroidFile('app/src/main/java/com/aurelia/assistant/voice/GeminiLiveClient.kt');
  assert.ok(client);
  assert.ok(client.code.includes('sessionResumption'));
  assert.ok(client.code.includes('goAway'));
  assert.ok(client.code.includes('turnComplete'));
  assert.ok(client.code.includes('interrupted'));
  assert.ok(client.code.includes('MINIMAL'));

  const controller = findAndroidFile('app/src/main/java/com/aurelia/assistant/voice/VoiceSessionController.kt');
  assert.ok(controller);
  assert.ok(controller.code.includes('THINKING_WATCHDOG_MS'));
  assert.ok(controller.code.includes('observeNetworkChanges'));
});
