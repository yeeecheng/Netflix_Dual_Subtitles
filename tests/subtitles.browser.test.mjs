import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const build = new URL('../.output/chrome-mv3/content-scripts/', import.meta.url);
const origin = 'https://www.netflix.com';
const captionsHost = 'caption-fixture.nflxvideo.net';
let browser;
const messages = JSON.parse(await readFile(
  new URL('../public/_locales/zh_TW/messages.json', import.meta.url), 'utf8',
));

const fixture = `<!doctype html>
<html lang="zh-TW">
<head><meta charset="utf-8">
<style>
  body { margin: 0; background: #111; }
  #player { width: 850px; height: 470px; position: relative; }
  video { width: 100%; height: 100%; }
  [data-uia="selector-audio-subtitle"] { display: flex; position: absolute; bottom: 0; right: 0; z-index: 2; background: #333; }
  [data-uia="selector-audio-subtitle"] > div { width: 200px; }
  h3 { margin: 0; padding: 10px 24px; color: white; }
  ul { list-style: none; margin: 0; padding: 0; max-height: 144px; overflow: auto; }
  li > div > div { font: 16px/36px sans-serif; margin-left: 24px; }
</style></head>
<body><div id="player"><video></video><div class="player-timedtext">Primary</div></div></body>
</html>`;

before(async () => {
  browser = await chromium.launch(process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH }
    : { channel: process.env.TEST_BROWSER ?? 'chrome' });
});

after(async () => { await browser?.close(); });

