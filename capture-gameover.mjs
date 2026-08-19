import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, statSync } from 'fs';
import { join } from 'path';

const PORT = 5174;
const distPath = '/work/dist';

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
  
  await page.evaluate(() => {
    window.__carom.reset({seed:123});
    window.__carom.startMatch('versus');
    window.__carom.setAutoStep(false);
    window.__carom.setScore(10, 9);
    // place ball to score quickly
    window.__carom.setBall(0, {x: 10, y:360, vx:-600, vy:0, spin:0});
    // ensure paddles away
    window.__carom.setPaddle('left', {cy:600, vy:0});
    window.__carom.setPaddle('right', {cy:600, vy:0});
  });
  // step until point
  await page.evaluate(() => {
    for(let i=0;i<500;i++) window.__carom.step(1);
  });
  // should be match over? Score was 10-9, ball going left -> player2 scores? Ball x 10 moving left, will cross <0 -> player2 scores, making 10-10? Wait score is p1=10,p2=9. Ball moving left => x<0 => player two scores => p2 becomes 10. So not win yet. Let's force win.
  await page.evaluate(() => {
    window.__carom.setScore(10,10);
    // simulate winning point
    window.__carom.setBall(0,{x:10,y:360,vx:-600,vy:0});
  });
  await page.evaluate(() => {
    for(let i=0;i<300;i++) window.__carom.step(1);
  });
  // now score should be 10-11? Actually player2 will score again making 10-11 -> player2 wins 11-10
  await page.screenshot({ path: '/work/proof/game-over.png' });
  console.log('game-over captured');
  await browser.close();
  server.close();
});
