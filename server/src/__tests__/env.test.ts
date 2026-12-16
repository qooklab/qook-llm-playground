import { describe, expect, it } from 'vitest';
import { exposureProblem, loadConfig } from '../env.js';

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