async function setup(t, preference, responses = {}) {
  const context = await browser.newContext();
  t.after(() => context.close());

  const requested = [];
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === origin && url.pathname.startsWith('/watch/')) {
      await route.fulfill({ contentType: 'text/html', body: fixture });
    } else if (url.hostname === captionsHost) {
      const token = url.searchParams.get('t');
      requested.push(token);
      const response = typeof responses[token] === 'function'
        ? await responses[token]() : responses[token];
      if (response === 'background') {
        await route.abort();
        return;
      }
      await route.fulfill({
        contentType: 'application/ttml+xml',
        headers: { 'access-control-allow-origin': origin },
        body: response ?? `<tt xmlns="http://www.w3.org/ns/ttml"><body><div><p begin="1s" end="3s">${token}</p></div></body></tt>`,
      });
    } else {
      await route.abort();
    }
  });

  await context.addInitScript(({ storedPreference, messages }) => {
    window.savedPreference = storedPreference;
    window.pendingBackground = new Map();
    window.browser = {
      i18n: {
        getMessage: (key, language) => messages[key].message.replace('$language$', () => language ?? ''),
      },
      runtime: {
        id: 'fixture-extension',
        sendMessage: ({ url }) => new Promise((resolve) => {
          const token = new URL(url).searchParams.get('t');
          window.pendingBackground.set(token, resolve);
        }),
      },
      storage: { onChanged: { addListener() {}, removeListener() {} }, local: {
        get: async () => ({ secondarySubtitlePreference: window.savedPreference }),
        set: async ({ secondarySubtitlePreference }) => { window.savedPreference = secondarySubtitlePreference; },
      } },
    };
  }, { storedPreference: preference, messages });
  await context.addInitScript({ path: fileURLToPath(new URL('subtitle-source.js', build)) });

  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(origin + '/watch/111');
  await page.evaluate((host) => {
    let movieId = '111';
    let tracks = [];
    let timedText = [];
    let currentTrack;
    let currentTime = 2;
    window.nativeTrackChanges = [];
    const player = {
      getMovieId: () => movieId,
      getTimedTextTrackList: () => tracks,
      getTimedTextTrack: () => currentTrack,
      setTimedTextTrack: async (track) => {
        window.nativeTrackChanges.push({
          id: track.trackId,
          masked: getComputedStyle(document.querySelector('.player-timedtext')).opacity === '0',
        });
        if (track.defer) {
          await new Promise(resolve => { window.completeNativeSwitch = resolve; });
        }
        if (track.fail) throw new Error('Fixture track switch failed');
        currentTrack = track;
        document.querySelector('.player-timedtext').textContent = track.displayName;
        if (track.lazy) {
          await new Promise(resolve => setTimeout(resolve, 60));
          timedText.push({ type: 'timedtext', trackId: track.trackId, urls: [
            { url: 'https://' + host + '/?t=' + movieId + '-' + track.bcp47 },
          ] });
        }
      },
    };
    window.netflix = { appContext: { state: { playerApp: {
      getAPI: () => ({ videoPlayer: {
        getAllPlayerSessionIds: () => ['current', 'preload'],
        getVideoPlayerBySessionId: id => {
          if (id !== 'current') return { getMovieId: () => '999' };
          return window.freshPlayerWrapper ? { ...player } : player;
        },
      } }),
      getState: () => ({ videoPlayer: { cadmiumPlayerRepository: { playersById: {
        current: { timedText },
      } } } }),
    } } } };

    const video = document.querySelector('video');
    Object.defineProperty(video, 'currentTime', { get: () => currentTime });
    Object.defineProperty(video, 'readyState', { get: () => HTMLMediaElement.HAVE_METADATA });
    window.turnNativeCaptionsOff = () => { currentTrack = null; };
    window.setPlaybackTime = (time) => {
      currentTime = time;
      video.dispatchEvent(new Event('seeked'));
    };

    window.openFixtureTitle = (id, choices, delayed = false) => {
      movieId = id;
      timedText = [];
      history.pushState({}, '', '/watch/' + id);
      document.querySelector('[data-uia="selector-audio-subtitle"]')?.remove();
      const menu = document.createElement('div');
      menu.dataset.uia = 'selector-audio-subtitle';
      menu.innerHTML = '<div><h3>音訊</h3></div><div><h3>字幕</h3><ul></ul></div>';
      const list = menu.querySelector('ul');
      const primary = { trackId: 'primary', bcp47: 'zh-Hant', displayName: '中文（繁體）' };
      currentTrack = primary;
      const rows = [{ displayName: '關閉' }, primary, ...choices];
      for (const { displayName } of rows) {
        const row = document.createElement('li');
        row.dataset.uia = 'subtitle-item-' + (displayName === primary.displayName ? 'selected-' : '') + displayName;
        row.innerHTML = '<div><div></div></div>';
        row.querySelector('div > div').textContent = displayName;
        list.append(row);
      }
      document.querySelector('#player').append(menu);

      const off = { trackId: 'off', displayName: '關閉', isNoneTrack: true };
      tracks = Array.isArray(delayed) ? [off, primary, ...delayed]
        : delayed ? [] : [off, primary, ...choices];
      window.publishFixtureTracks = () => {
        tracks = [off, primary, ...choices];
        JSON.parse(JSON.stringify({ result: {
          movieId,
          textTracks: choices.map(track => ({
            ...track,
            language: track.bcp47,
            ...(track.lazy ? {} : { downloadables: {
              'imsc1.1': { urls: [{ url: 'https://' + host + '/?t=' + id + '-' + track.bcp47 }] },
            } }),
          })),
        } }));
      };
      if (!delayed) window.publishFixtureTracks();
    };
  }, captionsHost);
  await page.addScriptTag({ path: fileURLToPath(new URL('content.js', build)) });

  return {
    page, requested, errors,
    menu: page.getByRole('region', { name: '副字幕' }),
    open: (id, choices, delayed = false) => page.evaluate(
      ([episode, rows, wait]) => window.openFixtureTitle(episode, rows, wait),
      [id, choices, delayed],
    ),
  };
}

const spanish = { trackId: 'es', bcp47: 'es', displayName: '西班牙語' };
const indonesian = { trackId: 'id', bcp47: 'id', displayName: '印尼語', lazy: true };
const french = { trackId: 'fr', bcp47: 'fr', displayName: '法語' };

