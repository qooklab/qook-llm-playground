// 사용량 기록입니다.
//   - 제공사별로 이 서버가 보낸 요청 수(성공·실패): 서버를 켠 뒤의 값과 이번 달 값
//   - 제공사가 응답 헤더로 알려 준 남은 사용량(Groq)을 모델별로 마지막 값 하나씩
// 이번 달 값은 파일(data/usage.json)에 저장해서 서버를 다시 켜도 이어서 셉니다.
// Cohere처럼 남은 횟수를 알려 주지 않는 곳의 월 한도를 어림하는 데 씁니다.
// 호스팅 환경(Render 무료 플랜 등)은 파일이 지워질 수 있어서 그때는 다시 0부터 셉니다.

import fs from 'node:fs';
import path from 'node:path';
import { PROVIDERS, type ModelInfo, type ProviderId, type ProviderUsage, type QuotaInfo } from '@qook/shared';

type Counts = { ok: number; failed: number };
interface SavedFile {
  month: string;
  counts: Partial<Record<ProviderId, Counts>>;
}

export class UsageTracker {
  readonly startedAt: number;
  private readonly session = new Map<ProviderId, Counts>();
  private monthly = new Map<ProviderId, Counts>();
  private month: string;
  private readonly quotas = new Map<string, { quota: QuotaInfo; seenAt: number }>();

  constructor(
    private readonly now: () => number = Date.now,
    /** 이번 달 요청 수를 저장할 파일. 없으면 메모리에만 둡니다. */
    private readonly file?: string,
  ) {
    this.startedAt = now();
    this.month = this.currentMonth();
    this.load();
  }

  private currentMonth(): string {
    return new Date(this.now()).toISOString().slice(0, 7);
  }

  private load(): void {
    if (!this.file) return;
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8')) as SavedFile;
      if (saved?.month !== this.month || !saved.counts) return;
      for (const p of Object.values(PROVIDERS)) {
        const c = saved.counts[p.id];
        if (c && Number.isFinite(c.ok) && Number.isFinite(c.failed)) this.monthly.set(p.id, { ok: c.ok, failed: c.failed });
      }
    } catch {
      /* 파일이 없거나 깨졌으면 0부터 셉니다 */
    }
  }

  private save(): void {
    if (!this.file) return;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const data: SavedFile = { month: this.month, counts: Object.fromEntries(this.monthly) };
      fs.writeFileSync(this.file, JSON.stringify(data, null, 2));
    } catch {
      /* 저장할 수 없는 환경이면 메모리 값만 씁니다 */
    }
  }

  private bump(provider: ProviderId, field: keyof Counts): void {
    // 달이 바뀌면 이번 달 값을 새로 셉니다.
    const month = this.currentMonth();
    if (month !== this.month) {
      this.month = month;
      this.monthly = new Map();
    }
    for (const map of [this.session, this.monthly]) {
      const c = map.get(provider) ?? { ok: 0, failed: 0 };
      c[field] += 1;
      map.set(provider, c);
    }
    this.save();
  }

  recordSuccess(model: ModelInfo, quota?: QuotaInfo): void {
    this.bump(model.provider, 'ok');
    if (quota) this.quotas.set(model.id, { quota, seenAt: this.now() });
  }

  recordFailure(provider: ProviderId): void {
    this.bump(provider, 'failed');
  }

  snapshot(isConfigured: (id: ProviderId) => boolean): ProviderUsage[] {
    const sameMonth = this.currentMonth() === this.month;
    return Object.values(PROVIDERS).map((p) => ({
      id: p.id,
      configured: isConfigured(p.id),
      requestsOk: this.session.get(p.id)?.ok ?? 0,
      requestsFailed: this.session.get(p.id)?.failed ?? 0,
      month: this.currentMonth(),
      monthOk: sameMonth ? (this.monthly.get(p.id)?.ok ?? 0) : 0,
      monthFailed: sameMonth ? (this.monthly.get(p.id)?.failed ?? 0) : 0,
      models: [...this.quotas.entries()]
        .filter(([id]) => id.startsWith(`${p.id}/`))
        .map(([id, v]) => ({ id, quota: v.quota, seenAt: v.seenAt })),
    }));
  }
}
