import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

/** 저장소가 공개라, 열쇠나 이메일이 섞여 들어가면 테스트가 실패한다 */
const FORBIDDEN: Record<string, RegExp> = {
  '이메일 주소': /[\w.%+-]+@[\w-]+(\.[\w-]+)*\.(com|net|org|kr|io|me)\b/i,
  'Supabase 열쇠': /sb_(secret|publishable)_\w{6}/,
  '로그인 토큰(JWT)': /eyJ[\w-]{20,}\.eyJ/,
  'Supabase 프로젝트 주소': /\b[a-z]{20}\.supabase\.co/,
  'Google 열쇠': /AIza[\w-]{30}|GOCSPX-\w/,
  'GitHub 토큰': /gh[pousr]_\w{30}/,
  '비공개 키': /BEGIN [A-Z ]*PRIVATE KEY/,
};

test('공개 저장소에 열쇠나 개인정보가 없다', () => {
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { encoding: 'utf8' }).split('\0');
  const found: string[] = [];
  for (const file of files) {
    if (!file || file === 'package-lock.json' || !existsSync(file) || file.startsWith('ios/capacitor-cordova-ios-plugins/') || /\.(png|jar|ico|webp)$/.test(file)) continue;
    const text = readFileSync(file, 'utf8');
    for (const [name, pattern] of Object.entries(FORBIDDEN)) if (pattern.test(text)) found.push(`${file}: ${name}`);
  }
  assert.deepEqual(found, []);
});