test('manual choice waits for metadata, displays cues, and never prefetches untouched languages', async (t) => {
  const { page, menu, open, requested, errors } = await setup(t);
  await open('111', [spanish, french], true);
  await menu.getByRole('button', { name: '西班牙語', exact: true }).click();
  await menu.getByRole('status').getByText('正在載入副字幕：西班牙語').waitFor();
  assert.deepEqual(requested, []);

  await page.evaluate(() => window.publishFixtureTracks());
  await page.getByText('111-es', { exact: true }).waitFor();
  await menu.getByRole('button', { name: '西班牙語', pressed: true }).waitFor();
  await page.evaluate(() => window.setPlaybackTime(4));
  await page.getByText('111-es', { exact: true }).waitFor({ state: 'hidden' });
  await menu.getByText('副字幕已載入，此刻無字幕').waitFor();
  await page.evaluate(() => window.setPlaybackTime(2));
  await page.getByText('111-es', { exact: true }).waitFor();

  await menu.getByRole('button', { name: '關閉', exact: true }).click();
  await menu.getByRole('button', { name: '關閉', pressed: true }).waitFor();
  await menu.getByRole('button', { name: '西班牙語', exact: true }).click();
  await page.getByText('111-es', { exact: true }).waitFor();
  assert.deepEqual(requested, ['111-es']);
  assert.deepEqual(errors, []);
});

test('an unavailable preference is restored on supported titles, and lazy selection restores the primary', async (t) => {
  const { page, menu, open, requested, errors } = await setup(t, {
    id: '西班牙語', label: '西班牙語', language: 'es',
  });
  await open('111', [spanish, french]);
  await page.getByText('111-es', { exact: true }).waitFor();

  await open('112', [spanish, french]);
  await page.getByText('112-es', { exact: true }).waitFor();
  await menu.getByRole('button', { name: '西班牙語', pressed: true }).waitFor();

  await open('222', [french]);
  await menu.getByRole('status').getByText('本影片未提供「西班牙語」副字幕。').waitFor();
  await menu.getByRole('button', { name: '關閉', pressed: true }).waitFor();

  await open('333', [spanish, french, indonesian]);
  await page.getByText('333-es', { exact: true }).waitFor();
  await menu.getByRole('button', { name: '西班牙語', pressed: true }).waitFor();
  await menu.getByRole('button', { name: '印尼語', exact: true }).click();
  await page.getByText('333-id', { exact: true }).waitFor();
  await menu.getByRole('button', { name: '印尼語', pressed: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.nativeTrackChanges), [
    { id: 'id', masked: true },
    { id: 'primary', masked: true },
  ]);
  assert.deepEqual(requested, ['111-es', '112-es', '333-es','333-id']);
  assert.deepEqual(errors, []);
});

test('subtitles follow the playback video when another video remains on the page', async (t) => {
  const { page, menu, open, errors } = await setup(t);
  await open('111', [spanish]);
  await page.evaluate(() => {
    const oldVideo = document.querySelector('video');
    const preview = document.createElement('div');
    preview.hidden = true;
    document.body.prepend(preview);
    preview.append(oldVideo);

    const playbackVideo = document.createElement('video');
    Object.defineProperty(playbackVideo, 'currentTime', { get: () => 2 });
    document.querySelector('#player').prepend(playbackVideo);
    window.setPlaybackTime(40);
  });
  await menu.getByRole('button', { name: '西班牙語', exact: true }).click();
  await page.getByText('111-es', { exact: true }).waitFor();
  assert.deepEqual(errors, []);
});

test('invalid or empty subtitle data leaves the last working selection active', async (t) => {
  const { page, menu, open } = await setup(t, undefined, {
    '111-fr': '<tt xmlns="http://www.w3.org/ns/ttml"><body/></tt>',
  });
  await open('111', [spanish, french]);
  await menu.getByRole('button', { name: '西班牙語', exact: true }).click();
  await page.getByText('111-es', { exact: true }).waitFor();

  await menu.getByRole('button', { name: '法語', exact: true }).click();
  await menu.getByText('副字幕下載或讀取失敗，可再選一次。').waitFor();
  await menu.getByRole('button', { name: '西班牙語', pressed: true }).waitFor();
  assert.equal(await page.getByText('111-es', { exact: true }).isVisible(), true);
});

