import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { startCliHost } from './helpers';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const cliPath = join(repoRoot, 'packages/cli/dist/bin.js');

const DECK = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Options deck</title>
<style>
  .slide { width: 960px; height: 540px; background: #ffffff; position: relative; }
</style>
</head>
<body>
<main data-ppt-deck>
<section class="slide" data-slide-id="s1" data-width="960" data-height="540">
  <h1 data-ppt-el="title" style="position:absolute;left:80px;top:120px">Options deck</h1>
</section>
</main>
</body>
</html>
`;

function errorBar(page: Page): Locator {
  return page.getByTestId('editor-error');
}

function pathInput(page: Page): Locator {
  return page.getByTestId('deck-path');
}

function saveStatus(page: Page): Locator {
  return page.getByTestId('save-status');
}

async function startHostWithDeck(prefix: string) {
  const directory = await mkdtemp(join(tmpdir(), prefix));
  const deckPath = join(directory, 'options.html');
  await writeFile(deckPath, DECK, 'utf8');
  const host = await startCliHost(cliPath, directory, 'options.html');
  return { directory, deckPath, host };
}

test.describe('deck load failure copy', () => {
  test.use({ locale: 'en-US' });

  test(
    'names the moved deck and recovers through the path field',
    { tag: '@feature:editor-load-error' },
    async ({ page }) => {
      test.setTimeout(90_000);
      const { directory, deckPath, host } = await startHostWithDeck(
        'htmlppt-load-error-'
      );
      try {
        await page.goto(host.url);
        await expect(
          page.frameLocator('iframe[title="Slide preview"]').locator('h1')
        ).toContainText('Options deck');
        await expect(errorBar(page)).toHaveCount(0);

        // The deck is moved out from under the running host, the way a
        // reorganized documents directory does.
        await rename(deckPath, join(directory, 'renamed-options.html'));
        await page.reload();

        await expect(errorBar(page)).toContainText('Could not read');
        await expect(errorBar(page)).toContainText(deckPath);
        await expect(errorBar(page)).not.toContainText('(500)');
        await expect(saveStatus(page)).toContainText('Load failed');

        // Rebinding to the deck's new location is the recovery the host cannot
        // perform for itself, so it must stay reachable from this state.
        await pathInput(page).fill(join(directory, 'renamed-options.html'));
        await pathInput(page).press('Enter');

        await expect(errorBar(page)).toHaveCount(0);
        await expect(pathInput(page)).toHaveValue(/renamed-options\.html$/);
        await expect(
          page.frameLocator('iframe[title="Slide preview"]').locator('h1')
        ).toContainText('Options deck');
      } finally {
        await host.stop();
        await rm(directory, { recursive: true, force: true });
      }
    }
  );
});

test.describe('deck load failure recovery through the file chooser', () => {
  test.use({ locale: 'en-US' });

  test(
    'loads the moved deck instead of refusing the chooser',
    { tag: '@feature:editor-load-error' },
    async ({ page }) => {
      test.setTimeout(90_000);
      const { directory, deckPath, host } = await startHostWithDeck(
        'htmlppt-load-error-picker-'
      );
      try {
        await page.goto(host.url);
        await expect(errorBar(page)).toHaveCount(0);

        // The hidden-input fallback is the branch Playwright can drive; the
        // File System Access API path needs a real user gesture.
        await page.addInitScript(() => {
          const scope = window as unknown as Record<string, unknown>;
          Object.defineProperty(scope, 'showOpenFilePicker', {
            configurable: true,
            value: undefined
          });
        });

        const movedPath = join(directory, 'renamed-options.html');
        await rename(deckPath, movedPath);
        await page.reload();
        await expect(errorBar(page)).toContainText('Could not read');

        const chooser = page.waitForEvent('filechooser');
        await page.getByTestId('deck-picker').click();
        await (await chooser).setFiles(movedPath);

        await expect(errorBar(page)).toHaveCount(0);
        await expect(page.getByTestId('standalone-badge')).toBeVisible();
        await expect(
          page.frameLocator('iframe[title="Slide preview"]').locator('h1')
        ).toContainText('Options deck');
      } finally {
        await host.stop();
        await rm(directory, { recursive: true, force: true });
      }
    }
  );
});

test.describe('deck load failure copy in zh-Hant', () => {
  test.use({ locale: 'zh-TW' });

  test(
    'localizes the unreadable deck',
    { tag: '@feature:editor-load-error' },
    async ({ page }) => {
      test.setTimeout(90_000);
      const { directory, deckPath, host } = await startHostWithDeck(
        'htmlppt-load-error-hant-'
      );
      try {
        await page.goto(host.url);
        await expect(errorBar(page)).toHaveCount(0);
        await rename(deckPath, join(directory, 'moved.html'));
        await page.reload();

        await expect(errorBar(page)).toContainText('無法讀取');
        await expect(errorBar(page)).toContainText(deckPath);
        await expect(errorBar(page)).not.toContainText('Could not read');
      } finally {
        await host.stop();
        await rm(directory, { recursive: true, force: true });
      }
    }
  );
});

test.describe('deck load failure copy in zh-Hans', () => {
  test.use({ locale: 'zh-CN' });

  test(
    'localizes the unreadable deck',
    { tag: '@feature:editor-load-error' },
    async ({ page }) => {
      test.setTimeout(90_000);
      const { directory, deckPath, host } = await startHostWithDeck(
        'htmlppt-load-error-hans-'
      );
      try {
        await page.goto(host.url);
        await expect(errorBar(page)).toHaveCount(0);
        await rename(deckPath, join(directory, 'moved.html'));
        await page.reload();

        await expect(errorBar(page)).toContainText('无法读取');
        await expect(errorBar(page)).toContainText(deckPath);
        await expect(errorBar(page)).not.toContainText('Could not read');
      } finally {
        await host.stop();
        await rm(directory, { recursive: true, force: true });
      }
    }
  );
});
