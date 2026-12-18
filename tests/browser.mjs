// 仅将测试域名映射至本机。
import { chromium } from 'playwright';

export const CHROME = process.env.CHROME_PATH || chromium.executablePath();

const BASE_ARGS = [
  '--no-sandbox',
  '--enable-unsafe-swiftshader',
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--disable-dev-shm-usage',
  '--host-resolver-rules=MAP *.example.test 127.0.0.1, MAP *.example2.test 127.0.0.1, MAP *.other.test 127.0.0.1'
];

export async function launchBrowser(extraArgs = []) {
  return chromium.launch({
    executablePath: CHROME,
    headless: true,
    env: { ...process.env },
    args: [...BASE_ARGS, ...extraArgs]
  });
}