test('a late background response cannot replace a newer selection or appear in a different title', async (t) => {
  const { page, menu, open, errors } = await setup(t, undefined, {
    '111-es': 'background',
    '111-fr': 'background',
  });
  const resolveBackground = (token) => page.evaluate((key) => {
    const resolve = window.pendingBackground.get(key);
    resolve({ xml: `<tt><body><p begin="0s" end="4s">${key}</p></body></tt>` });
  }, token);
  const waitForBackground = (token) => page.waitForFunction(key => window.pendingBackground.has(key), token);
  const korean = { trackId: 'ko', bcp47: 'ko', displayName: '韓語' };
  await open('111', [spanish, french, korean]);

  await menu.getByRole('button', { name: '西班牙語', exact: true }).click();
  await waitForBackground('111-es');
  await menu.getByRole('button', { name: '韓語', exact: true }).click();
  await page.getByText('111-ko', { exact: true }).waitFor();
  await resolveBackground('111-es');
  assert.equal(await page.getByText('111-es', { exact: true }).count(), 0);
  await menu.getByRole('button', { name: '韓語', pressed: true }).waitFor();

  await menu.getByRole('button', { name: '法語', exact: true }).click();
  await waitForBackground('111-fr');
  await open('222', [french, korean]);
  await page.getByText('222-ko', { exact: true }).waitFor();
  await resolveBackground('111-fr');
  assert.equal(await page.getByText('111-fr', { exact: true }).count(), 0);
  assert.equal(await page.getByText('111-ko', { exact: true }).count(), 0);
  assert.deepEqual(errors, []);
});

test('a saved choice that cannot load is shown as off rather than as loaded', async (t) => {
  const { menu, open, page } = await setup(t, {
    id: '法語', label: '法語', language: 'fr',
  }, { '111-fr': '<tt/>' });
  await open('111', [french]);
  await menu.getByText('副字幕下載或讀取失敗，可再選一次。').waitFor();
  await menu.getByRole('button', { name: '關閉', pressed: true }).waitFor();
  assert.equal(await page.evaluate(() => window.savedPreference.id), '法語');
});

test('switching two on-demand languages keeps the original primary selection', async (t) => {
  const { page, menu, open, requested } = await setup(t);
  const thai = { trackId: 'th', bcp47: 'th', displayName: '泰語', lazy: true };
  await open('111', [indonesian, thai]);
  await menu.getByRole('button', { name: '印尼語', exact: true }).click();
  await page.getByText('111-id', { exact: true }).waitFor();
  await menu.getByRole('button', { name: '泰語', exact: true }).click();
  await page.getByText('111-th', { exact: true }).waitFor();
  assert.equal(await page.getByText('111-id', { exact: true }).count(), 0);

  await menu.getByRole('button', { name: '印尼語', exact: true }).click();
  await page.getByText('111-id', { exact: true }).waitFor();
  assert.deepEqual(requested, ['111-id', '111-th']);
  assert.deepEqual(await page.evaluate(() => window.nativeTrackChanges.map(({ id }) => id)), [
    'id', 'primary', 'th', 'primary',
  ]);
});

test('an on-demand secondary track can load while Netflix primary captions are off', async (t) => {
  const { page, menu, open } = await setup(t);
  await open('111', [indonesian]);
  await page.evaluate(() => window.turnNativeCaptionsOff());
  await menu.getByRole('button', { name: '印尼語', exact: true }).click();
  await page.getByText('111-id', { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.nativeTrackChanges.map(({ id }) => id)), ['id', 'off']);
});

test('malformed selection and result events do not interrupt a valid download', async (t) => {
  const started = Promise.withResolvers();
  const download = Promise.withResolvers();
  t.after(() => download.resolve(''));
  const { page, menu, open, errors } = await setup(t, undefined, {
    '111-es': () => {
      started.resolve();
      return download.promise;
    },
  });
  await open('111', [spanish]);
  await page.evaluate(() => {
    window.addEventListener('netflix-dual-subtitles:select', ({ detail }) => {
      if (detail?.label) window.fixtureSelection = detail;
    });
  });
  await menu.getByRole('button', { name: '西班牙語', exact: true }).click();
  await started.promise;
  await page.evaluate(() => {
    const { requestId, episodeId } = window.fixtureSelection;
    for (const detail of [null, { requestId: requestId + 1, label: {}, episodeId }]) {
      window.dispatchEvent(new CustomEvent('netflix-dual-subtitles:select', { detail }));
    }
    for (const detail of [
      { requestId, episodeId, status: 'success', xml: 42 },
      { requestId, episodeId, status: 'fallback', fallbackUrl: 'https://example.com/' },
      { requestId, episodeId, status: 'pending', reason: 'unknown', error: 'malformed reason' },
    ]) {
      window.dispatchEvent(new CustomEvent('netflix-dual-subtitles:result', { detail }));
    }
  });
  download.resolve('<tt><body><p begin="1s" end="3s">valid subtitle</p></body></tt>');
  await page.getByText('valid subtitle', { exact: true }).waitFor();
  assert.deepEqual(errors, []);
});

