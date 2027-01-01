// 모델 선택 단계입니다. freellmapi의 resolveRoutingChain/routeRequest(server/src/services/router.ts)를
// 참고했습니다. 원본은 프로필·점수·키 선택까지 하지만, 여기서는 두 가지만 합니다.
//   - auto: catalog의 autoPriority 순서대로, 키가 있는 제공사의 모델만 후보로 둡니다.
//   - 직접 선택: 그 모델 하나만 후보로 둡니다 (전환하지 않음).

import fs from 'node:fs';
import path from 'node:path';
import { autoChain, findModel, isAutoModel, PROVIDERS, type ModelInfo, type ProviderId } from '@qook/shared';
import type { ProviderRegistry } from './providers/index.js';

export class RouteError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
    this.name = 'RouteError';
  }
}

export interface RoutePlan {
  auto: boolean;
  candidates: ModelInfo[];
}

/** 이보다 짧게 남은 쿨다운은 파일에 적지 않습니다 (서버가 다시 켜질 즈음이면 이미 풀립니다). */
const PERSIST_MIN_MS = 5 * 60_000;

interface SavedCooldowns {
  models: Record<string, number>;
  providers: Record<string, number>;
}

/**
 * 쿨다운: 다시 써도 되는 시각(ms)을 모델별, 서비스별로 기억합니다.
 * 서비스 단위는 키·결제·정지처럼 그 서비스의 모든 모델에 해당하는 문제에 씁니다.
 * file을 주면 긴 쿨다운(하루 한도, 결제, 정지)을 파일에 적어 서버를 다시 켜도 이어 갑니다.
 */
export class CooldownTracker {
  private readonly until = new Map<string, number>();
  private readonly providerUntil = new Map<ProviderId, number>();
  /** 모델별로 '모델 없음'이 연달아 난 횟수 */
  private readonly notFound = new Map<string, number>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly file?: string,
  ) {
    this.load();
  }

  private load(): void {
    if (!this.file) return;
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<SavedCooldowns>;
      const now = this.now();
      for (const [id, at] of Object.entries(saved.models ?? {})) {
        if (typeof at === 'number' && at > now && findModel(id)) this.until.set(id, at);
      }
      for (const [id, at] of Object.entries(saved.providers ?? {})) {
        if (typeof at === 'number' && at > now && id in PROVIDERS) this.providerUntil.set(id as ProviderId, at);
      }
    } catch {
      /* 파일이 없거나 깨졌으면 쉬는 것 없이 시작합니다 */
    }
  }

  private save(): void {
    if (!this.file) return;
    const keep = this.now() + PERSIST_MIN_MS;
    const long = <K extends string>(map: Map<K, number>) => Object.fromEntries([...map].filter(([, at]) => at > keep));
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const data: SavedCooldowns = { models: long(this.until), providers: long(this.providerUntil) };
      fs.writeFileSync(this.file, JSON.stringify(data, null, 2));
    } catch {
      /* 저장할 수 없는 환경이면 메모리 값만 씁니다 */
    }
  }

  set(model: ModelInfo, ms: number, scope: 'model' | 'provider' = 'model'): void {
    if (ms <= 0) return;
    const at = this.now() + ms;
    if (scope === 'provider') {
      this.providerUntil.set(model.provider, Math.max(this.providerUntil.get(model.provider) ?? 0, at));
    } else {
      this.until.set(model.id, Math.max(this.until.get(model.id) ?? 0, at));
    }
    if (ms > PERSIST_MIN_MS) this.save();
  }

  /** 이 모델을 다시 써도 되는 시각. 쉬는 중이 아니면 undefined. */
  readyAt(model: ModelInfo): number | undefined {
    const now = this.now();
    const own = this.until.get(model.id);
    if (own !== undefined && own <= now) this.until.delete(model.id);
    const shared = this.providerUntil.get(model.provider);
    if (shared !== undefined && shared <= now) this.providerUntil.delete(model.provider);
    const at = Math.max(own ?? 0, shared ?? 0);
    return at > now ? at : undefined;
  }

  isCooling(model: ModelInfo): boolean {
    return this.readyAt(model) !== undefined;
  }

  /** '모델 없음'이 또 났음을 적고, 연달아 몇 번째인지 돌려줍니다. */
  noteNotFound(model: ModelInfo): number {
    const count = (this.notFound.get(model.id) ?? 0) + 1;
    this.notFound.set(model.id, count);
    return count;
  }

  /** 답을 받았으면 연속 기록을 지웁니다. */
  noteSuccess(model: ModelInfo): void {
    this.notFound.delete(model.id);
  }

  clear(): void {
    this.until.clear();
    this.providerUntil.clear();
    this.notFound.clear();
    this.save();
  }
}

