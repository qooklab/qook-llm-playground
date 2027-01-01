import path from 'node:path';
import { findModel, PROVIDERS } from '@qook/shared';
import { createApp } from './app.js';
import { exposureProblem, loadConfig, REPO_ROOT } from './env.js';

const config = loadConfig();

const problem = exposureProblem(config);
if (problem) {
  console.error(`서버를 시작하지 않았습니다. ${problem}`);
  process.exit(1);
}
const { app, registry } = createApp(config, {
  clientDist: path.join(REPO_ROOT, 'client', 'dist'),
  usageFile: path.join(REPO_ROOT, 'data', 'usage.json'),
  cooldownFile: path.join(REPO_ROOT, 'data', 'cooldowns.json'),
});

app.listen(config.port, config.host, () => {
  console.log(`qook-llm-playground 서버: http://${config.host}:${config.port}`);
  for (const p of Object.values(PROVIDERS)) {
    console.log(`  ${p.name.padEnd(14)} ${registry.has(p.id) ? '사용 가능' : `키 없음 (${p.envKey})`}`);
  }
  for (const problem of config.keyProblems ?? []) console.log(`  ⚠ ${problem}`);
  if (registry.size === 0) {
    console.log('  ⚠ 키가 하나도 없습니다. .env.example을 .env로 복사하고 키를 넣으세요.');
  }
  if (config.appToken) console.log('  /v1 API는 APP_TOKEN 인증이 필요합니다.');
  const unknown = (config.autoOrder ?? []).filter((id) => !findModel(id));
  if (unknown.length) console.log(`  ⚠ AUTO_ORDER에 모르는 모델이 있어 건너뜁니다: ${unknown.join(', ')}`);
});