test('a slow player switch retries, restores the primary when it settles and permits another lazy choice', async (t) => {
  const { page, menu, open, requested, errors } = await setup(t);
  const korean = { trackId: 'ko', bcp47: 'ko', displayName: '韓語', lazy: true };
  await open('111', [{ ...indonesian, defer: true }, korean, french]);
  await page.evaluate(() => {
    window.addEventListener('netflix-dual-subtitles:result', ({ detail }) => {
      if (detail.status === 'pending') window.pendingPlayerOperation = true;
    });
  });
  await menu.getByRole('button', { name: '印尼語', exact: true }).click();
  await page.locator('[data-dual-subtitle-snapshot]').first().waitFor();
  await page.waitForFunction(() => Boolean(window.completeNativeSwitch));
  await menu.getByRole('button', { name: '韓語', exact: true }).click();
  await page.waitForFunction(() => window.pendingPlayerOperation);
  await menu.getByRole('status').getByText('正在載入副字幕：韓語').waitFor();
  await page.locator('[data-dual-subtitle-snapshot]').first().waitFor({ state: 'detached' });
  assert.deepEqual(await page.evaluate(() => window.nativeTrackChanges.map(({ id }) => id)), ['id']);

  await menu.getByRole('button', { name: '法語', exact: true }).click();
  await page.getByText('111-fr', { exact: true }).waitFor();
  await page.evaluate(() => window.completeNativeSwitch());
  await page.waitForFunction(() => window.nativeTrackChanges.at(-1)?.id === 'primary');
  assert.equal(await page.locator('.player-timedtext').textContent(), '中文（繁體）');
  await menu.getByRole('button', { name: '法語', pressed: true }).waitFor();

  await menu.getByRole('button', { name: '韓語', exact: true }).click();
  await page.getByText('111-ko', { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.nativeTrackChanges.map(({ id }) => id)),
    ['id', 'primary', 'ko', 'primary']);
  assert.deepEqual(requested, ['111-fr', '111-ko']);
  assert.deepEqual(errors, []);
});

test('the primary track is restored when Netflix returns fresh wrappers for the same session', async (t) => {
  const { page, menu, open, errors } = await setup(t);
  await page.evaluate(() => { window.freshPlayerWrapper = true; });
  await open('111', [indonesian]);
  await menu.getByRole('button', { name: '印尼語', exact: true }).click();
  await page.getByText('111-id', { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.nativeTrackChanges.map(({ id }) => id)), ['id', 'primary']);
  assert.equal(await page.locator('.player-timedtext').textContent(), '中文（繁體）');
  assert.deepEqual(errors, []);
});

test('a rejected player switch releases the mask and permits the next selection', async (t) => {
  const { page, menu, open, errors } = await setup(t);
  await open('111', [{ ...indonesian, fail: true }, french]);
  await menu.getByRole('button', { name: '印尼語', exact: true }).click();
  await page.waitForFunction(() => window.nativeTrackChanges.length > 0);
  await page.locator('[data-dual-subtitle-snapshot]').first().waitFor({ state: 'detached' });
  await menu.getByRole('button', { name: '法語', exact: true }).click();
  await page.getByText('111-fr', { exact: true }).waitFor();
  assert.deepEqual(errors, []);
});

test('an oversized response keeps the previous subtitle and does not retry in the background', async (t) => {
  const oversized = '<tt><body><p begin="1s" end="3s">' + 'x'.repeat(4 * 1024 * 1024) + '</p></body></tt>';
  const { page, menu, open, requested, errors } = await setup(t, undefined, { '111-fr': oversized });
  await open('111', [spanish, french]);
  await menu.getByRole('button', { name: '西班牙語', exact: true }).click();
  await page.getByText('111-es', { exact: true }).waitFor();
  await menu.getByRole('button', { name: '法語', exact: true }).click();
  await menu.getByRole('status').getByText('副字幕下載或讀取失敗，可再選一次。').waitFor();
  await page.getByText('111-es', { exact: true }).waitFor();
  assert.deepEqual(requested, ['111-es', '111-fr']);
  assert.equal(await page.evaluate(() => window.pendingBackground.size), 0);
  assert.deepEqual(errors, []);
});

