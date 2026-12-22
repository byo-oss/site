// Runs at the end of `pnpm build` and fails it if a built page stops naming its own clean URL,
// which is how a site quietly drops out of search indexes.
//
//   node scripts/check-seo.ts
//
// Every dist/**/*.html needs exactly one canonical link and one og:url (layouts/Base.astro sets
// both on every page), each equal to the page's own address, and dist/sitemap-index.xml must exist.
// No page is exempt: 404.html goes through the same layout and names https://byo.dev/404.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";

const dist = resolve(import.meta.dirname, "..", "dist");
// Written out rather than read from astro.config.mjs, so a wrong `site` there fails too.
const origin = "https://byo.dev";

// The address Cloudflare serves a file at without redirecting: no .html, and index.html is its folder.
function address(file: string): string {
  const path = file.replace(/(^|\/)index\.html$/, "$1").replace(/\.html$/, "");
  return new URL(`${origin}/${path}`).href;
}

// Comments and script/style bodies are matched only to be skipped. Every tag is matched, quoted
// values included, so markup quoted inside another tag's attribute isn't counted.
const token = /<!--[\s\S]*?-->|<(script|style)\b[\s\S]*?<\/\1\s*>|<([a-z][^\s/>]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/gi;
const attribute = /([^\s"'=\/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+)))?/g;

function read(html: string): { canonical: string[]; ogUrl: string[] } {
  const found = { canonical: [] as string[], ogUrl: [] as string[] };
  for (const [, , tag, rest] of html.matchAll(token)) {
    const name = tag?.toLowerCase();
    if (name !== "link" && name !== "meta") continue;
    const attrs = new Map([...rest.matchAll(attribute)].map((m) => [m[1].toLowerCase(), m[2] ?? m[3] ?? m[4] ?? ""]));
    if (name === "link" && attrs.get("rel")?.toLowerCase() === "canonical") found.canonical.push(attrs.get("href") ?? "");
    if (name === "meta" && attrs.get("property") === "og:url") found.ogUrl.push(attrs.get("content") ?? "");
  }
  return found;
}

const pages = readdirSync(dist, { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".html"))
  .map((file) => file.split(sep).join("/"))
  .sort();

const problems: string[] = [];
if (pages.length === 0) problems.push("dist/ has no .html files");
if (!existsSync(join(dist, "sitemap-index.xml"))) problems.push("dist/sitemap-index.xml is missing");

for (const page of pages) {
  const want = address(page);
  const { canonical, ogUrl } = read(readFileSync(join(dist, page), "utf8"));
  for (const [label, values] of [["canonical link", canonical], ["og:url", ogUrl]] as const) {
    if (values.length !== 1) {
      problems.push(`dist/${page}: ${values.length} ${label} tags, want 1 (${want})${values.length ? `, got ${values.join(" and ")}` : ""}`);
    } else if (values[0] !== want) {
      problems.push(`dist/${page}: ${label} is "${values[0]}", want "${want}"`);
    }
  }
}

if (problems.length) {
  console.error(`[seo] ${problems.length} problem(s):\n${problems.map((p) => `  ${p}`).join("\n")}`);
  process.exit(1);
}
console.log(`[seo] ${pages.length} pages name their own address as canonical and og:url; sitemap present`);
