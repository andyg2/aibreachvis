// Add a place to the watchlist. It makes a first guess at how to read it (feed or listing page)
// and marks the entry as not yet reviewed, so it gets a proper look in a session before it is trusted.
// Usage: node pipeline/watch-add.mjs <url> [--name="..."] [--group="..."] [--note="..."] [--no-probe]
import { parseArgs } from './lib/common.mjs';
import { closeBrowser, looksBlocked, viaBrowser, viaHttp } from './lib/net.mjs';
import { loadWatchlist, parseFeed, parseListing, saveWatchlist } from './lib/watch.mjs';

export async function addSource({ url, name, group, note, probe = true }) {
  let u;
  try { u = new URL(url); } catch { throw new Error('That is not a valid web address.'); }
  if (!/^https?:$/.test(u.protocol)) throw new Error('Only http and https addresses can be watched.');
  const watch = loadWatchlist();
  if (watch.sources.some((s) => s.url && s.url.replace(/\/$/, '') === u.toString().replace(/\/$/, ''))) throw new Error('That address is already on the watchlist.');
  const base = (u.hostname.replace(/^www\./, '') + u.pathname).replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 40);
  let id = base; let n = 2;
  while (watch.sources.some((s) => s.id === id)) id = `${base}-${n++}`;
  const entry = { id, name: name || u.hostname.replace(/^www\./, ''), group: group || 'Added by hand', type: 'page', url: u.toString(), filter: 'keywords', reviewed: false, added_on: new Date().toISOString().slice(0, 10), ...(note ? { note } : {}) };
  const findings = [];
  if (probe) {
    try {
      let r = await viaHttp(entry.url);
      let how = 'http';
      if (r.type !== 'xml' && looksBlocked(r.status, r.type, r.buf)) { r = await viaBrowser(entry.url); how = 'browser'; }
      const problem = r.type === 'xml' ? null : looksBlocked(r.status, r.type, r.buf);
      if (r.type === 'xml') {
        entry.type = 'rss'; findings.push(`It is a feed with ${parseFeed(r.buf.toString('utf8'), entry.url).length} items.`);
      } else if (problem && problem !== 'thin page') {
        findings.push(`It could not be read automatically (${problem}). It will show as needing a manual visit.`);
      } else {
        const html = r.buf.toString('utf8');
        const feed = /<link[^>]+type=["']application\/(?:rss|atom)\+xml["'][^>]*>/i.exec(html)?.[0];
        const href = feed && /href=["']([^"']+)["']/i.exec(feed)?.[1];
        if (href) {
          const feedUrl = new URL(href, entry.url).toString();
          const f = await viaHttp(feedUrl, 'application/rss+xml,application/atom+xml,*/*').catch(() => null);
          const items = f && f.status < 400 ? parseFeed(f.buf.toString('utf8'), feedUrl) : [];
          if (items.length) { entry.type = 'rss'; entry.page_url = entry.url; entry.url = feedUrl; findings.push(`The page advertises a feed (${feedUrl}) with ${items.length} items; using that.`); }
        }
        if (entry.type === 'page') findings.push(`Read as a listing page via ${how}: ${parseListing(html, entry.url, null).length} links on the same site. A link pattern should be set when it is reviewed.`);
      }
    } catch (e) { findings.push(`First read failed (${String(e?.cause?.code ?? e?.message ?? e).slice(0, 100)}).`); }
  }
  watch.sources.push(entry);
  saveWatchlist(watch);
  return { entry, findings };
}

if (process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('pipeline/watch-add.mjs')) {
  const { flags, rest } = parseArgs();
  if (!rest[0]) { console.log('Give the address of a page or feed to watch.'); process.exit(1); }
  try {
    const { entry, findings } = await addSource({ url: rest[0], name: flags.name, group: flags.group, note: flags.note, probe: !flags['no-probe'] });
    console.log(`Added "${entry.name}" (${entry.id}) as a ${entry.type === 'rss' ? 'feed' : 'listing page'}, not yet reviewed.`);
    for (const f of findings) console.log(`  ${f}`);
    console.log('It will be read on the next "npm run data:discover". Ask the assistant to review it so the right links and filter are set.');
  } catch (e) { console.error(e.message); process.exitCode = 1; }
  await closeBrowser();
}
