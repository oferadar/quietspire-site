/**
 * What the Hapax pages need once a day, with nobody touching anything.
 *
 *     node tools/daily.mjs                 # today, New York
 *     DATE=2027-03-01 node tools/daily.mjs # any other day, for testing
 *
 * Runs from .github/workflows/daily.yml every night. It reads only what
 * build-word-pages.ts (in the app's repository) wrote into hapax/data, and it
 * writes four things:
 *
 *   hapax/word-of-the-day/index.html  today's word as a real page. It used to
 *                                     be a script that jumped to the dated
 *                                     page, so a search engine found nothing
 *                                     on the one address people link to.
 *   hapax/feed.xml                    the last two weeks, for feed readers
 *   hapax/pins.xml                    four word cards a day, for Pinterest,
 *                                     which reads a feed by itself
 *   sitemap.xml                       every page, with the days up to today
 *
 * It never invents a word: past the last prepared day it stops and fails, and
 * GitHub emails the owner of the repository when a run fails.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ORIGIN = "https://quietspire.com";
const read = (p) => readFileSync(join(ROOT, p), "utf8");
const json = (p) => JSON.parse(read(p));
const DAY = 86400000;

const today = process.env.DATE || new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) throw new Error(`bad date: ${today}`);
const shift = (key, n) => new Date(Date.parse(`${key}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const between = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / DAY);
const human = (key) => new Date(`${key}T12:00:00Z`).toLocaleDateString("en-US", {
  timeZone: "UTC", weekday: "long", month: "long", day: "numeric", year: "numeric",
});
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const dayPage = (key) => `hapax/word-of-the-day/${key}.html`;

const words = json("hapax/data/words.json"); // id -> [word, pronunciation, part of speech, definition, example]
const days = json("hapax/data/days.json");   // date -> id
const site = json("hapax/data/site.json");   // { pages: [...], pins: [...], pinsStart }

if (!days[today] || !existsSync(join(ROOT, dayPage(today)))) {
  throw new Error(`no page prepared for ${today}: run build-word-pages.ts in the app's repository`);
}

// 1. Today's page at the address that never changes.
const page = read(dayPage(today));
const w = words[days[today]];
const stable = `${ORIGIN}/hapax/word-of-the-day/`;
const index = page
  .replace(/<title>[^<]*<\/title>/, `<title>Word of the day: ${esc(w[0])} (${human(today).replace(/^\w+, /, "")})</title>`)
  .replace(/<link rel="canonical" href="[^"]*">/, `<link rel="canonical" href="${stable}">`)
  .replace("</head>", `<link rel="alternate" type="application/rss+xml" title="Hapax, word of the day" href="${ORIGIN}/hapax/feed.xml">
<script>
// Where it is already tomorrow, or still yesterday, go to that day's page.
(function () {
  var d = new Date();
  var k = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  var apart = Math.abs(Date.parse(k) - Date.parse("${today}")) / 864e5;
  if (k !== "${today}" && apart <= 7) location.replace(k + ".html");
})();
</script>
</head>`);
if (index === page || !index.includes(`href="${stable}"`)) throw new Error("today's page did not take its new address");
writeFileSync(join(ROOT, "hapax/word-of-the-day/index.html"), index);

// 2 and 3. The feeds.
const rfc = (key) => new Date(`${key}T10:00:00Z`).toUTCString();
const size = (id) => readFileSync(join(ROOT, `hapax/pins/${id}.png`)).length;
const feed = (title, about, self, items) => `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/">
<channel>
<title>${esc(title)}</title>
<link>${ORIGIN}/hapax/</link>
<description>${esc(about)}</description>
<language>en-us</language>
<lastBuildDate>${rfc(today)}</lastBuildDate>
<atom:link href="${ORIGIN}/${self}" rel="self" type="application/rss+xml"/>
${items.map((i) => `<item>
<title>${esc(i.title)}</title>
<link>${i.link}</link>
<guid isPermaLink="true">${i.link}</guid>
<pubDate>${rfc(i.date)}</pubDate>
<description>${esc(i.text)}</description>
<enclosure url="${ORIGIN}/hapax/pins/${i.id}.png" length="${size(i.id)}" type="image/png"/>
<media:content url="${ORIGIN}/hapax/pins/${i.id}.png" medium="image" type="image/png" width="1000" height="1500"/>
</item>`).join("\n")}
</channel>
</rss>
`;
const recent = Array.from({ length: 14 }, (_, i) => shift(today, -i)).filter((k) => days[k]);
writeFileSync(join(ROOT, "hapax/feed.xml"), feed(
  "Hapax, word of the day", "One word a day, with its meaning and an example, written and checked by hand.", "hapax/feed.xml",
  recent.map((k) => {
    const id = days[k], [word, pron, pos, def, ex] = words[id];
    return { id, date: k, link: `${ORIGIN}/${dayPage(k)}`, title: `${word} (${pron})`, text: `${pos}. ${def} “${ex}”` };
  })));

// Four cards a day, rare words first. When every word has been a card once it
// begins again, with an address of its own so Pinterest takes it as new.
const PER_DAY = 4;
const KEEP_DAYS = 3;
const done = Math.max(0, between(site.pinsStart, today));
const cards = [];
for (let d = done; d >= Math.max(0, done - KEEP_DAYS + 1); d--) {
  for (let n = PER_DAY - 1; n >= 0; n--) {
    const at = d * PER_DAY + n, round = Math.floor(at / site.pins.length);
    const id = site.pins[at % site.pins.length], [word, pron, pos, def, ex] = words[id];
    cards.push({
      id, date: shift(site.pinsStart, d), title: `${word}: meaning and how to say it`,
      link: `${ORIGIN}/hapax/words/${id}.html${round ? `?card=${round + 1}` : ""}`,
      text: `${word} (${pron}), ${pos}. ${def} “${ex}” One word a day on your Lock Screen: Hapax, free on iPhone and Android.`,
    });
  }
}
writeFileSync(join(ROOT, "hapax/pins.xml"), feed(
  "Hapax word cards", "Beautiful, rare and useful English words, each on a card with its meaning.", "hapax/pins.xml", cards));

// 4. The sitemap: every standing page, then each day so far, newest first.
const past = Object.keys(days).filter((k) => k <= today).sort().reverse();
const url = (loc, mod) => `  <url><loc>${loc}</loc>${mod ? `<lastmod>${mod}</lastmod>` : ""}</url>`;
writeFileSync(join(ROOT, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${[url(stable, today), ...site.pages.map((p) => url(ORIGIN + p)), ...past.map((k) => url(`${ORIGIN}/${dayPage(k)}`, k))].join("\n")}
</urlset>
`);

const last = Object.keys(days).sort().pop();
console.log(`${today}: ${w[0]}. ${cards.length} cards in the Pinterest feed, ${past.length} days in the sitemap. Prepared to ${last}.`);
// Three months' notice, in the run's own summary, before the days run out.
if (between(today, last) < 90) console.log(`::warning::Only ${between(today, last)} prepared days left. Run build-word-pages.ts.`);
