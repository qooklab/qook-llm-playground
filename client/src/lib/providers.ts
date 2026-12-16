import type { ProviderId } from '@qook/shared';

/** 제공사마다 정해 둔 노선 색입니다. 색 값은 index.css의 --groq, --gemini 등에 있습니다. */
export function providerColor(provider: ProviderId | string | undefined): string {
  switch (provider) {
    case 'groq':
    case 'gemini':
    case 'openrouter':
    case 'cohere':
      return `var(--${provider})`;
    default:
      return 'var(--muted)';
  }
}
