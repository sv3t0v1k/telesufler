import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import electron from 'electron';
import { _electron } from 'playwright-core';

const script = 'Один два три четыре пять. '.repeat(3).trim();
const getState = (page) => page.evaluate(() => window.prompterApi.getState());
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function setup(t, text = script, settings = {}, damaged = false) {
  const profile = await mkdtemp(join(tmpdir(), 'telesufler-test-'));
  let app;
  t.after(async () => {
    await app?.close();
    await rm(profile, { recursive: true, force: true });
  });
  await writeFile(
    join(profile, 'prompter-state.json'),
    JSON.stringify({
      text,
      settings: { wpm: 20, ...settings },
      prompterMode: 'window',
    }),
  );
  if (damaged) {
    const file = join(profile, 'prompter-state.json');
    await writeFile(file + '.bak', await readFile(file));
    await writeFile(file, '{');
  }
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ELECTRON_RENDERER_URL;
  app = await _electron.launch({
    executablePath: electron,
    args: ['--user-data-dir=' + profile, '.'],
    env,
    timeout: 15000,
  });

  const dir = await app.evaluate(({ app }) => app.getPath('userData'));
  assert.equal(await realpath(dir), await realpath(profile));
  const operator = await app.firstWindow();
  operator.setDefaultTimeout(5000);
  await operator.getByText('Открыть в окне', { exact: true }).waitFor();
  const open = async () => {
    const next = app.waitForEvent('window', { timeout: 5000 });
    await operator.getByText('Открыть в окне', { exact: true }).click();
    const screen = await next;
    screen.setDefaultTimeout(5000);
    await screen.locator('.line.active').waitFor();
    await operator.waitForFunction(() =>
      document.querySelector('.progress-time').textContent.includes('осталось'),
    );
    return screen;
  };
  return { operator, screen: await open(), open, profile, app };
}

test('15 words at 20 wpm take 45 seconds, including after changing font size', async (t) => {
  const { operator, screen } = await setup(t);
  const remaining = operator.locator('.progress-time');
  assert.match(await remaining.innerText(), /0:45 /);
  await operator.evaluate(async () => {
    const api = window.prompterApi;
    const { settings } = await api.getState();
    api.patchState({ settings: { ...settings, fontSize: 90 } });
  });
  await screen.waitForFunction(() => document.querySelector('.line').style.fontSize === '90px');
  await delay(150);
  assert.match(await remaining.innerText(), /0:45 /);
});

test('Stop and Home rewind after playback even with the previous seek at zero', async (t) => {
  const { operator, screen } = await setup(t);
  const initial = await screen.locator('.prompter-lines').evaluate((el) => el.style.transform);
  for (const title of ['Стоп и в начало', 'Home']) {
    await operator.locator('.play').click();
    await operator.waitForFunction(() => Number(document.querySelector('.seek').value) > 5);
    await operator.getByTitle(title, { exact: true }).click();
    await operator.waitForFunction(() => document.querySelector('.seek').value === '0');
    // Окна рисуют независимо. Проверяем подтверждение перемотки на самом экране.
    await screen.waitForFunction(
      (start) => document.querySelector('.prompter-lines').style.transform === start,
      initial,
      { timeout: 1500 },
    );
    assert.equal((await getState(operator)).playing, false);
  }
});

test('immediate Play publishes the draft once and stays running past autosave', async (t) => {
  const { operator, screen } = await setup(t);
  await operator.locator('textarea').fill('Новая редакция. ' + script);
  await operator.locator('.play').click();
  await delay(600);
  assert.equal((await getState(operator)).playing, true);
  assert.match(await screen.locator('.prompter-lines').innerText(), /Новая/);
  assert.equal(await operator.locator('textarea').isEditable(), false);
  await operator.locator('.play').click();
  await operator.waitForFunction(() => !document.querySelector('textarea').readOnly);
});

