import { PROVIDERS, type ProviderId } from '@qook/shared';
import type { AppConfig } from '../env.js';
import { OpenAICompatProvider, type FetchLike, type ProviderAdapter } from './openai-compat.js';

export type ProviderRegistry = Map<ProviderId, ProviderAdapter>;

/**
 * 키가 설정된 제공사만 등록합니다. 키를 하나만 넣어도 그 제공사로 채팅할 수 있습니다.
 * (freellmapi의 providers/index.ts register()와 같은 역할을 훨씬 작게 구현)
 */
export function createRegistry(config: AppConfig, fetchImpl: FetchLike = fetch): ProviderRegistry {
  const registry: ProviderRegistry = new Map();
  for (const info of Object.values(PROVIDERS)) {
    const apiKey = config.apiKeys[info.id];
    if (!apiKey) continue;
    registry.set(
      info.id,
      new OpenAICompatProvider({
        id: info.id,
        name: info.name,
        baseUrl: info.baseUrl,
        apiKey,
        timeoutMs: config.upstreamTimeoutMs,
        fetch: fetchImpl,
      }),
    );
  }
  return registry;
}
