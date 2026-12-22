import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

// What could be lost without a word: results swept by another tab, the saved work written over by
// it, results not downloaded when leaving, and silences not cut because they were not found yet.

test.describe.configure({ timeout: 240_000 });
test.use({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });

function wav(seconds: number, rate = 8000): Buffer {
  const n = Math.round(seconds * rate);
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + n * 2, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(3000 * Math.sin((2 * Math.PI * 440 * i) / rate)), 44 + i * 2);
  return b;
}

async function open(page: Page) {
  // Web Audio's way out goes through a silent gain, as in the editor's tests.
  await page.addInitScript(() => {
    const connect = AudioNode.prototype.connect as (this: AudioNode, ...a: unknown[]) => unknown;
    AudioNode.prototype.connect = function (this: AudioNode, dest: unknown, ...rest: unknown[]) {
      if (dest instanceof AudioDestinationNode) {
        const mute = this.context.createGain();
        mute.gain.value = 0;
        connect.call(mute, dest);
        return connect.call(this, mute, ...rest);
      }
      return connect.call(this, dest, ...rest);
    } as typeof AudioNode.prototype.connect;
  });
  await page.goto('./');
  await page.waitForFunction(() => self.crossOriginIsolated && document.documentElement.dataset.app === 'ready', null, { timeout: 20000 });
}

async function choose(page: Page, files: { name: string; buffer: Buffer; mimeType?: string }[]) {
  const chooser = page.waitForEvent('filechooser');
  const button = page.getByRole('button', { name: 'Elegir archivos' });
  if (await button.isVisible()) await button.click();
  else await page.getByRole('button', { name: 'Soltar archivos o carpeta' }).click();
  await (await chooser).setFiles(files.map((f) => ({ mimeType: 'audio/wav', ...f })));
}

const files = (page: Page) => page.getByRole('complementary', { name: 'Archivos' });
const output = (page: Page) => page.getByRole('complementary', { name: 'Salida' });

async function loaded(page: Page, n: number) {
  await expect(files(page).locator('.file-title')).toHaveCount(n, { timeout: 90_000 });
  await expect(files(page).getByRole('status')).toHaveCount(0, { timeout: 90_000 });
}

/** Results wait in «Exportaciones», which opens with them checked; this downloads the checked ones. */
async function downloadChecked(page: Page, n = 1) {
  const button = page.getByRole('dialog', { name: 'Exportaciones' }).getByRole('button', { name: `Descargar marcados (${n})` });
  await button.waitFor({ timeout: 60000 });
  const download = page.waitForEvent('download');
  await button.click();
  return download;
}


const titles = (page: Page) => files(page).locator('.file-title');
const ready = (page: Page) => page.getByRole('dialog', { name: 'Exportaciones' }).getByRole('button', { name: 'Descargar marcados (1)' }).waitFor({ timeout: 120_000 });
const outputs = (page: Page) =>
  page.evaluate(async () => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('compositio-out', { create: true });
    const names: string[] = [];
    for await (const name of (dir as unknown as { keys(): AsyncIterable<string> }).keys()) names.push(name);
    return names;
  });

test('another tab keeps the results of this one, and they go once it closes', async ({ page, context }) => {
  await open(page);
  test.skip(!(await page.evaluate(async () => typeof VideoEncoder === 'function' && (await VideoEncoder.isConfigSupported({ codec: 'avc1.42001f', width: 160, height: 90 })).supported === true)), 'no H.264 in this browser');
  await choose(page, [{ name: 'clip.mp4', buffer: await readFile(join(process.cwd(), 'e2e', 'fixtures', 'clip.mp4')), mimeType: 'video/mp4' }]);
  await loaded(page, 1);
  await output(page).getByLabel('Resultado').selectOption('video');
  await output(page).getByRole('button', { name: 'Procesar 1 marcado' }).click();
  await ready(page);
  const made = await outputs(page);
  expect(made).toHaveLength(1);

  const other = await context.newPage();
  await open(other);
  // Something of no tab goes: the sweep has run.
  await other.evaluate(async () => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('compositio-out');
    await dir.getFileHandle('leftover.mp4', { create: true });
  });
  await other.reload();
  await expect.poll(() => outputs(other)).toEqual(made);
  const d = await downloadChecked(page);
  expect((await readFile(await d.path())).byteLength).toBeGreaterThan(1000);

  await page.close();
  await other.reload();
  await expect.poll(() => outputs(other)).toEqual([]);
});

test('only the first tab saves the work in progress; the other says so', async ({ page, context }) => {
  await open(page);
  await choose(page, [{ name: 'primera.wav', buffer: wav(1) }]);
  await loaded(page, 1);
  await page.waitForTimeout(1500);

  const other = await context.newPage();
  await open(other);
  await expect(other.getByRole('alert')).toContainText('ya está abierto en otra pestaña');
  await choose(other, [{ name: 'segunda.wav', buffer: wav(1) }]);
  await expect(titles(other)).toHaveCount(2, { timeout: 90_000 });
  await other.waitForTimeout(1500);

  // Reloading the first keeps it the one that saves, with its own work.
  await page.reload();
  await expect(titles(page)).toHaveText(['primera.wav']);
  await page.waitForTimeout(2000);
  await expect(page.getByText('ya está abierto en otra pestaña')).toHaveCount(0);
});

test('leaving asks while a result has not been downloaded', async ({ page }) => {
  await open(page);
  await choose(page, [{ name: 'tono.wav', buffer: wav(1) }]);
  await loaded(page, 1);
  const asks = () => page.evaluate(() => !dispatchEvent(new Event('beforeunload', { cancelable: true })));
  expect(await asks()).toBe(false);
  await output(page).getByRole('button', { name: 'Procesar 1 marcado' }).click();
  await ready(page);
  expect(await asks()).toBe(true);
  await downloadChecked(page);
  await expect.poll(asks).toBe(false);
});

