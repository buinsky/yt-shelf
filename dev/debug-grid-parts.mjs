// Отладка: строки метаданных карточек сетки канала (lockupViewModel) — текст, значок, подпись. Язык страницы — из YTS_FF_PREFS.
// node dev/debug-grid-parts.mjs [адрес вкладки канала]
import { launch, sleep } from './bidi.mjs';

const URL_ = process.argv[2] || 'https://www.youtube.com/@blenderguru/videos';
const ff = await launch({ headless: true });
try {
  const tab = (await ff.contexts())[0].context;
  await ff.nav(tab, URL_);
  await sleep(12000);
  console.log(JSON.stringify(await ff.run(tab, async () => {
    const items = [...document.querySelectorAll('ytd-page-manager > :not([hidden]) ytd-rich-item-renderer')].slice(0, 3);
    return items.map(el => {
      const l = el.data && el.data.content && el.data.content.lockupViewModel;
      const md = l && l.metadata.lockupMetadataViewModel;
      const rows = (md && md.metadata && md.metadata.contentMetadataViewModel && md.metadata.contentMetadataViewModel.metadataRows) || [];
      return rows.map(r => (r.metadataParts || []).map(p => ({ t: p.text && p.text.content, icon: p.leadingIcon && p.leadingIcon.name, a11y: p.accessibilityLabel })));
    });
  }), null, 1));
} finally { await ff.close(); }