test('autosave keeps edits off the live screen and its preview until Apply', async (t) => {
  const { operator, screen } = await setup(t);
  await operator.locator('textarea').fill('Черновик');
  await delay(550);
  assert.equal(await operator.evaluate(() => localStorage.getItem('telesufler:draft')), 'Черновик');
  assert.equal((await getState(operator)).text, script);
  assert.match(await operator.locator('.preview-lines').innerText(), /Один/);
  await operator.getByRole('button', { name: /Применить/ }).click();
  await screen.getByText('Черновик', { exact: true }).waitFor();
});

test('closing the screen pauses playback and reopening restores the reported position', async (t) => {
  const { operator, screen, open } = await setup(t);
  await operator.locator('.play').click();
  await operator.waitForFunction(() => Number(document.querySelector('.seek').value) > 10);
  await Promise.all([
    screen.waitForEvent('close', { timeout: 5000 }),
    operator.getByText('Закрыть суфлер', { exact: true }).click(),
  ]);
  const state = await getState(operator);
  assert.equal(state.playing, false);
  assert.ok(state.scrollPx > 0);
  const reopened = await open();
  await reopened.waitForFunction(
    (px) =>
      Math.abs(
        innerHeight * 0.7 -
          new DOMMatrix(getComputedStyle(document.querySelector('.prompter-lines')).transform).m42 -
          px,
      ) < 1,
    state.scrollPx,
  );
});

test('Home cancels a pending countdown', async (t) => {
  const { operator } = await setup(t, script, { countdown: 3 });
  await operator.locator('.play').click();
  await operator.waitForFunction(() => document.querySelector('.play').textContent.includes('3'));
  await operator.keyboard.press('Home');
  await operator.waitForFunction(() => !document.querySelector('textarea').readOnly);
  assert.equal((await getState(operator)).countdown, null);
});

test('one word at 20 wpm actually stops after about three seconds', async (t) => {
  const { operator, screen } = await setup(t, 'Привет');
  await operator.locator('.play').click();
  await screen.locator('.playback-indicator.active').waitFor();
  const start = Date.now();
  await screen.locator('.playback-indicator.active').waitFor({ state: 'hidden', timeout: 5000 });
  assert.ok(Math.abs(Date.now() - start - 3000) < 800);
  await operator.waitForFunction(() =>
    document.querySelector('.progress-label').textContent.includes('100%'),
  );
});

test('paused speed changes recalculate the remaining time without moving the text', async (t) => {
  const { operator, screen } = await setup(t);
  await operator.getByTitle('End', { exact: true }).click();
  await operator.waitForFunction(() =>
    document.querySelector('.progress-label').textContent.includes('100%'),
  );
  await screen.keyboard.press('Home');
  await operator.waitForFunction(() => document.querySelector('.seek').value === '0');
  await screen.keyboard.press('ArrowUp');
  await operator.waitForFunction(() =>
    document.querySelector('.progress-time').textContent.includes('0:43'),
  );
  assert.equal((await getState(operator)).scrollPx, 0);
});

test('the last settings change in a burst reaches disk', async (t) => {
  const { operator, profile } = await setup(t);
  await operator.evaluate(async () => {
    const api = window.prompterApi;
    const { settings } = await api.getState();
    api.patchState({ settings: { ...settings, wpm: 24 } });
    api.patchState({ settings: { ...settings, wpm: 36 } });
  });
  await delay(550);
  const saved = JSON.parse(await readFile(join(profile, 'prompter-state.json'), 'utf8'));
  assert.equal(saved.settings.wpm, 36);
});

test('starting from the operator with an empty draft never leaves the player running', async (t) => {
  const { operator } = await setup(t);
  await operator.locator('textarea').fill('   ');
  await operator.locator('.play').focus();
  await operator.keyboard.press('Space');
  await operator.getByText('Сценарий пуст').waitFor();
  assert.equal((await getState(operator)).playing, false);
});