function noKeysMessage(): string {
  const names = Object.values(PROVIDERS).map((p) => p.envKey).join(' 또는 ');
  return `설정된 API 키가 없습니다. 서버의 .env에 ${names}를 넣고 서버를 다시 시작하세요.`;
}

/** 자동 모드 후보 순서. autoOrder(환경변수 AUTO_ORDER)가 있으면 그 순서를, 없으면 catalog의 순위를 씁니다. */
export function resolveAutoChain(autoOrder?: string[]): ModelInfo[] {
  if (!autoOrder?.length) return autoChain();
  const chain = autoOrder.map((id) => findModel(id)).filter((m): m is ModelInfo => m !== undefined);
  return chain.length > 0 ? chain : autoChain();
}

export function planRoute(
  modelId: string | undefined,
  registry: ProviderRegistry,
  cooldowns: CooldownTracker,
  autoOrder?: string[],
  /** needsVision: 질문에 사진이 있으면 true. 사진을 읽는 모델만 후보로 둡니다. */
  need: { needsVision?: boolean } = {},
): RoutePlan {
  if (registry.size === 0) {
    // 설정 문제는 다시 보내도 같으므로 503이 아니라 400으로 알립니다. OpenAI SDK 같은 클라이언트는
    // 503을 받으면 같은 요청을 여러 번 다시 보냅니다 (원본 freellmapi도 같은 이유로 400으로 바꿈).
    throw new RouteError(noKeysMessage(), 400, 'no_providers_configured');
  }

  if (isAutoModel(modelId)) {
    const configured = resolveAutoChain(autoOrder).filter((m) => registry.has(m.provider));
    const usable = need.needsVision ? configured.filter((m) => m.vision) : configured;
    if (usable.length === 0) {
      if (need.needsVision && configured.length > 0) {
        throw new RouteError('사진을 읽을 수 있는 모델의 키가 없습니다. Cohere나 Gemini 키를 넣으면 사진 질문을 할 수 있습니다.', 400, 'no_vision_candidates');
      }
      throw new RouteError('자동 모드에 쓸 수 있는 모델이 없습니다.', 400, 'no_auto_candidates');
    }
    // 쿨다운 중인 모델은 뒤로 미룹니다. 전부 쿨다운 중이어도 요청 자체는 시도합니다.
    const ready = usable.filter((m) => !cooldowns.isCooling(m));
    const cooling = usable.filter((m) => cooldowns.isCooling(m));
    return { auto: true, candidates: [...ready, ...cooling] };
  }

  const model = findModel(modelId!);
  if (!model) {
    throw new RouteError(`알 수 없는 모델입니다: ${modelId}. GET /v1/models에서 목록을 확인하세요.`, 404, 'model_not_found');
  }
  if (!registry.has(model.provider)) {
    const p = PROVIDERS[model.provider as ProviderId];
    throw new RouteError(
      `${p.name} 키가 설정되지 않아 ${model.id} 모델을 쓸 수 없습니다. .env에 ${p.envKey}를 넣으세요.`,
      400,
      'provider_not_configured',
    );
  }
  if (need.needsVision && !model.vision) {
    throw new RouteError(`${model.label} 모델은 사진을 읽지 못합니다. 자동 선택이나 사진을 읽는 모델을 골라 주세요.`, 400, 'model_cannot_read_images');
  }
  // 직접 선택은 쿨다운과 상관없이 시도합니다 (재시도 버튼이 실제로 다시 호출하도록).
  return { auto: false, candidates: [model] };
}