test('turning secondary subtitles off during a temporary switch restores the primary track', async (t) => {
  const { page, menu, open, requested, errors } = await setup(t);
  await open('111', [spanish, { ...indonesian, defer: true }]);
  await menu.getByRole('button', { name: '西班牙語', exact: true }).click();
  await page.getByText('111-es', { exact: true }).waitFor();
  await menu.getByRole('button', { name: '印尼語', exact: true }).click();
  await page.waitForFunction(() => Boolean(window.completeNativeSwitch));
  await menu.getByRole('button', { name: '關閉', exact: true }).click();
  await page.evaluate(() => window.completeNativeSwitch());
  await page.locator('[data-dual-subtitle-snapshot]').first().waitFor({ state: 'detached' });
  await menu.getByRole('button', { name: '關閉', pressed: true }).waitFor();
  assert.equal(await page.getByText('111-es', { exact: true }).isVisible(), false);
  assert.deepEqual(await page.evaluate(() => window.nativeTrackChanges.map(({ id }) => id)), ['id', 'primary']);
  assert.deepEqual(requested, ['111-es']);
  assert.deepEqual(errors, []);
});

test('a listed track without a URL stays pending and retries when its metadata arrives', async (t) => {
  const { page, menu, open, requested } = await setup(t);
  await open('111', [spanish], true);
  await page.evaluate((track) => {
    window.fixturePendingReason = undefined;
    window.addEventListener('netflix-dual-subtitles:result', ({ detail }) => {
      if (detail.status === 'pending') window.fixturePendingReason = detail.reason;
    });
    JSON.parse(JSON.stringify({ result: {
      movieId: '111',
      textTracks: [{ ...track, language: track.bcp47, hydrated: false }],
    } }));
  }, spanish);
  await menu.getByRole('button', { name: '西班牙語', exact: true }).click();
  await page.waitForFunction(() => window.fixturePendingReason === 'resource-unavailable');
  await menu.getByRole('status').getByText('正在載入副字幕：西班牙語').waitFor();
  assert.deepEqual(requested, []);
  await page.evaluate(() => window.publishFixtureTracks());
  await page.getByText('111-es', { exact: true }).waitFor();
  assert.deepEqual(requested, ['111-es']);
});

test('a partial track list on the next title does not disable the saved language', async (t) => {
  const { page, menu, open, requested, errors } = await setup(t);
  await open('111', [spanish, french]);
  await menu.getByRole('button', { name: '西班牙語', exact: true }).click();
  await page.getByText('111-es', { exact: true }).waitFor();
  await page.evaluate(() => {
    window.addEventListener('netflix-dual-subtitles:result', ({ detail }) => {
      if (detail.episodeId === '222') window.nextTitleResult = detail;
    });
  });
  await open('222', [spanish, french], [french]);
  await page.waitForFunction(() => window.nextTitleResult?.reason === 'language-not-listed');
  assert.equal(await page.evaluate(() => window.nextTitleResult.status), 'pending');
  await menu.getByRole('status').getByText('正在載入副字幕：西班牙語').waitFor();
  assert.deepEqual(requested, ['111-es']);
  await menu.getByRole('button', { name: '西班牙語', pressed: true }).waitFor();
  assert.equal(await menu.getByText('本影片未提供「西班牙語」副字幕。').count(), 0);

  await page.evaluate(() => window.publishFixtureTracks());
  await page.getByText('222-es', { exact: true }).waitFor();
  assert.deepEqual(requested, ['111-es', '222-es']);
  assert.deepEqual(errors, []);
});

test('a new catalog restores the saved language after the initial retries end', async (t) => {
  const { page, menu, open, requested } = await setup(t, {
    id: '西班牙語', label: '西班牙語', language: 'es',
  });
  await open('111', [spanish, french], [french]);
  await menu.getByRole('status').getByText('本影片未提供「西班牙語」副字幕。').waitFor();
  await menu.getByRole('button', { name: '關閉', pressed: true }).waitFor();

  await page.evaluate(() => window.publishFixtureTracks());
  await page.getByText('111-es', { exact: true }).waitFor();
  assert.deepEqual(requested, ['111-es']);
});
