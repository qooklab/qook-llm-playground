import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { findModel } from '@qook/shared';
import { UsageTracker } from '../usage.js';

const cohere = findModel('cohere/command-a-plus-05-2026')!;
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function tempFile(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qook-usage-'));
  dirs.push(dir);
  return path.join(dir, 'data', 'usage.json');
}

const cohereOf = (t: UsageTracker) => t.snapshot(() => true).find((p) => p.id === 'cohere')!;

describe('UsageTracker 이번 달 요청 수', () => {
  it('파일에 저장해서 서버를 다시 켜도 이어서 센다', () => {
    const file = tempFile();
    const at = Date.UTC(2026, 11, 17);
    const first = new UsageTracker(() => at, file);
    first.recordSuccess(cohere);
    first.recordSuccess(cohere);
    first.recordFailure('cohere');

    const second = new UsageTracker(() => at, file);
    expect(cohereOf(second)).toMatchObject({ month: '2026-12', monthOk: 2, monthFailed: 1, requestsOk: 0, requestsFailed: 0 });
    second.recordSuccess(cohere);
    expect(cohereOf(second)).toMatchObject({ monthOk: 3, requestsOk: 1 });
  });

  it('달이 바뀌면 0부터 다시 센다', () => {
    const file = tempFile();
    let now = Date.UTC(2026, 11, 31, 23);
    const tracker = new UsageTracker(() => now, file);
    tracker.recordSuccess(cohere);
    now = Date.UTC(2027, 0, 1, 1);
    expect(cohereOf(tracker)).toMatchObject({ month: '2027-01', monthOk: 0 });
    tracker.recordSuccess(cohere);
    expect(cohereOf(tracker)).toMatchObject({ month: '2027-01', monthOk: 1, requestsOk: 2 });
    expect(cohereOf(new UsageTracker(() => now, file))).toMatchObject({ monthOk: 1 });
  });

  it('파일이 없거나 깨져 있어도 동작한다', () => {
    const file = tempFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'not json');
    const tracker = new UsageTracker(Date.now, file);
    tracker.recordSuccess(cohere);
    expect(cohereOf(tracker).monthOk).toBe(1);
    expect(cohereOf(new UsageTracker()).monthOk).toBe(0);
  });
});
