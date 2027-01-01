// Adapted from freellmapi (https://github.com/tashfeenahmed/freellmapi)
// Copyright (c) 2026 Tashfeen Ahmed. Licensed under the MIT License.
// 전문은 저장소 루트의 THIRD_PARTY_NOTICES.md에 있습니다.
//
// 원본 위치와 바꾼 점:
//   parseRetryAfterMs  ← server/src/providers/base.ts  (그대로, 상한값만 조정)
//   safeHeaderValue    ← server/src/lib/header-value.ts (그대로)
//   isRetryableStatus / isRetryableMessage ← server/src/lib/error-classify.ts isRetryableError
//                        (두 제공사에 필요한 규칙만 남기고 축약)
//   isAccountSuspendedMessage ← server/src/lib/error-classify.ts isAccountSuspendedError
//                        (정규식은 그대로, 오류 객체 대신 상태 코드와 메시지를 받도록 바꿈)
//   isPromptTooLongMessage / isBodySizeLimitMessage ← server/src/lib/error-classify.ts
//                        isContextTooLargeError, isBodySizeLimitMessage (여기서 쓰는 제공사의 표현 위주로 축약)
//   isDailyQuotaMessage ← server/src/lib/error-classify.ts isDailyQuotaExhaustedError (메시지 규칙 그대로)

/** Retry-After를 얼마나 길게까지 믿을지. 하루 한도에 걸리면 몇 시간 뒤를 알려 주기도 해서 하루까지 믿습니다. */
const MAX_RETRY_AFTER_MS = 24 * 60 * 60 * 1000;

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

// 계정이나 키가 정지·제한되었다는 답입니다. 제공사마다 말이 다릅니다.
//   Google: 403 "Consumer 'api_key:...' has been suspended"
//   Groq:   400 "Organization has been restricted"
// A 400 only counts with the strong past-tense verdict ("has been suspended/restricted/..."),
// so the wording of an ordinary payload rejection can never condemn a key.
const SUSPENDED_SUBJECT = String.raw`(?:plan|account|subscription|organi[sz]ation|org|(?:api[ _-]?)?key|consumer(?:\s+['"\x60][^'"\x60\s]{1,200}['"\x60])?)`;
const SUSPENDED_ANY = new RegExp(
  String.raw`\b${SUSPENDED_SUBJECT}\s+(?:is|has\s+been|was)\s+(?:temporarily\s+|permanently\s+)?(?:disabled|suspended|banned|deactivated)\b` +
    String.raw`|\bapi[ _-]?key\s+(?:suspended|banned|deactivated)\b`,
);
const SUSPENDED_STRONG = new RegExp(
  String.raw`\b${SUSPENDED_SUBJECT}\s+has\s+been\s+(?:temporarily\s+|permanently\s+)?(?:disabled|suspended|banned|deactivated|restricted|terminated)\b`,
);
const SUSPENDED_CODES = /\b(?:consumer_suspended|organization_restricted|account_deactivated|account_suspended)\b/;

/** 403이면 정지를 뜻하는 여러 표현을, 400이면 확정된 표현("has been ...")만 정지로 봅니다. */
export function isAccountSuspendedMessage(status: number | undefined, message: string): boolean {
  const msg = message.toLowerCase();
  if (status === 403) {
    return SUSPENDED_ANY.test(msg) || SUSPENDED_STRONG.test(msg) || SUSPENDED_CODES.test(msg) || msg.includes('due to abuse');
  }
  if (status === 400) return SUSPENDED_STRONG.test(msg) || SUSPENDED_CODES.test(msg);
  return false;
}

// "질문이 너무 길다"는 거절입니다. 제공사마다 말도 상태 코드도 다릅니다.
//   OpenAI 호환: 400 context_length_exceeded "This model's maximum context length is 8192 tokens..."
//   Gemini:      400 "The input token count (1200000) exceeds the maximum number of tokens allowed"
//   Groq:        413 "Request too large for model ... on tokens per minute (TPM): Limit 8000, Requested 12000"
// "limit 8000 input tokens per minute"처럼 분·일 단위 말이 붙으면 크기가 아니라 속도 한도이므로 뺍니다.
const INPUT_TOKEN_CAP = /\blimit:?\s*(?:of\s+)?([\d,]+)\s+input tokens?\b(?!\s*(?:per\b|\/))/i;
const INPUT_THROUGHPUT_WORDING = /per (?:minute|min|hour|day)\b|\bi?tp[md]\b|rate.?limit|too many/i;

export function isPromptTooLongMessage(status: number | undefined, message: string): boolean {
  if (status === 413) return true;
  const msg = message.toLowerCase();
  return msg.includes('context_length_exceeded')
    || msg.includes('contextwindowexceeded')
    || msg.includes('maximum context length')
    || msg.includes('context length exceeded')
    || /exceeds[^.]*context (length|window|size)/.test(msg)
    || msg.includes('prompt is too long')
    || msg.includes('input is too long')
    || /input token count[^.]*exceeds/.test(msg)
    || /input[^.]*longer than (the )?(max|maximum)/.test(msg)
    || msg.includes('exceeds the maximum number of tokens')
    || msg.includes('request too large')
    || msg.includes('request is too large')
    || (!INPUT_THROUGHPUT_WORDING.test(msg)
      && (msg.includes('request is too long') || msg.includes('reduce the length of the messages') || INPUT_TOKEN_CAP.test(msg)))
    || msg.includes('payload too large')
    || msg.includes('request entity too large')
    || msg.includes('request body too large')
    || msg.includes('content too large')
    || msg.includes('exceeds max length')
    || msg.includes('exceeded max context length');
}

// A size rejection of the HTTP BODY in bytes, not of the prompt in tokens: the model behind it
// never read the body, so every model of that provider refuses the same bytes.
// (사진이 큰 요청에서 납니다. 토큰이나 context를 말하면 글 길이 문제로 봅니다.)
const BYTE_SIZE_AMOUNT = /\b\d[\d,.]*\s*(?:bytes?|[kmg]i?b)\b/i;
const BODY_SIZE_WORDING = /request body|body (?:size|exceeds)|payload|request entity|content too large/i;
export function isBodySizeLimitMessage(message: string): boolean {
  if (/token|context/i.test(message)) return false;
  return BYTE_SIZE_AMOUNT.test(message) || BODY_SIZE_WORDING.test(message);
}

// 하루 한도를 다 썼다는 답입니다. 분당 한도와 달리 30초 뒤에 다시 보내도 소용이 없습니다.
// Requires BOTH a daily marker and a quota/allocation marker so an ordinary per-minute 429 never matches.
// Groq ends every limit error with "Need more tokens? Upgrade to Dev Tier today at …". That "today" is
// sales copy, not a window, so it is cut before looking for a daily marker.
const UPGRADE_UPSELL = /\bupgrade to [^.?!]*?\btoday\b/g;

export function isDailyQuotaMessage(message: string): boolean {
  const msg = message.toLowerCase().replace(UPGRADE_UPSELL, '');
  if (!/daily|per[ -_]?day|\btoday\b/.test(msg)) return false;
  return /allocation|quota|limit|exhaust|used up/.test(msg);
}
