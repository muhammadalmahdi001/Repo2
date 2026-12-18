// Starts a headless Chromium (software WebGL) for the browser tests in this folder.
// Needs: npm i --no-save puppeteer-core @sparticuz/chromium   (kept out of package.json so Render
// deploys stay small).
import puppeteer from 'puppeteer-core';
import chromium from '@sparticuz/chromium';

export async function launch() {
  const browser = await puppeteer.launch({
    executablePath: await chromium.executablePath(),
    headless: 'shell',
    args: [...chromium.args, '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox', '--window-size=1280,900'],
    defaultViewport: { width: 1280, height: 900 },
  });
  const page = await browser.newPage();
  const logs = [];
  page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`));
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
  page.on('requestfailed', (r) => logs.push(`[reqfail] ${r.url()} ${r.failure()?.errorText}`));
  return { browser, page, logs };
}

export const BASE = process.env.BASE_URL ?? 'http://localhost:3111/';
