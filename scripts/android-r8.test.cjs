const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { useOptimizedProguard } = require('../plugins/withAndroidR8');

test('the installed Expo template uses the optimized default without altering signing or build types', () => {
  const template = execFileSync('tar', ['-xOzf', require.resolve('expo/template.tgz'), 'package/android/app/build.gradle'], { encoding: 'utf8' });
  const optimized = useOptimizedProguard(template);
  assert.ok(optimized.includes('getDefaultProguardFile("proguard-android-optimize.txt")'));
  assert.equal(optimized.replace('proguard-android-optimize.txt', 'proguard-android.txt'), template);
  assert.equal(useOptimizedProguard(optimized), optimized);
});

test('template changes fail explicitly instead of silently skipping R8 optimization', () => {
  assert.throws(() => useOptimizedProguard('android {}'), /expected one/);
  assert.throws(() => useOptimizedProguard('getDefaultProguardFile("proguard-android.txt")\n'.repeat(2)), /expected one/);
  assert.equal(useOptimizedProguard("getDefaultProguardFile( 'proguard-android.txt' )"), 'getDefaultProguardFile("proguard-android-optimize.txt")');
});

test('app.json keeps the MediaPipe JNI classes and native methods out of R8', () => {
  const app = require('../app.json');
  const plugin = app.expo.plugins.find((p) => Array.isArray(p) && p[0] === 'expo-build-properties');
  const rules = plugin[1].android.extraProguardRules;
  assert.ok(rules.includes('-keep class com.google.mediapipe.** { *; }'));
  assert.ok(/-keepclasseswithmembernames[^\n]* class \* \{ native <methods>; \}/.test(rules));
  assert.ok(rules.includes('extends com.google.protobuf.GeneratedMessageLite { <fields>; }'));
  // R8 désactivé le temps du diagnostic du plantage au lancement (builds 21/22).
  // Les règles restent en place pour une future réactivation.
  assert.equal(plugin[1].android.enableMinifyInReleaseBuilds, false);
  assert.equal(plugin[1].android.enableShrinkResourcesInReleaseBuilds, false);
});
