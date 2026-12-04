# Third-party notices

이 저장소의 일부 코드는 아래 프로젝트에서 가져와 고쳐 썼습니다.

## freellmapi

- 출처: https://github.com/tashfeenahmed/freellmapi
- 가져온 코드: `server/src/lib/freellmapi-adapted.ts`
  (원본 `server/src/providers/base.ts`의 `parseRetryAfterMs`, `server/src/lib/header-value.ts`의 `safeHeaderValue`, `server/src/lib/error-classify.ts`의 `isRetryableError` 축약판)
- 구조를 참고한 코드(코드 복사 없음): `server/src/router.ts`, `server/src/fallback.ts`, `server/src/providers/*`, `server/src/routes/chat.ts`, `client/src/lib/api.ts`

원본 라이선스 전문:

```
MIT License

Copyright (c) 2026 Tashfeen Ahmed

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
