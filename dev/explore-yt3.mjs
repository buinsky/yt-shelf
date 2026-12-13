// Разведка: строки метаданных lockupViewModel на плейлисте и в колонке рядом с плеером.
import { launch, sleep } from './bidi.mjs';

const ff = await launch({ headless: true });
const out = {};
const dump = () => {
  const strip = o => JSON.parse(JSON.stringify(o, (k, v) => /^(trackingParams|clickTrackingParams|loggingDirectives|onTap|innertubeCommand|commandMetadata|accessibilityContext|styleRuns|attachmentRuns|decorationRuns|image|lottieData|rendererContext|menuButton|buttonViewModel|contentImage)$/.test(k) ? undefined : v));
  const res = [];
  for (const sec of document.querySelectorAll('ytd-item-section-renderer, yt-item-section-renderer')) {
    const items = (sec.data && sec.data.contents) || [];
    for (const it of items) {
      const l = it && it.lockupViewModel;
      if (!l) continue;
      const rows = l.metadata?.lockupMetadataViewModel?.metadata?.contentMetadataViewModel?.metadataRows || [];
      const cmdRuns = JSON.stringify(rows).match(/"canonicalBaseUrl":"[^"]+"|"browseId":"UC[^"]+"/g);
      res.push({ id: l.contentId, type: l.contentType, title: l.metadata?.lockupMetadataViewModel?.title?.content, rows: strip(rows), links: cmdRuns && [...new Set(cmdRuns)] });
      if (res.length >= 2) return res;
    }
  }
  return res;
};
try {
  const tab = await ff.newTab('https://www.youtube.com/playlist?list=PLjEaoINr3zgGUwGwXlj9kBe7TrVWNjkyv');
  await sleep(5000);
  out.playlist = await ff.run(tab, dump);
  await ff.nav(tab, 'https://www.youtube.com/watch?v=NNw_J46tojA');
  await sleep(5000);
  out.watch = await ff.run(tab, dump);
  out.watchFlexy = await ff.run(tab, () => {
    const f = document.querySelector('ytd-watch-flexy');
    const pr = f && f.playerData_ ? null : null;
    const resp = window.ytInitialPlayerResponse;
    const vd = resp && resp.videoDetails;
    const mf = resp && resp.microformat && resp.microformat.playerMicroformatRenderer;
    return { vd: vd && { id: vd.videoId, title: vd.title, author: vd.author, channelId: vd.channelId, lengthSeconds: vd.lengthSeconds, viewCount: vd.viewCount }, publishDate: mf && mf.publishDate, ownerUrl: mf && mf.ownerProfileUrl };
  });
} catch (e) {
  out.fail = String(e.stack || e);
} finally {
  await ff.close();
}
console.log(JSON.stringify(out, null, 1));