test('a late position report cannot undo Stop', async (t) => {
  const { operator, screen } = await setup(t);
  const old = await getState(operator);
  await operator.getByTitle('Стоп и в начало').click();
  await screen.evaluate(
    (seekId) =>
      window.prompterApi.reportScroll({
        seekId,
        scrollPx: 250,
        maxScroll: 500,
        viewportW: 1280,
        viewportH: 720,
        pxPerSec: 10,
      }),
    old.seekId,
  );
  assert.equal((await getState(screen)).scrollPx, 0);
  await delay(150);
  assert.equal(await operator.locator('.seek').inputValue(), '0');
});

test('operator cannot replace a playing script through a delayed patch', async (t) => {
  const { operator, screen } = await setup(t);
  await operator.locator('.play').click();
  await screen.locator('.playback-indicator.active').waitFor();
  await operator.evaluate(() => window.prompterApi.patchState({ text: 'Опоздавшая правка' }));
  const state = await getState(operator);
  assert.equal(state.text, script);
  assert.equal(state.playing, true);
});

test('a 300 word script shows 15:00 at 20 wpm and 2:30 at 120 wpm', async (t) => {
  const { operator } = await setup(t, (script + ' ').repeat(20));
  assert.match(await operator.locator('.progress-time').innerText(), /15:00 /);
  await operator.evaluate(async () => {
    const api = window.prompterApi;
    const { settings } = await api.getState();
    api.patchState({ settings: { ...settings, wpm: 120 } });
  });
  await operator.waitForFunction(() =>
    document.querySelector('.progress-time').textContent.includes('2:30 '),
  );
});

test('a short script is visible at its starting position', async (t) => {
  const { screen } = await setup(t, 'Привет');
  const visible = await screen.locator('.line.active').evaluate((line) => {
    const rect = line.getBoundingClientRect();
    return line.contains(
      document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2),
    );
  });
  assert.equal(visible, true);
});

test('moving the reading line does not start playback', async (t) => {
  const { screen } = await setup(t, script, { showReadingLine: true });
  const rect = await screen.locator('.reading-line').boundingBox();
  await screen.mouse.move(150, rect.y + 1);
  await screen.mouse.down();
  await screen.mouse.move(150, rect.y - 40, { steps: 5 });
  await screen.mouse.up();
  const state = await getState(screen);
  assert.ok(state.settings.readingLinePos < 60);
  assert.equal(state.playing, false);
});

test('reverse runs back to zero, stops, then Home restores forward direction', async (t) => {
  const { operator, screen } = await setup(t, 'Привет', { wpm: 40 });
  await operator.getByTitle('End', { exact: true }).click();
  await screen.keyboard.press('r');
  await operator.waitForFunction(
    () =>
      document.querySelector('[aria-label="Обратный ход"]')?.getAttribute('aria-pressed') ===
      'true',
  );
  await operator.locator('.play').click();
  await operator.waitForFunction(
    () =>
      Number(document.querySelector('.seek').value) > 5 &&
      +document.querySelector('.seek').value < +document.querySelector('.seek').max - 10,
  );
  await screen.locator('.playback-indicator.active').waitFor({ state: 'hidden' });
  await operator.waitForFunction(() => document.querySelector('.seek').value === '0');
  await operator.getByTitle('Стоп и в начало').click();
  assert.equal((await getState(operator)).reverse, false);
});

test('pedal and preview wheel change tempo without interrupting playback', async (t) => {
  const { operator, screen } = await setup(t);
  await screen.keyboard.press('PageDown');
  await screen.locator('.playback-indicator.active').waitFor();
  await operator.locator('.preview').dispatchEvent('wheel', { deltaY: -120 });
  await operator.waitForFunction(
    async () => (await window.prompterApi.getState()).settings.wpm > 20,
  );
  assert.equal((await getState(operator)).playing, true);
  await operator.keyboard.press('PageDown');
  await screen.locator('.playback-indicator.active').waitFor({ state: 'hidden' });
});

