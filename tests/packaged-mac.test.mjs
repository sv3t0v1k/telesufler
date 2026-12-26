import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron } from 'playwright-core';

test('installed Mac build starts, drives the output and reopens paused with its library', async (t) => {
  const { version } = JSON.parse(await readFile('package.json', 'utf8'));
  const executablePath = resolve(
    'release',
    version,
    'mac-arm64',
    'Телесуфлер.app',
    'Contents',
    'MacOS',
    'Телесуфлер',
  );
  const profile = await mkdtemp(join(tmpdir(), 'telesufler-package-'));
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ELECTRON_RENDERER_URL;
  let app;
  t.after(async () => {
    await app?.close();
    await rm(profile, { recursive: true, force: true });
  });
  await writeFile(
    join(profile, 'prompter-state.json'),
    JSON.stringify({
      text: 'Репетиция передачи. '.repeat(60),
      prompterMode: 'window',
    }),
  );
  async function launch() {
    app = await _electron.launch({
      executablePath,
      args: ['--user-data-dir=' + profile],
      env,
      timeout: 20000,
    });
    const info = await app.evaluate(({ app }) => [
      app.isPackaged,
      app.getVersion(),
      app.getPath('userData'),
    ]);
    assert.deepEqual(info.slice(0, 2), [true, version]);
    assert.equal(await realpath(info[2]), await realpath(profile));
    const operator = await app.firstWindow();
    operator.setDefaultTimeout(7500);
    await operator.getByText('Открыть в окне', { exact: true }).waitFor();
    return operator;
  }
  const operator = await launch();
  await operator.getByText('Настройки', { exact: true }).click();
  await operator.getByPlaceholder('Имя ведущего').fill('Студия');
  await operator.getByText('Сохранить профиль', { exact: true }).click();
  const next = app.waitForEvent('window', { timeout: 7500 });
  await operator.getByText('Открыть в окне', { exact: true }).click();
  const screen = await next;
  await screen.locator('.line.active').waitFor({ timeout: 7500 });
  await operator.locator('.play').click();
  await operator.waitForFunction(() => Number(document.querySelector('.seek').value) > 10);
  await app.close();
  app = null;
  const reopened = await launch();
  const state = await reopened.evaluate(() => window.prompterApi.getState());
  assert.equal(state.playing, false);
  assert.equal(state.prompterOpen, false);
  assert.ok(state.scrollPx > 0);
  await reopened.getByText('Настройки', { exact: true }).click();
  await reopened.getByRole('button', { name: 'Выбрать · Студия' }).waitFor();
});
