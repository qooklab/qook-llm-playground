# qook LLM 플레이그라운드

무료 플랜이 있는 LLM 제공사 두 곳(Groq, Google Gemini)을 OpenAI 호환 API `/v1/chat/completions` 하나로 묶은 개인용·수업용 웹 앱입니다.

- **통합 API**: 두 제공사를 같은 요청 형식으로 호출합니다. 키는 하나만 있어도 됩니다.
- **한국어 채팅**: 모델을 직접 고르거나 `자동`을 고릅니다. 자동이면 한 제공사가 잠시 실패할 때 다른 제공사로 넘어가고, 답변 아래에 실제로 답한 제공사·모델과 전환 여부를 보여 줍니다.
- **모델 비교**: 같은 질문을 두 모델에 보내 답을 나란히 봅니다. 고른 모델은 바뀌지 않고, 한쪽이 실패하면 그쪽에만 오류와 재시도 버튼이 나옵니다. 첫 실습 예제로 가상의 회의록에서 담당자·할 일·기한을 뽑는 프롬프트가 들어 있습니다.

[tashfeenahmed/freellmapi](https://github.com/tashfeenahmed/freellmapi)(MIT)의 요청 처리 구조를 참고해 작게 다시 만들었습니다. 자세한 내용은 아래 [원본에서 참고한 부분](#원본에서-참고한-부분)에 있습니다.

## 빠르게 시작하기

Node.js 20.18 이상과 npm 10 이상이 필요합니다.

```bash
git clone https://github.com/qooklab/qook-llm-playground.git
cd qook-llm-playground
npm install
cp .env.example .env      # Windows PowerShell: Copy-Item .env.example .env
```

`.env`를 열어 키를 하나 이상 넣습니다.

```dotenv
GROQ_API_KEY=gsk_...
GEMINI_API_KEY=AIza...
```

개발 모드로 실행합니다. 서버(3001)와 웹 화면(5173)이 함께 뜹니다.

```bash
npm run dev
```

브라우저에서 http://localhost:5173 을 엽니다.

배포용으로 빌드해서 서버 하나로 실행하려면 다음처럼 합니다. 이때는 http://127.0.0.1:3001 에서 웹 화면과 API를 함께 제공합니다.

```bash
npm run build
npm start
```

## API 키 발급

| 제공사 | 키 발급 | 내 한도 확인 | 환경변수 |
|---|---|---|---|
| Groq | https://console.groq.com/keys | https://console.groq.com/settings/limits | `GROQ_API_KEY` |
| Google Gemini | https://aistudio.google.com/apikey | https://aistudio.google.com/rate-limit | `GEMINI_API_KEY` |

- 둘 다 신용카드 없이 무료 플랜으로 시작할 수 있습니다.
- 무료 한도(분당·일일 요청 수, 토큰 수)는 계정과 모델마다 다르고, 두 제공사 모두 공식 문서에 무료 플랜 표를 싣지 않습니다. 위의 "내 한도 확인" 페이지에서 직접 확인하세요.
- Gemini 무료 한도는 키가 아니라 Google Cloud 프로젝트 단위로 적용되고, 일일 한도는 태평양 시간 자정에 초기화됩니다.
- Gemini 프로젝트에 결제 계정을 연결하면 무료 한도 안의 사용량도 과금될 수 있습니다. 무료로만 쓰려면 결제를 연결하지 마세요.

## Render에 배포해서 휴대폰으로 쓰기

컴퓨터를 켜 두지 않아도 휴대폰에서 쓸 수 있도록 [Render](https://render.com) 무료 플랜에 올리는 방법입니다. 설정은 저장소의 [`render.yaml`](render.yaml)에 들어 있어서 몇 번만 누르면 됩니다.

1. https://render.com 에 GitHub 계정으로 가입합니다. 신용카드는 필요 없습니다.
2. 대시보드에서 **New → Blueprint**를 누릅니다.
3. 이 저장소(`qook-llm-playground`) 옆의 **Connect**를 누릅니다. 저장소가 안 보이면 GitHub 권한 설정에서 이 저장소에 접근을 허용하세요.
4. 이름을 정하고 브랜치는 `main`을 고릅니다.
5. API 키 입력 칸이 나오면 `GROQ_API_KEY`와 `GEMINI_API_KEY`를 넣습니다. 하나만 넣어도 됩니다. **이 칸은 처음 만들 때만 나옵니다.** 나중에 키를 바꾸려면 서비스의 **Environment** 탭에서 바꾸세요.
6. **Deploy Blueprint**를 누르고 몇 분 기다립니다.
7. 배포가 끝나면 서비스의 **Environment** 탭에서 `APP_TOKEN` 값을 복사해 둡니다. Render가 무작위로 만든 접속 토큰입니다.
8. 휴대폰에서 서비스 주소(`https://<이름>.onrender.com`)를 열고, 화면 위쪽 **접속 토큰** 칸에 `APP_TOKEN` 값을 붙여 넣습니다. 한 번 넣으면 그 휴대폰 브라우저가 기억합니다.
9. 브라우저 메뉴의 **홈 화면에 추가**를 누르면 앱처럼 쓸 수 있습니다.

알아 둘 점

- **15분 동안 아무도 접속하지 않으면 서버가 잠듭니다.** 다음 접속 때 깨어나는 데 1분쯤 걸리고, 그 뒤로는 빠릅니다([Render 무료 플랜](https://render.com/docs/free)).
- 무료 서버 시간은 한 달에 750시간이라 서버 하나는 한 달 내내 켜 둘 수 있습니다. 잠들어 있는 시간은 세지 않습니다.
- GitHub `main` 브랜치에 커밋을 올리면 Render가 알아서 다시 배포합니다.
- 주소가 인터넷에 공개되므로 `APP_TOKEN`은 다른 사람에게 알려 주지 마세요. 토큰이 새었다면 Environment 탭에서 값을 바꾸면 이전 토큰은 더 이상 쓸 수 없습니다.
- 서버는 `HOST`가 `127.0.0.1`이 아닌데 `APP_TOKEN`이 비어 있으면 아예 켜지지 않습니다. 실수로 토큰 없이 공개되는 것을 막기 위해서입니다.

## 지원 모델

2026-12-05에 공식 문서([Groq Models](https://console.groq.com/docs/models), [Gemini Models](https://ai.google.dev/gemini-api/docs/models))와 무료 계정의 `GET /models` 응답으로 확인한 모델입니다. 목록은 [`shared/src/catalog.ts`](shared/src/catalog.ts) 한 곳에서 관리합니다. 제공사가 모델을 바꾸면 이 파일만 고치면 됩니다.

| API에서 쓰는 ID | 자동 모드 순서 |
|---|---|
| `gemini/gemini-3.8-flash` | 1 |
| `groq/openai/gpt-oss-120b` | 2 |
| `gemini/gemini-3.5-flash-lite` | 3 |
| `groq/openai/gpt-oss-20b` | 4 |
| `gemini/gemini-3.6-flash` | (직접 선택만) |
| `groq/qwen/qwen3.8-27b` | (직접 선택만, 미리보기 모델) |

Gemini는 무료 등급이 있는 안정판 모델만 넣었습니다. Groq의 Llama 모델은 문서에 프로덕션으로 나오지만 일반 무료 계정에서는 쓸 수 없어(호출하면 404) 뺐습니다. 미리보기 모델인 Qwen은 예고 없이 사라질 수 있어 자동 모드에는 넣지 않고 직접 선택만 할 수 있게 했습니다.

내 키로 어떤 모델을 쓸 수 있는지는 아래처럼 확인할 수 있습니다.

```bash
curl https://api.groq.com/openai/v1/models -H "Authorization: Bearer $GROQ_API_KEY"
curl https://generativelanguage.googleapis.com/v1beta/openai/models -H "Authorization: Bearer $GEMINI_API_KEY"
```

## API 사용법

OpenAI 호환 형식입니다. 모델 ID는 `<제공사>/<모델>` 형식이고, `auto`이거나 생략하면 자동 모드로 동작합니다.

```bash
curl http://127.0.0.1:3001/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{"model":"auto","messages":[{"role":"user","content":"안녕하세요?"}]}' -i
```

응답 헤더와 본문에서 실제로 답한 모델을 확인할 수 있습니다.

```http
X-Routed-Via: groq/openai/gpt-oss-120b
X-Routing-Mode: auto
X-Fallback-Attempts: 1
X-Fallback-Trail: gemini/gemini-3.8-flash=rate_limit
```

```json
{
  "model": "groq/openai/gpt-oss-120b",
  "choices": [ ... ],
  "_routed_via": {
    "provider": "groq",
    "model": "openai/gpt-oss-120b",
    "auto": true,
    "fallback": true,
    "attempts": [{ "provider": "gemini", "model": "gemini-3.8-flash", "errorClass": "rate_limit", "status": 429 }]
  }
}
```

- `"stream": true`를 보내면 SSE로 받습니다. 라우팅 정보는 응답 헤더에 있습니다.
- `GET /v1/models`는 키가 설정된 제공사의 모델 목록을 돌려줍니다.
- OpenAI SDK에서는 `base_url`을 `http://127.0.0.1:3001/v1`로 바꾸면 됩니다. `APP_TOKEN`을 쓰지 않으면 `api_key`에는 아무 값이나 넣어도 됩니다.

### 실패했을 때 무엇을 하나요?

| 상황 | 자동 모드 | 직접 선택(비교 모드 포함) |
|---|---|---|
| 429 한도 초과, 404 모델 없음 | 그 모델만 건너뛰고 다음 후보로 넘어감 | 오류를 그대로 돌려줌 |
| 401·403 또는 키 오류(400 "API key not valid"), 5xx, 시간 초과, 연결 실패 | 그 제공사를 이번 요청에서 통째로 빼고 다른 제공사로 넘어감 | 오류를 그대로 돌려줌 |
| 400 요청 형식 오류 | 넘어가도 같은 결과라 바로 돌려줌 | 오류를 그대로 돌려줌 |

실패한 모델은 서버 메모리에 잠시 쉬는 시간(쿨다운)을 기록해서 다음 자동 요청에서 뒤로 미룹니다. 기본값은 한도 초과 30초 이상(`Retry-After`가 있으면 그 값), 장애 15초, 키 오류 5분입니다. 스트리밍은 첫 조각을 받기 전까지만 전환할 수 있고, 답이 나오기 시작한 뒤에 끊기면 오류 이벤트를 보내고 끝냅니다.

## 설정

| 환경변수 | 기본값 | 설명 |
|---|---|---|
| `GROQ_API_KEY` | (없음) | Groq API 키 |
| `GEMINI_API_KEY` | (없음) | Gemini API 키 |
| `API_PORT` | `3001` | API 서버 포트. 호스팅 환경이 정하는 `PORT`와 섞이지 않도록 이름을 따로 씁니다. |
| `HOST` | `127.0.0.1` | 내 컴퓨터에서만 접속할 수 있게 묶습니다. 다른 기기에서 접속하려면 `0.0.0.0`으로 바꾸고 `APP_TOKEN`도 설정하세요. `APP_TOKEN` 없이 바꾸면 서버가 켜지지 않습니다. |
| `APP_TOKEN` | (없음) | 값을 넣으면 `/v1`에 `Authorization: Bearer <값>`이 필요합니다. 웹 화면에는 토큰 입력 칸이 나타납니다. |
| `UPSTREAM_TIMEOUT_MS` | `30000` | 제공사 요청 하나의 제한 시간 |

API 키는 서버 환경변수로만 읽습니다. 웹 화면이나 `/api/status` 응답에는 키 값이 실리지 않습니다.

## 프로젝트 구조

원본과 같은 npm workspaces 모노레포이고, 서버는 Express 5와 zod, 웹 화면은 React 19와 Vite, Tailwind CSS 4를 씁니다.

```
shared/   공통 타입과 모델 목록(catalog.ts)
server/   Express API
  src/routes/chat.ts           POST /v1/chat/completions: 검증 → 모델 선택 → 호출·전환 → 응답
  src/router.ts                모델 선택(자동 체인 또는 고정)과 쿨다운
  src/fallback.ts              호출·전환 루프와 시도 기록
  src/providers/openai-compat.ts  OpenAI 호환 어댑터(Groq, Gemini 공용)
  src/providers/errors.ts      오류 분류와 쿨다운 길이
  src/lib/freellmapi-adapted.ts   원본에서 가져온 함수(저작권 고지 포함)
client/   웹 화면
  src/pages/ChatPage.tsx       채팅
  src/pages/ComparePage.tsx    모델 비교
  src/examples/meeting.ts      회의록 실습 예제
```

테스트(제공사 대신 가짜 fetch로 전환 규칙을 확인)는 `npm test`로 돌립니다.

## 원본에서 참고한 부분

원본 freellmapi는 제공사 87곳, SQLite 저장소, 키 암호화, 점수 기반 라우팅까지 갖춘 큰 프로젝트입니다. 여기서는 채팅 요청 하나가 지나가는 길만 골라 작게 옮겼습니다.

| 단계 | 원본 | 이 저장소 |
|---|---|---|
| 라우트와 검증 | `server/src/routes/proxy.ts`의 `/chat/completions` 핸들러, zod 스키마 | `server/src/routes/chat.ts` |
| 자동 판별과 후보 목록 | `isAutoModel`, `services/router.ts`의 `resolveRoutingChain`·`routeRequest` | `shared/src/catalog.ts`의 `isAutoModel`·`autoChain`, `server/src/router.ts` |
| 제공사 어댑터 | `providers/base.ts`의 `BaseProvider`·`providerHttpError`, `providers/openai-compat.ts` | `server/src/providers/openai-compat.ts` (원본은 Gemini 전용 어댑터를 쓰지만, 여기서는 Gemini의 OpenAI 호환 엔드포인트를 써서 어댑터를 하나로 줄였습니다) |
| 실패 시 전환 | `lib/fallback-loop.ts`의 `runFallbackLoop`, `lib/error-classify.ts`의 `isRetryableError`·`isKeyAuthError`, 모델·제공사 단위 건너뛰기, 쿨다운 | `server/src/fallback.ts`, `server/src/providers/errors.ts` (쿨다운은 DB 대신 메모리에 둡니다) |
| 응답 보고 | `X-Routed-Via`, `X-Fallback-Attempts`, `X-Fallback-Trail` 헤더, 본문 `_routed_via` | 같은 헤더 이름과 `_routed_via` 필드 |
| 화면 | `client/src/pages/PlaygroundPage.tsx`가 헤더를 읽어 응답 모델 표시 | `client/src/lib/api.ts`, `client/src/components/RouteBadge.tsx` |
| 개발 프록시 | `client/vite.config.ts`의 `/v1`·`/api` 프록시 | `client/vite.config.ts` |

원본 코드를 직접 가져온 곳은 `server/src/lib/freellmapi-adapted.ts` 하나입니다(`parseRetryAfterMs`, `safeHeaderValue`, `isRetryableError` 축약판). 파일 머리에 원본 저작권과 라이선스를 적었고, 원본 MIT 라이선스 전문은 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)에 있습니다. 나머지는 구조만 참고해 새로 썼습니다.

## 라이선스

[MIT](LICENSE). 원본 freellmapi(Copyright (c) 2026 Tashfeen Ahmed, MIT)에서 가져온 부분의 고지는 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)를 보세요.

이 앱은 각 제공사의 무료 API를 호출할 뿐이며, 사용량과 약관 준수는 키 주인의 책임입니다. 수업에서 쓸 때는 학생 개인정보나 민감한 내용을 프롬프트에 넣지 않도록 안내하세요. 특히 Gemini 무료 등급에 보낸 내용은 Google이 제품 개선에 쓸 수 있습니다(Gemini API 약관 참고).
