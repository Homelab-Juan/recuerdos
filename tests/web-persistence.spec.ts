import { test, expect, type Page } from '@playwright/test';

const OPFS_VFS_DIRECTORY = 'expo-sqlite';
const MIN_PERSISTED_BYTES = 16 * 1024;

interface OpfsFile {
  name: string;
  size: number;
}

/**
 * Lists the files inside the OPFS directory used by expo-sqlite's persistent
 * VFS. The pool files that hold no database are header-only (4 KiB), so a size
 * well above that proves real SQLite content is stored in OPFS.
 */
async function listOpfsFiles(page: Page, directoryName: string): Promise<OpfsFile[]> {
  return page.evaluate(async (name) => {
    const root = (await navigator.storage.getDirectory()) as any;
    let directory: any;
    try {
      directory = await root.getDirectoryHandle(name);
    } catch {
      return [];
    }
    const files: OpfsFile[] = [];
    for await (const [, handle] of directory) {
      if (handle.kind !== 'file') continue;
      const file = await handle.getFile();
      files.push({ name: handle.name, size: file.size });
    }
    return files;
  }, directoryName);
}

/**
 * The largest OPFS file is the SQLite database itself; sidecar files such as the
 * rollback journal are smaller and may legitimately be truncated after a commit.
 */
function largestFile(files: OpfsFile[]): OpfsFile | null {
  return files.reduce<OpfsFile | null>(
    (largest, file) => (!largest || file.size > largest.size ? file : largest),
    null,
  );
}

test('web SQLite persists in OPFS across reloads', async ({ page }) => {
  const dbLogs: string[] = [];
  page.on('console', (message) => {
    const text = message.text();
    if (text.includes('[db]')) dbLogs.push(text);
  });

  await page.goto('/');

  await expect
    .poll(async () => largestFile(await listOpfsFiles(page, OPFS_VFS_DIRECTORY))?.size ?? 0, {
      timeout: 60_000,
    })
    .toBeGreaterThan(MIN_PERSISTED_BYTES);

  const databaseFile = largestFile(await listOpfsFiles(page, OPFS_VFS_DIRECTORY))!;

  await page.reload();
  await page.waitForLoadState();

  await expect
    .poll(async () => largestFile(await listOpfsFiles(page, OPFS_VFS_DIRECTORY))?.size ?? 0, {
      timeout: 60_000,
    })
    .toBeGreaterThan(MIN_PERSISTED_BYTES);

  const afterReload = await listOpfsFiles(page, OPFS_VFS_DIRECTORY);
  const survived = afterReload.find((candidate) => candidate.name === databaseFile.name);
  expect(survived, `OPFS database ${databaseFile.name} did not survive the reload`).toBeTruthy();
  expect(survived!.size).toBeGreaterThan(MIN_PERSISTED_BYTES);

  expect(dbLogs.join('\n')).toContain('web SQLite mode: opfs');
  expect(dbLogs.join('\n')).not.toContain('in-memory database');
});
