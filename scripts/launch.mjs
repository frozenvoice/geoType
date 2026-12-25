// Start-GeoType.cmd가 호출하는 원클릭 실행기. 의존성 설치 전에도 돌아야 하므로
// 상단에서는 Node 내장 모듈만 import한다.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
// 기록과 설정은 브라우저가 주소(포트 포함)별로 저장하므로, 다른 Vite 프로젝트와
// 겹치기 쉬운 5173 대신 전용 포트를 쓴다.
const port = 5187;
const url = `http://localhost:${port}/`;
const openBrowser = !process.argv.includes('--no-open');

const say = (message) => console.log(`[GeoType] ${message}`);
const readJson = (path) => JSON.parse(readFileSync(resolve(root, path), 'utf8'));

function checkNode() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 22 || (major === 22 && minor < 13)) {
    throw new Error(`Node.js 22.13.0 이상이 필요합니다. 현재 버전: ${process.version}\nhttps://nodejs.org 에서 설치한 뒤 다시 실행해 주세요.`);
  }
  if (major !== 22) say(`Node.js ${process.version}로 실행합니다. 프로젝트 기준 버전은 22입니다.`);
}

/** 다른 앱을 GeoType으로 착각하지 않도록 페이지 제목까지 확인한다. */
async function isGeoTypeRunning() {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(3_000) });
    return (await response.text()).includes('<title>GeoType');
  } catch {
    return false;
  }
}

function dependenciesMatchLockfile() {
  const { packages } = readJson('package-lock.json');
  const { dependencies, devDependencies } = packages[''];
  return Object.keys({ ...dependencies, ...devDependencies }).every((name) => {
    const manifest = `node_modules/${name}/package.json`;
    return existsSync(resolve(root, manifest))
      && readJson(manifest).version === packages[`node_modules/${name}`].version;
  });
}

function installDependencies() {
  say('필요한 패키지를 설치합니다. 인터넷 연결이 필요하며 몇 분 걸릴 수 있습니다.');
  const { status } = spawnSync('npm ci --no-audit --no-fund', { cwd: root, shell: true, stdio: 'inherit' });
  if (status !== 0) throw new Error('패키지 설치에 실패했습니다. 위의 npm 오류를 확인해 주세요.');
}

async function main() {
  checkNode();
  if (await isGeoTypeRunning()) {
    say(`이미 실행 중입니다: ${url}`);
    if (openBrowser) spawn('cmd', ['/c', 'start', '', url], { stdio: 'ignore' });
    return;
  }
  if (!dependenciesMatchLockfile()) installDependencies();

  say('게임 서버를 시작합니다. 준비되면 브라우저가 열립니다.');
  const { createServer } = await import('vite');
  const server = await createServer({
    root,
    clearScreen: false,
    server: { port, strictPort: false, open: openBrowser },
  });
  await server.listen();
  server.printUrls();
  const actualPort = server.httpServer?.address()?.port;
  if (actualPort !== port) {
    say(`${port} 포트를 다른 프로그램이 쓰고 있어 ${actualPort} 포트로 열었습니다. 이 주소에서는 기존 기록과 설정이 보이지 않습니다.`);
  }
  say('게임하는 동안 이 창을 열어 두세요. 종료하려면 이 창을 닫으면 됩니다.');
}

main().catch((error) => {
  console.error(`\n[오류] ${error.message}`);
  process.exit(1);
});