test('learned keyboard and MIDI controls operate the same transport', async (t) => {
  const { operator, screen } = await setup(t);
  await operator.getByRole('button', { name: 'Пульт', exact: true }).click();
  await operator.getByRole('button', { name: 'Назначить клавишу' }).click();
  await operator.keyboard.press('F8');
  await operator.keyboard.press('F8');
  await screen.locator('.playback-indicator.active').waitFor();
  await operator.evaluate(() => {
    window.port = { id: 'pedal', name: 'Педаль', state: 'connected' };
    Object.defineProperty(navigator, 'requestMIDIAccess', {
      value: async () => ({ inputs: new Map([['pedal', window.port]]) }),
    });
  });
  await operator.getByText('Подключить MIDI', { exact: true }).click();
  await operator.getByText('Назначить MIDI', { exact: true }).click();
  const note = () =>
    operator.evaluate(() => window.port.onmidimessage({ data: new Uint8Array([144, 48, 100]) }));
  await note();
  assert.equal((await getState(operator)).playing, true);
  await note();
  await screen.locator('.playback-indicator.active').waitFor({ state: 'hidden' });
});
test('playlists retain scripts, order and navigation after reload without leaking notes', async (t) => {
  const { operator, screen } = await setup(t);
  const tab = async (name) => operator.getByRole('button', { name, exact: true }).click();
  await tab('Плейлисты');
  await operator.getByPlaceholder('Новый плейлист').fill('Эфир');
  await tab('Создать');
  await operator.getByPlaceholder('Название сценария').fill('Новости');
  await tab('Добавить черновик');
  await tab('Сценарий');
  await operator.locator('textarea.script-input').fill('Вторая часть выпуска.');
  await tab('Плейлисты');
  await operator.getByPlaceholder('Название сценария').fill('Погода');
  await tab('Добавить черновик');
  await tab('Выше · Погода');
  await tab('Открыть · Погода');
  await screen.getByText('Вторая', { exact: true }).waitFor();
  await tab('Следующий');
  await screen.locator('.line').filter({ hasText: 'Один' }).first().waitFor();
  await tab('Сценарий');
  await operator.getByPlaceholder('Пометка оператора').fill('Пауза для гостя');
  await operator.getByLabel('Цвет маркера').selectOption({ label: 'Красный' });
  await tab('Поставить маркер');
  await operator.locator('.cue-pin').waitFor();
  assert.doesNotMatch(await screen.locator('body').innerText(), /Пауза для гостя/);
  await operator.reload();
  await operator.locator('.cue-pin').waitFor();
  await tab('Плейлисты');
  assert.deepEqual(await operator.locator('.script-name').allTextContents(), ['Погода', 'Новости']);
  await tab('Предыдущий');
  await screen.getByText('Вторая', { exact: true }).waitFor();
  await operator.locator('.cue-pin').waitFor({ state: 'detached' });
});

test('presenter profile restores font and tempo after reload', async (t) => {
  const { operator } = await setup(t);
  const tab = async (name) => operator.getByRole('button', { name, exact: true }).click();
  await tab('Настройки');
  await operator.getByPlaceholder('Имя ведущего').fill('Анна');
  await tab('Сохранить профиль');
  await operator.getByRole('button', { name: 'Выбрать · Анна' }).waitFor();
  await operator.evaluate(async () => {
    const api = window.prompterApi;
    const { settings } = await api.getState();
    api.patchState({ settings: { ...settings, fontSize: 94, wpm: 146 } });
  });
  await operator.reload();
  await tab('Настройки');
  assert.equal((await getState(operator)).settings.wpm, 146);
  await tab('Выбрать · Анна');
  const { settings } = await getState(operator);
  assert.equal(settings.wpm, 20);
  assert.equal(settings.fontSize, 46);
});

test('reloading the operator restores the timer and position on pause', async (t) => {
  const { operator } = await setup(t);
  await operator.reload();
  await operator.waitForFunction(() =>
    document.querySelector('.progress-time')?.textContent.includes('0:45'),
  );
});

