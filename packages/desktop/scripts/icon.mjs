// Renders build/icon.png from build/icon.svg. Runs under Electron: `pnpm --filter @augdeck/desktop icon`.
// A canvas has exactly SIZE pixels in sRGB whatever the display's scale factor and colour profile,
// and software raster draws the same pixels on every run, so the PNG is byte-stable.
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow } from 'electron';

const SIZE = 1024;
const build = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'build');

app.setPath('userData', join(tmpdir(), 'augdeck-icon'));
app.disableHardwareAcceleration();

async function render() {
  const svg = readFileSync(join(build, 'icon.svg'));
  const window = new BrowserWindow({ show: false });
  await window.loadURL('about:blank');
  const png = await window.webContents.executeJavaScript(`(async () => {
    const image = new Image();
    image.src = 'data:image/svg+xml;base64,${svg.toString('base64')}';
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = ${SIZE};
    canvas.getContext('2d').drawImage(image, 0, 0, ${SIZE}, ${SIZE});
    return canvas.toDataURL('image/png');
  })()`);
  writeFileSync(join(build, 'icon.png'), Buffer.from(png.slice(png.indexOf(',') + 1), 'base64'));
  console.log(`icon: ${join(build, 'icon.png')}`);
}

app.whenReady().then(render).then(
  () => app.exit(0),
  (err) => {
    console.error(`icon: ${String(err)}`);
    app.exit(1);
  },
);
