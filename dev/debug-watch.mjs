// Отладка: что видно на странице видео (без входа) — ответ плеера, ytInitialData, данные элементов.
import { launch, sleep } from './bidi.mjs';

const ff = await launch({ headless: true });
try {
  const yt = await ff.newTab('https://www.youtube.com/watch?v=NNw_J46tojA');
  await sleep(6000);
  const r = await ff.run(yt, async () => {
    const keys = o => o ? Object.keys(o).slice(0, 25) : null;
    const mp = document.querySelector('#movie_player');
    let pr = null; try { pr = mp && mp.getPlayerResponse(); } catch (e) { pr = 'ошибка ' + e; }
    const flexy = document.querySelector('ytd-watch-flexy');
    const ipr = window.ytInitialPlayerResponse;
    const idt = window.ytInitialData;
    return {
      ipr: ipr && { status: ipr.playabilityStatus?.status, vd: !!ipr.videoDetails, len: ipr.videoDetails?.lengthSeconds },
      pr: pr && typeof pr === 'object' ? { status: pr.playabilityStatus?.status, vd: !!pr.videoDetails, len: pr.videoDetails?.lengthSeconds } : pr,
      idt: idt && { cur: idt.currentVideoEndpoint?.watchEndpoint?.videoId, keys: keys(idt) },
      flexyKeys: flexy && keys(flexy.data), flexyPlayer: flexy && flexy.playerData && keys(flexy.playerData),
      flexyProps: flexy && Object.keys(flexy).filter(k => /data|response|player/i.test(k)).slice(0, 30),
      meta: document.querySelector('ytd-watch-metadata') && keys(document.querySelector('ytd-watch-metadata').data),
      dur: document.querySelector('.ytp-time-duration')?.textContent, vdur: document.querySelector('video')?.duration,
      info: document.querySelector('ytd-watch-info-text, #info-container')?.textContent?.trim().slice(0, 120),
    };
  });
  console.log(JSON.stringify(r, null, 1));
} finally { await ff.close(); }
