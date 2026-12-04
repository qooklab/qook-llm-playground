// Adapted from freellmapi (https://github.com/tashfeenahmed/freellmapi)
// Copyright (c) 2026 Tashfeen Ahmed. Licensed under the MIT License.
// 전문은 저장소 루트의 THIRD_PARTY_NOTICES.md에 있습니다.
//
// 원본 위치와 바꾼 점:
//   parseRetryAfterMs  ← server/src/providers/base.ts  (그대로, 상한값만 조정)
//   safeHeaderValue    ← server/src/lib/header-value.ts (그대로)
//   isRetryableStatus / isRetryableMessage ← server/src/lib/error-classify.ts isRetryableError
//                        (두 제공사에 필요한 규칙만 남기고 축약)

/** Retry-After를 얼마나 길게까지 믿을지 (원본은 별도 상수, 여기서는 1시간) */
const MAX_RETRY_AFTER_MS = 60 * 60 * 1000;

/** Retry-After 헤더 값을 밀리초로 바꿉니다. 초 단위 숫자와 HTTP 날짜를 모두 받습니다. */
export function parseRetryAfterMs(value: string | null | undefined): number | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  // Delta-seconds, fractional ones too: Date.parse('1.5') reads as a date in 2001 and would
  // turn a 1.5 s back-off into an immediate retry.
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) return Math.min(Math.round(Number(trimmed) * 1000), MAX_RETRY_AFTER_MS);
  const when = Date.parse(trimmed);
  if (!Number.isNaN(when)) {
    return Math.min(Math.max(0, when - Date.now()), MAX_RETRY_AFTER_MS);
  }
  return undefined;
}

const MAX_HEADER_VALUE_LENGTH = 256;

function percentEncode(char: string): string {
  try {
    return encodeURIComponent(char);
  } catch {
    // Lone surrogate — encodeURIComponent refuses it.
    return '%EF%BF%BD';
  }
}

/**
 * Coerce an arbitrary string into a valid HTTP header field value. Never
 * throws, and never returns a value Node will reject.
 * (SP와 VCHAR는 그대로 두고, 그 밖의 문자와 '%'는 퍼센트 인코딩합니다.)
 */
export function safeHeaderValue(value: string, maxLength = MAX_HEADER_VALUE_LENGTH): string {
  if (value == null) return '';
  let out = '';
  for (const char of String(value)) {
    const code = char.codePointAt(0)!;
    const piece = code >= 0x20 && code <= 0x7e && char !== '%' ? char : percentEncode(char);
    if (out.length + piece.length > maxLength) break;
    out += piece;
  }
  return out;
}

/**
 * 원본 isRetryableError의 상태 코드 규칙입니다.
 * 408·409·410·413·429와 모든 5xx는 일시적이거나 다른 후보가 처리할 수 있는 오류로 봅니다.
 * 404는 "이 제공사에 그 모델이 없음"이라 다른 제공사로 넘어갈 수 있습니다.
 * 맨 400과 422(요청 모양 문제)는 넘어가도 같은 결과일 가능성이 커서 여기서는 즉시 반환합니다.
 */
export function isRetryableStatus(status: number): boolean {
  return status === 404 || status === 408 || status === 409 || status === 410 || status === 413 || status === 429 || status >= 500;
}

/** 상태 코드가 없는 오류(네트워크·타임아웃)의 메시지 규칙 */
export function isRetryableMessage(message: string): boolean {
  const msg = message.toLowerCase();
  return msg.includes('rate limit') || msg.includes('too many requests')
    || msg.includes('quota') || msg.includes('resource_exhausted')
    || msg.includes('aborted') || msg.includes('timeout') || msg.includes('etimedout')
    || msg.includes('econnrefused') || msg.includes('econnreset')
    || msg.includes('fetch failed')
    || msg.includes('unavailable')
    || msg.includes('internal server error');
}