test('silences are cut even when processing before they are found', async ({ page }) => {
  await open(page);
  await choose(page, [{ name: 'corto.wav', buffer: wav(1) }]);
  await loaded(page, 1);
  await output(page).getByLabel('Quitar silencios de los extremos').check();
  await files(page).getByRole('checkbox', { name: 'Marcar todos' }).uncheck();
  // 2 s of silence, 60 s of tone, 2 s of silence, at 48 kHz: finding them takes a moment.
  const rate = 48000;
  const long = wav(64, rate);
  long.fill(0, 44, 44 + 2 * rate * 2);
  long.fill(0, 44 + 62 * rate * 2);
  await choose(page, [{ name: 'largo.wav', buffer: long }]);
  await titles(page).nth(1).waitFor({ timeout: 30000 });
  await output(page).getByRole('button', { name: 'Procesar 1 marcado' }).click();
  const bytes = await readFile(await (await downloadChecked(page)).path());
  const channels = bytes.readUInt16LE(22);
  const seconds = (bytes.byteLength - 44) / (bytes.readUInt32LE(24) * channels * (bytes.readUInt16LE(34) / 8));
  expect(seconds).toBeGreaterThan(59.8);
  expect(seconds).toBeLessThan(60.2);
});

test('normalizing keeps the dynamics and says when the peak limit holds it back', async ({ page }) => {
  await open(page);
  // A quiet tone with a loud click every 2 s: -14 LUFS would need far more than the peak allows.
  const rate = 48000;
  const b = wav(12, rate);
  for (let s = 1; s < 12; s += 2) for (let i = 0; i < 240; i++) b.writeInt16LE(Math.round(20000 * Math.sin((2 * Math.PI * 1000 * i) / rate)), 44 + (s * rate + i) * 2);
  await choose(page, [{ name: 'picos.wav', buffer: b }]);
  await loaded(page, 1);
  await output(page).getByLabel('Normalizar', { exact: true }).check();
  await output(page).getByRole('button', { name: 'Procesar 1 marcado' }).click();
  await ready(page);
  await expect(page.getByRole('dialog', { name: 'Exportaciones' })).toContainText('No llega a la sonoridad pedida');
  const out = await readFile(await (await downloadChecked(page)).path());
  expect(out.readUInt16LE(34)).toBe(24);
  const at = out.indexOf('data') + 8;
  const peak = (sample: (i: number) => number, from: number, to: number) => {
    let max = 0;
    for (let i = Math.round(from * rate); i < to * rate; i++) max = Math.max(max, Math.abs(sample(i)));
    return max;
  };
  const before = (i: number) => b.readInt16LE(44 + i * 2) / 32768;
  const after = (i: number) => out.readIntLE(at + i * 3, 3) / 8388608;
  const gain = (from: number, to: number) => 20 * Math.log10(peak(after, from, to) / peak(before, from, to));
  // The same gain for the quiet tone and for the clicks, early and late.
  const clicks = gain(1, 1.005);
  expect(clicks).toBeGreaterThan(1);
  expect(Math.abs(gain(0.2, 0.8) - clicks)).toBeLessThan(0.1);
  expect(Math.abs(gain(10.2, 10.8) - clicks)).toBeLessThan(0.1);
});

test('a preset saved in one tab stays when another tab saves its own', async ({ page, context }) => {
  await open(page);
  const other = await context.newPage();
  await open(other);
  const add = async (p: Page, name: string) => {
    if ((await titles(p).count()) === 0) {
      await choose(p, [{ name: 'tono.wav', buffer: wav(1) }]);
      await loaded(p, 1);
    }
    await output(p).getByRole('button', { name: 'Presets' }).click();
    const dialog = p.getByRole('dialog', { name: 'Presets' });
    await dialog.getByRole('textbox', { name: 'Nombre del preset nuevo' }).fill(name);
    await dialog.getByRole('button', { name: 'Guardar los ajustes comunes' }).click();
    await p.keyboard.press('Escape');
  };
  await add(page, 'De la primera');
  await add(other, 'De la segunda');
  await other.waitForTimeout(500);
  await other.reload();
  await choose(other, [{ name: 'tono.wav', buffer: wav(1) }]);
  await loaded(other, 1);
  await expect(output(other).locator('option', { hasText: 'De la ' })).toHaveText(['De la primera', 'De la segunda']);
});

test('starts and says so when what was saved cannot be read, without writing over it', async ({ page }) => {
  await open(page);
  await choose(page, [{ name: 'guardado.wav', buffer: wav(1) }]);
  await loaded(page, 1);
  await page.waitForTimeout(1500);
  // Only this load fails; the next one reads again.
  await page.evaluate(() => sessionStorage.setItem('fail', '1'));
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('fail')) return;
    sessionStorage.removeItem('fail');
    IDBObjectStore.prototype.get = () => {
      throw new DOMException('disk', 'UnknownError');
    };
  });
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('No se ha podido leer');
  await choose(page, [{ name: 'nuevo.wav', buffer: wav(1) }]);
  await loaded(page, 1);
  await page.waitForTimeout(1500);
  await page.reload();
  await expect(titles(page)).toHaveText(['guardado.wav']);
});

test('says so when it cannot start, instead of a blank page', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(self, 'BroadcastChannel', { value: undefined });
  });
  await page.goto('./');
  await expect(page.getByRole('alert')).toHaveText('compositio no ha podido arrancar. Recarga la página para volver a intentarlo.');
});
