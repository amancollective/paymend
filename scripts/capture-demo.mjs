// Saves the real pages of a running Paymend (filled with `npm run seed:demo`) as a static
// demo for GitHub Pages, in site/demo. Scripts are left out, so buttons there do nothing.
//
//   npm run seed:demo && npm run build && npm start   (in another terminal)
//   node scripts/capture-demo.mjs http://localhost:3000 <session cookie value>
import fs from "node:fs";
import path from "node:path";

const [base = "http://localhost:3000", session] = process.argv.slice(2);
if (!session) {
  console.error("Usage: node scripts/capture-demo.mjs <app url> <paymend_session cookie value>");
  process.exit(1);
}
const out = path.join(process.cwd(), "site", "demo");
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, "assets"), { recursive: true });
const headers = { cookie: `paymend_session=${session}` };

async function get(url) {
  const res = await fetch(new URL(url, base), { headers, redirect: "manual" });
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res;
}

const assets = new Map(); // server path -> file name in assets/
async function asset(p) {
  if (assets.has(p)) return assets.get(p);
  const name = path.basename(p.split("?")[0]);
  assets.set(p, name);
  const res = await get(p);
  let body = Buffer.from(await res.arrayBuffer());
  if (name.endsWith(".css")) {
    let css = body.toString("utf8");
    for (const m of [...css.matchAll(/url\(([^)]+)\)/g)]) {
      if (m[1].startsWith("data:")) continue;
      const abs = new URL(m[1], new URL(p, base)).pathname;
      css = css.replaceAll(`url(${m[1]})`, `url(${await asset(abs)})`);
    }
    body = Buffer.from(css);
  }
  fs.writeFileSync(path.join(out, "assets", name), body);
  return name;
}

const BANNER = `<div style="background:#FFC94D;color:#11132E;font:600 14px/1.4 Inter,system-ui,sans-serif;padding:8px 16px;text-align:center">Demo with made-up customers and payments. Nothing here is real, and the buttons do nothing. <a href="../" style="color:#11132E">About Paymend</a></div>`;

async function page(url, file, links) {
  let html = await (await get(url)).text();
  html = html.replace(/<script\b[\s\S]*?<\/script>/g, "").replace(/<link[^>]+as="script"[^>]*>/g, "");
  for (const m of [...html.matchAll(/(?:href|src)="(\/(?:_next\/static\/[^"]+|[\w.-]+\.(?:svg|png)))"/g)]) {
    html = html.replaceAll(`"${m[1]}"`, `"assets/${await asset(m[1])}"`);
  }
  for (const [from, to] of links) html = html.replaceAll(`href="${from}"`, `href="${to}"`);
  html = html.replace(/<body([^>]*)>/, `<body$1>${BANNER}`);
  html = html.replace(/<form([^>]*)>/g, '<form$1 onsubmit="return false">');
  fs.writeFileSync(path.join(out, file), html);
  console.log("saved", file);
}

const dash = await (await get("/app")).text();
const ids = [...dash.matchAll(/href="\/app\/recoveries\/([^"]+)"/g)].map((m) => m[1]);
const links = [
  ["/app", "index.html"],
  ["/app/onboarding", "setup.html"],
  ["/app/settings", "settings.html"],
  ...ids.map((id, i) => [`/app/recoveries/${id}`, `recovery-${i + 1}.html`]),
];
await page("/app", "index.html", links);
await page("/app/onboarding", "setup.html", links);
await page("/app/settings", "settings.html", links);
const cardLinks = [];
for (const [i, id] of ids.entries()) {
  await page(`/app/recoveries/${id}`, `recovery-${i + 1}.html`, links);
  const html = fs.readFileSync(path.join(out, `recovery-${i + 1}.html`), "utf8");
  const m = html.match(/https?:\/\/[^"<\s]+(\/u\/[A-Za-z0-9_-]+)/);
  if (m) cardLinks.push(m);
}
// The card-update page your customers see, for the first open recovery. Stripe's card form
// needs scripts, so the demo shows where it goes.
if (cardLinks.length) {
  const [full, p] = cardLinks[0];
  await page(p, "card.html", links);
  let html = fs.readFileSync(path.join(out, "card.html"), "utf8");
  html = html.replace("Loading secure card form…", "Stripe's secure card form appears here.");
  fs.writeFileSync(path.join(out, "card.html"), html);
  for (const f of fs.readdirSync(out).filter((f) => f.endsWith(".html"))) {
    const file = path.join(out, f);
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replaceAll(`href="${full}"`, 'href="card.html"'));
  }
}
