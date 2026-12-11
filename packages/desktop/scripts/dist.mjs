// Packages the app for the platform this runs on, from `dist/app` and the stage. Signing follows
// electron-builder's own environment variables and nothing else: without them the build is
// unsigned, says so, and ships with auto-update off. Notarization runs when electron-builder finds
// its APPLE_* variables.
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import builder from 'electron-builder';
import { signingConfigured, updatesSupported } from '../dist/app/policy.js';

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { version } = JSON.parse(readFileSync(join(desktop, '..', '..', 'package.json'), 'utf8'));
// CI passes an unset secret as an empty variable, and electron-builder reads an empty CSC_LINK as
// a certificate path.
for (const [key, value] of Object.entries(process.env)) {
  if (value === '' && /^(WIN_)?CSC_|^APPLE_/.test(key)) delete process.env[key];
}
const signed = signingConfigured(process.platform, process.env);
const updates = updatesSupported(process.platform, signed);

if (!signed) {
  // Keychain discovery would sign with whatever identity this machine happens to hold.
  process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
  const wanted = { darwin: 'CSC_LINK or CSC_NAME', win32: 'WIN_CSC_LINK or CSC_LINK' }[process.platform];
  if (wanted !== undefined) console.warn(`dist: UNSIGNED build (${wanted} not set); auto-update is off in it`);
}
console.log(`dist: AugDeck ${version}, ${signed ? 'signed' : 'unsigned'}, auto-update ${updates ? 'on' : 'off'}`);

const config = {
  appId: 'com.augdeck.app',
  productName: 'AugDeck',
  directories: { output: 'dist/release', buildResources: 'build' },
  files: ['dist/app/**/*.js', 'package.json'],
  extraResources: [{ from: 'dist/stage/augdeck', to: 'augdeck' }],
  // The deb target refuses to build without a homepage.
  extraMetadata: { version, homepage: 'https://github.com/EriksonBahr/augdeck', augdeck: { updates } },
  artifactName: '${productName}-${version}-${os}-${arch}.${ext}',
  npmRebuild: false,
  publish: { provider: 'github', owner: 'EriksonBahr', repo: 'augdeck' },
  electronFuses: {
    runAsNode: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
    grantFileProtocolExtraPrivileges: false,
    // Flipping fuses breaks the arm64 signature; with no identity to re-sign, ad-hoc it is.
    resetAdHocDarwinSignature: !signed,
  },
  mac: {
    target: [
      { target: 'dmg', arch: ['arm64'] },
      { target: 'zip', arch: ['arm64'] },
    ],
    category: 'public.app-category.developer-tools',
  },
  win: { target: [{ target: 'nsis', arch: ['x64'] }] },
  linux: {
    // The default comes from the scoped package name, which is not a valid file name.
    executableName: 'augdeck',
    target: [
      { target: 'AppImage', arch: ['x64'] },
      { target: 'deb', arch: ['x64'] },
    ],
    category: 'Development',
    maintainer: 'AugDeck',
  },
};

await builder.build({ projectDir: desktop, targets: builder.Platform.current().createTarget(), config, publish: 'never' });
