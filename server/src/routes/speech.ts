// POST /v1/audio/transcriptions — 녹음을 글자로 바꿉니다.
// 화면이 보낸 녹음 파일(요청 본문 그대로)을 Groq의 Whisper 모델에 넘기고, 받은 글자만 돌려줍니다.
// 녹음은 서버에 저장하지 않습니다.

import express, { Router, type Request, type Response } from 'express';
import { PROVIDERS, SPEECH_MODEL, type TranscriptionResponse } from '@qook/shared';
import type { AppConfig } from '../env.js';
import type { FetchLike } from '../providers/openai-compat.js';
import { errorBody } from './chat.js';

/** 받을 수 있는 녹음 크기. 화면은 60초에서 녹음을 끊으므로 넉넉한 값입니다. */
const MAX_AUDIO = '12mb';

/** 브라우저가 붙인 Content-Type에서 파일 확장자를 정합니다. Groq는 파일 이름의 확장자로 형식을 알아봅니다. */
function extensionFor(contentType: string): string | undefined {
  const type = contentType.split(';')[0].trim().toLowerCase();
  const map: Record<string, string> = {
    'audio/webm': 'webm',
    'video/webm': 'webm',
    'audio/mp4': 'mp4',
    'video/mp4': 'mp4',
    'audio/m4a': 'm4a',
    'audio/x-m4a': 'm4a',
    'audio/ogg': 'ogg',
    'audio/wav': 'wav',
    'audio/x-wav': 'wav',
    'audio/mpeg': 'mp3',
    'audio/flac': 'flac',
  };
  return map[type];
}

export function speechRouter(config: AppConfig, fetchImpl: FetchLike = fetch): Router {
  const router = Router();
  const provider = PROVIDERS[SPEECH_MODEL.provider];

  router.post(
    '/audio/transcriptions',
    express.raw({ type: ['audio/*', 'video/webm', 'video/mp4'], limit: MAX_AUDIO }),
    async (req: Request, res: Response) => {
      const apiKey = config.apiKeys[SPEECH_MODEL.provider];
      if (!apiKey) {
        res.status(503).json(errorBody(`${provider.name} 키가 없어 녹음을 글자로 바꿀 수 없습니다. .env에 ${provider.envKey}를 넣으세요.`, 'routing_error', 'speech_not_configured'));
        return;
      }
      const type = req.get('content-type') ?? '';
      const ext = extensionFor(type);
      if (!ext || !Buffer.isBuffer(req.body) || req.body.length === 0) {
        res.status(400).json(errorBody('녹음 파일이 비었거나 지원하지 않는 형식입니다. Content-Type을 audio/webm, audio/mp4처럼 보내세요.', 'invalid_request_error'));
        return;
      }
      const language = typeof req.query.language === 'string' && /^[a-z]{2}$/.test(req.query.language) ? req.query.language : undefined;

      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(req.body)], { type: type.split(';')[0] }), `recording.${ext}`);
      form.append('model', SPEECH_MODEL.upstreamId);
      form.append('response_format', 'json');
      // 언어를 알려 주면 짧은 녹음에서도 다른 언어로 잘못 듣는 일이 줄어듭니다.
      if (language) form.append('language', language);

      let upstream: globalThis.Response;
      try {
        upstream = await fetchImpl(`${provider.baseUrl}/audio/transcriptions`, {
          method: 'POST',
          headers: { authorization: `Bearer ${apiKey}` },
          body: form,
          signal: AbortSignal.timeout(config.upstreamTimeoutMs),
        });
      } catch (err) {
        const timedOut = err instanceof Error && err.name === 'TimeoutError';
        res.status(timedOut ? 504 : 502).json(errorBody(timedOut ? `${provider.name} 응답 시간 초과` : `${provider.name}에 연결하지 못했습니다.`, 'upstream_error'));
        return;
      }

      const text = await upstream.text().catch(() => '');
      if (!upstream.ok) {
        let detail = upstream.statusText;
        try {
          detail = (JSON.parse(text) as { error?: { message?: string } }).error?.message?.slice(0, 300) ?? detail;
        } catch {
          /* JSON이 아니면 상태 문구만 씁니다 */
        }
        const status = upstream.status === 429 ? 429 : upstream.status === 400 ? 400 : 502;
        const lead = upstream.status === 429 ? '음성 인식 한도를 넘었습니다. 잠시 뒤에 다시 해 보세요.' : `${provider.name} 음성 인식 오류 ${upstream.status}`;
        res.status(status).json(errorBody(`${lead}: ${detail}`, 'upstream_error'));
        return;
      }
      let out = '';
      try {
        out = String((JSON.parse(text) as { text?: unknown }).text ?? '').trim();
      } catch {
        /* 아래에서 빈 결과로 처리 */
      }
      const body: TranscriptionResponse = { text: out };
      res.json(body);
    },
  );

  return router;
}