test('a corrupt state file does not overwrite the valid backup on recovery', async (t) => {
  const { profile, operator } = await setup(t, script, {}, true);
  assert.equal((await getState(operator)).text, script);
  await delay(550);
  const bak = JSON.parse(await readFile(join(profile, 'prompter-state.json.bak'), 'utf8'));
  assert.equal(bak.text, script);
});

test('simulated removal of the output pauses and closes the screen', async (t) => {
  const { app, operator } = await setup(t);
  await operator.locator('.play').click();
  await app.evaluate(({ screen }) => {
    const displays = screen.getAllDisplays;
    try {
      screen.getAllDisplays = () => [];
      screen.emit('display-removed', {}, screen.getPrimaryDisplay());
    } finally {
      screen.getAllDisplays = displays;
    }
  });
  await operator.getByText('Открыть в окне', { exact: true }).waitFor();
  assert.equal((await getState(operator)).playing, false);
});

test('renderer failure pauses and allows a clean reopen', async (t) => {
  const { operator, app, open } = await setup(t);
  await operator.locator('.play').click();
  await app.evaluate(({ BrowserWindow }) => {
    const output = BrowserWindow.getAllWindows().find((w) =>
      w.webContents.getURL().endsWith('/prompter.html'),
    );
    output.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 });
  });
  await operator.getByText('Открыть в окне', { exact: true }).waitFor();
  assert.equal((await getState(operator)).playing, false);
  await open();
});

test('window resizing keeps the preview aligned and the active line in view', async (t) => {
  const { app, operator, screen } = await setup(
    t,
    'Текст для проверки масштаба окна. '.repeat(200),
  );
  await operator.evaluate(() => window.prompterApi.patchState({ scrollPx: 900 }));
  for (const [w, h] of [
    [640, 480],
    [960, 540],
    [800, 620],
  ]) {
    await app.evaluate(
      ({ BrowserWindow }, [width, height]) => {
        const output = BrowserWindow.getAllWindows().find((w) =>
          w.webContents.getURL().endsWith('/prompter.html'),
        );
        output.setContentSize(width, height);
      },
      [w, h],
    );
    await screen.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, [w, h]);
    await operator.waitForFunction((ratio) => {
      const box = document.querySelector('.preview-screen')?.getBoundingClientRect();
      return box && Math.abs(box.width / box.height - ratio) < 0.02;
    }, w / h);
    const active = await screen.locator('.line.active').innerText();
    await operator.waitForFunction(
      (v) => document.querySelector('.preview-line.active')?.textContent.trim() === v,
      active.trim(),
    );
  }
});

test('200k character script scrolls continuously with a bounded visible range', async (t) => {
  const seconds = Number(process.env.TELESUFLER_SOAK_SECONDS || 5);
  assert.ok(Number.isInteger(seconds) && seconds > 0 && seconds <= 14400);
  const text = 'Раз два три четыре. '.repeat(10000);
  assert.equal(text.length, 200000);
  const { operator, screen } = await setup(t, text, { wpm: 120 });
  await operator.locator('.play').click();
  let last = 0;
  for (let n = 0; n < seconds; n++) {
    await delay(1000);
    const state = await getState(operator);
    assert.ok(state.playing && state.scrollPx > last, 'scroll stalled at ' + n + 's');
    assert.ok((await screen.locator('.line').count()) < 100);
    last = state.scrollPx;
  }
  await operator.getByTitle('Стоп и в начало').click();
  await operator.waitForFunction(() => document.querySelector('.seek').value === '0');
});

