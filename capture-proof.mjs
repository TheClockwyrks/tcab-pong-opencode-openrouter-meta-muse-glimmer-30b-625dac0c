import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, statSync } from 'fs';
import { join } from 'path';

const PORT = 5173;
const distPath = '/work/dist';

// simple static server
const server = createServer((req, res) => {
  let url = decodeURIComponent(req.url.split('?')[0]);
  if (url === '/' ) url = '/index.html';
  const filePath = join(distPath, url);
  try {
    const stat = statSync(filePath);
    if (stat.isDirectory()) {
      res.writeHead(302, { Location: '/' });
      res.end();
      return;
    }
    const ext = filePath.split('.').pop();
    const mime = {
      html:'text/html',
      js:'application/javascript',
      css:'text/css',
      png:'image/png',
      webm:'video/webm',
    }[ext] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': mime });
    res.end(readFileSync(filePath));
  } catch {
    res.writeHead(404);
    res.end('Not found');
  }
});

server.listen(PORT, async () => {
  console.log('Server started');
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await page.goto(`http://localhost:${PORT}`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__carom !== undefined);
  
  // title screenshot
  await page.screenshot({ path: '/work/proof/title.png' });
  console.log('title captured');

  // start solo match via API
  await page.evaluate(() => {
    window.__carom.reset();
    window.__carom.startMatch('solo');
    window.__carom.setAutoStep(false);
  });
  // wait a bit for countdown
  await page.waitForTimeout(500);
  // serve
  await page.evaluate(() => {
    window.__carom.serve();
  });
  // step some ticks to get ball moving
  await page.evaluate(() => {
    for (let i=0;i<200;i++) window.__carom.step(1);
  });
  // capture gameplay
  await page.screenshot({ path: '/work/proof/gameplay.png' });
  console.log('gameplay captured');

  // create a rally recording
  // start fresh match
  await page.evaluate(() => {
    window.__carom.reset({seed:42});
    window.__carom.startMatch('versus');
    window.__carom.setAutoStep(false);
  });
  await page.evaluate(() => {
    window.__carom.serve();
    // position paddles
    window.__carom.setPaddle('left', {cy:360, vy:0});
    window.__carom.setPaddle('right', {cy:360, vy:0});
    window.__carom.setBall(0, {x:640,y:360,vx:-400,vy:100,spin:0});
  });
  // record video
  await page.context().browser().newPage().then(async p => {
    // actually we need video on existing page
  });
  // For simplicity, record short video using page.video?
  // Playwright can record video per context
  // Let's restart with video
  await browser.close();
  const browser2 = await chromium.launch({ args: ['--no-sandbox'] });
  const context = await browser2.newContext({ recordVideo: { dir: '/work/proof', size: { width:1280,height:720 } } });
  const page2 = await context.newPage();
  await page2.goto(`http://localhost:${PORT}`, { waitUntil: 'networkidle' });
  await page2.waitForFunction(() => window.__carom !== undefined);
  await page2.evaluate(() => {
    window.__carom.reset({seed:99});
    window.__carom.startMatch('versus');
    window.__carom.setAutoStep(false);
  });
  await page2.evaluate(() => {
    window.__carom.serve();
    window.__carom.setPaddle('left', {cy:360, vy:0});
    window.__carom.setPaddle('right', {cy:360, vy:0});
    window.__carom.setBall(0, {x:640,y:360,vx:-420,vy:80,spin:200});
  });
  // enable auto step for recording
  await page2.evaluate(() => window.__carom.setAutoStep(true));
  await page2.waitForTimeout(4000);
  await context.close();
  await browser2.close();
  server.close();
  console.log('done');
});
