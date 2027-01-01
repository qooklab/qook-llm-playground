import { describe, expect, it } from 'vitest';
import { apiKeyCharProblem, exposureProblem, loadConfig } from '../env.js';

describe('loadConfig', () => {
  it('기본값은 내 컴퓨터에서만 접속(127.0.0.1:3001)', () => {
    const c = loadConfig({});
    expect(c.host).toBe('127.0.0.1');
    expect(c.port).toBe(3001);
  });

  it('호스팅 환경의 PORT가 아니라 API_PORT를 쓴다', () => {
    expect(loadConfig({ PORT: '5173', API_PORT: '10000' }).port).toBe(10000);
    expect(loadConfig({ PORT: '5173' }).port).toBe(3001);
  });
});

describe('키 글자 검사', () => {
  it('영문·숫자·기호로만 된 키는 그대로 쓴다', () => {
    expect(apiKeyCharProblem('gsk_Abc-123_xyz')).toBeUndefined();
    const c = loadConfig({ GROQ_API_KEY: '  gsk_Abc-123  ' });
    expect(c.apiKeys.groq).toBe('gsk_Abc-123');
    expect(c.keyProblems).toEqual([]);
  });

  it('줄임표나 한글이 섞인 키는 쓰지 않고, 어느 키의 몇 번째 자리인지 알려 준다', () => {
    const c = loadConfig({ GROQ_API_KEY: 'gsk_Abc…', GEMINI_API_KEY: 'AIza-ok' });
    expect(c.apiKeys.groq).toBeUndefined();
    expect(c.apiKeys.gemini).toBe('AIza-ok');
    expect(c.keyProblems).toHaveLength(1);
    expect(c.keyProblems![0]).toContain('GROQ_API_KEY');
    expect(c.keyProblems![0]).toContain('8번째 자리');
    expect(c.keyProblems![0]).toContain('U+2026');
    // 키 값 자체는 메시지에 넣지 않습니다.
    expect(c.keyProblems![0]).not.toContain('gsk_Abc');
  });

  it('중간에 줄바꿈 같은 제어 글자가 있어도 잡는다', () => {
    expect(apiKeyCharProblem('abc\ndef')).toContain('4번째 자리');
  });
});

describe('exposureProblem', () => {
  it('내 컴퓨터에서만 접속하면 토큰이 없어도 괜찮다', () => {
    expect(exposureProblem(loadConfig({}))).toBeUndefined();
    expect(exposureProblem(loadConfig({ HOST: 'localhost' }))).toBeUndefined();
  });

  it('외부에 공개(0.0.0.0)하는데 APP_TOKEN이 없으면 막는다', () => {
    expect(exposureProblem(loadConfig({ HOST: '0.0.0.0' }))).toContain('APP_TOKEN');
    expect(exposureProblem(loadConfig({ HOST: '0.0.0.0', APP_TOKEN: '   ' }))).toContain('APP_TOKEN');
  });

  it('외부에 공개해도 APP_TOKEN이 있으면 괜찮다', () => {
    expect(exposureProblem(loadConfig({ HOST: '0.0.0.0', APP_TOKEN: 'secret' }))).toBeUndefined();
  });
});