test('operator controls fit the minimum window with the preview visible', async (t) => {
  const { app, operator } = await setup(t);
  const capture = async (name) => {
    if (process.env.TELESUFLER_SCREENSHOTS) {
      await operator.screenshot({
        scale: 'css',
        path: join(process.env.TELESUFLER_SCREENSHOTS, name + '.png'),
      });
    }
  };
  await capture('operator');
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()
      .find((w) => w.webContents.getURL().endsWith('/operator.html'))
      .setSize(940, 600);
  });
  await operator.waitForFunction(() => innerWidth <= 940);
  await delay(200);
  for (const name of ['Сценарий', 'Настройки', 'Пульт', 'Плейлисты']) {
    await operator.getByRole('button', { name, exact: true }).click();
    await capture(name);
    const layout = await operator.evaluate(() => {
      const view = document.querySelector('.preview-screen').getBoundingClientRect();
      const deck = document.querySelector('.deck').getBoundingClientRect();
      const stack = document.querySelector('.stack:not([hidden])');
      return {
        visible: view.height > 150 && view.bottom <= deck.top + 1 && deck.bottom <= innerHeight,
        overflow: Math.max(
          stack.scrollWidth - stack.clientWidth,
          document.querySelector('.deck').scrollWidth - document.querySelector('.deck').clientWidth,
        ),
      };
    });
    assert.ok(layout.visible, name);
    assert.ok(layout.overflow <= 1, name + ' overflow ' + layout.overflow);
  }
});

test('jumping to a colored marker restores the reading fragment after reflow', async (t) => {
  const text = Array.from({ length: 1200 }, (_, i) => 'Фраза' + String(i).padStart(4, '0')).join(
    ' ',
  );
  const { operator, screen } = await setup(t, text);
  await operator.evaluate(() => window.prompterApi.patchState({ scrollPx: 1900 }));
  await operator.waitForFunction(() => document.querySelector('.seek').value === '1900');
  await screen.waitForFunction(
    () => Number(document.querySelector('.line.active')?.id.slice(5)) > 10,
  );
  const original = await screen.locator('.line.active').innerText();
  await operator.getByPlaceholder('Пометка оператора').fill('Отбивка');
  await operator.getByLabel('Цвет маркера').selectOption({ label: 'Красный' });
  await operator.getByText('Поставить маркер', { exact: true }).click();
  const pin = operator.getByRole('button', { name: 'Перейти · Отбивка' });
  assert.equal(await pin.evaluate((el) => el.style.backgroundColor), 'rgb(255, 121, 121)');
  await operator.getByTitle('Стоп и в начало').click();
  await operator.waitForFunction(() => document.querySelector('.seek').value === '0');
  await operator.evaluate(async () => {
    const api = window.prompterApi;
    const { settings } = await api.getState();
    api.patchState({ settings: { ...settings, fontSize: 63 } });
  });
  await screen.waitForFunction(() => document.querySelector('.line').style.fontSize === '63px');
  await pin.click();
  await operator.waitForFunction(() => Number(document.querySelector('.seek').value) > 1900);
  await screen.waitForFunction(
    (words) =>
      document
        .querySelector('.line.active')
        ?.innerText.trim()
        .split(/\s+/)
        .some((w) => words.includes(w)),
    original.trim().split(/\s+/),
  );
});

test('matching introductions do not share playback position across scripts', async (t) => {
  const prefix = script.repeat(3);
  const { operator } = await setup(t, prefix + 'A');
  await operator.evaluate(() => window.prompterApi.patchState({ scrollPx: 230 }));
  await operator.waitForFunction(() => document.querySelector('.seek').value === '230');
  await operator.locator('.script-input').fill(prefix + 'B');
  await operator.getByRole('button', { name: /Применить/ }).click();
  assert.equal((await getState(operator)).scrollPx, 0);
});

test('a running session checkpoints progress for restart recovery', async (t) => {
  const { operator, profile } = await setup(t);
  await operator.locator('.play').click();
  await delay(6300);
  const disk = JSON.parse(await readFile(join(profile, 'prompter-state.json'), 'utf8'));
  assert.ok(disk.scrollPx > 20);
});

test('draft and output show the same duration in minutes and seconds', async (t) => {
  const { operator } = await setup(t);
  assert.match(await operator.locator('.stats-row').innerText(), /0:45/);
});
