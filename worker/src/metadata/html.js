import { cleanText, fetchSafeHtml } from "./security.js";

function descriptionNoise(value) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (!text) return true;
  if (/^(?:シェア|この記事を(?:シェア|共有)|共有する|SNSで共有|関連記事|おすすめ記事|目次|パンくず|メニュー|ページトップ|ホーム(?:\s*[|｜>›»]|$)|プライバシーポリシー|クッキー設定|公開日[:：]|更新日[:：]|share(?:\s+(?:this|on|via|article|page)|\s*[:：]|$)|related articles|navigation|cookie settings|all rights reserved)/i.test(text)) return true;
  if (/^(?:\[[^\]]*\]\s*\([^)]*\)\s*|https?:\/\/\S+\s*)+$/i.test(text)) return true;
  if (/^(?:\s|[.,:：・…\-–—|｜#*()[\]<>])+$/u.test(text)) return true;
  return /(?:https?:\/\/\S+\s*){3,}/i.test(text) && text.replace(/https?:\/\/\S+/gi,'').trim().length < 45;
}

function descriptionScore(value, title = '') {
  if (descriptionNoise(value)) return 0;
  const text = String(value).trim();
  if (title && text.replace(/\s/g,'') === String(title).replace(/\s/g,'')) return 1;
  if (/^(?:公式サイト(?:です)?[。.]?|公式ホームページ(?:です)?[。.]?|official (?:website|site)[.]?)$/i.test(text)) return 1;
  return 20 + Math.min(40, Math.floor(text.length / 4)) + (/[。！？.!?]/.test(text) ? 8 : 0) + (/\d/.test(text) ? 4 : 0) - (/\]\s*\(https?:\/\//i.test(text) ? 15 : 0);
}

function chooseDescription(candidates, title = '') {
  let best = '', score = 0;
  for (const candidate of candidates) {
    const next = String(candidate || '').trim();
    const rank = descriptionScore(next,title);
    if (rank > score) { best = next; score = rank; }
  }
  return best;
}

class MetaCollector {
  constructor() { this.values = {}; }
  element(el) {
    const key = String(el.getAttribute("property") || el.getAttribute("name") || el.getAttribute("itemprop") || "").toLowerCase().trim();
    const value = cleanText(el.getAttribute("content") || "", 1200);
    if (key && value && !this.values[key]) this.values[key] = value;
  }
}

class TextCollector {
  constructor(limit = 800) { this.limit = limit; this.value = ""; }
  text(chunk) {
    if (this.value.length < this.limit) this.value += chunk.text;
  }
}

class ParagraphCollector {
  constructor(maxParagraphs = 8, maxChars = 1800) {
    this.maxParagraphs = maxParagraphs;
    this.maxChars = maxChars;
    this.paragraphs = [];
    this.current = null;
    this.total = 0;
  }
  element(el) {
    if (this.paragraphs.length >= this.maxParagraphs || this.total >= this.maxChars) return;
    this.current = "";
    el.onEndTag(() => {
      if (this.current == null) return;
      const text = cleanText(this.current, 600);
      this.current = null;
      if (text.length < 40) return;
      if (descriptionNoise(text) || /^(?:おすすめ|トップ|公開日|更新日|menu\b|home\b)/i.test(text)) return;
      this.paragraphs.push(text);
      this.total += text.length;
    });
  }
  text(chunk) {
    if (this.current != null && this.total < this.maxChars) this.current += chunk.text;
  }
}

class JsonLdCollector {
  constructor() { this.blocks = []; this.current = null; }
  element(el) {
    this.current = "";
    el.onEndTag(() => {
      const text = String(this.current || "").trim();
      this.current = null;
      if (text && text.length <= 120000) this.blocks.push(text);
    });
  }
  text(chunk) {
    if (this.current != null && this.current.length <= 120000) this.current += chunk.text;
  }
}

function findDescription(value, depth = 0) {
  if (depth > 6 || value == null) return "";
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = findDescription(item, depth + 1);
      if (hit) return hit;
    }
    return "";
  }
  if (typeof value !== "object") return "";
  if (typeof value.description === "string" && cleanText(value.description).length >= 20) return value.description;
  if (Array.isArray(value["@graph"])) {
    const hit = findDescription(value["@graph"], depth + 1);
    if (hit) return hit;
  }
  for (const item of Object.values(value)) {
    const hit = findDescription(item, depth + 1);
    if (hit) return hit;
  }
  return "";
}

function jsonLdDescription(blocks) {
  for (const block of blocks) {
    try {
      const hit = findDescription(JSON.parse(block));
      if (hit) return cleanText(hit, 1000);
    } catch (_) {}
  }
  return "";
}

function paragraphDescription(paragraphs) {
  const out = [];
  let total = 0;
  for (const paragraph of paragraphs || []) {
    const text = cleanText(paragraph, 500);
    if (text.length < 40 || descriptionNoise(text) || out.includes(text)) continue;
    if (total && total + text.length + 1 > 460) break;
    out.push(text);
    total += text.length + 1;
    if (total >= 260) break;
  }
  return cleanText(out.join(" "), 460);
}

export async function extractHtmlMetadata(rawUrl) {
  const fetched = await fetchSafeHtml(rawUrl);
  // Upstream CDNs can return a branded block page instead of the real article.
  const sample = fetched.html.slice(0, 5000);
  if (/(?:<title[^>]*>\s*(?:ERROR:\s*The request could not be satisfied|Request blocked)|Request blocked[\s\S]{0,600}CloudFront)/i.test(sample)) {
    throw Object.assign(new Error("upstream_blocked"), { status: 502 });
  }
  const meta = new MetaCollector();
  const title = new TextCollector(500);
  const articleH1 = new TextCollector(500);
  const mainH1 = new TextCollector(500);
  const anyH1 = new TextCollector(500);
  const articleP = new ParagraphCollector();
  const mainP = new ParagraphCollector();
  const bodyP = new ParagraphCollector(6, 1200);
  const microDescription = new TextCollector(1200);
  const jsonLd = new JsonLdCollector();

  await new HTMLRewriter()
    .on("meta[property]", meta)
    .on("meta[name]", meta)
    .on("meta[itemprop]", meta)
    .on("title", title)
    .on("article h1", articleH1)
    .on("main h1", mainH1)
    .on("h1", anyH1)
    .on("article p", articleP)
    .on("main p", mainP)
    .on("body p", bodyP)
    .on('[itemprop="description"]', microDescription)
    .on('script[type="application/ld+json"]', jsonLd)
    .transform(new Response(fetched.html, { headers: { "Content-Type": "text/html; charset=utf-8" } }))
    .text();

  const jsonDescription = jsonLdDescription(jsonLd.blocks);
  const bodyDescription = paragraphDescription(articleP.paragraphs) ||
    paragraphDescription(mainP.paragraphs) ||
    paragraphDescription(bodyP.paragraphs);

  const host = new URL(fetched.url).hostname.replace(/^www\./i, "");
  const titleValue = cleanText(
    meta.values["og:title"] || meta.values["twitter:title"] || articleH1.value || mainH1.value || anyH1.value || title.value || host,
    240
  );
  const candidates = [
    ["meta", meta.values["description"]], ["og", meta.values["og:description"]],
    ["twitter", meta.values["twitter:description"]], ["microdata", microDescription.value],
    ["json-ld", jsonDescription], ["body", bodyDescription]
  ].map(([source, value]) => [source, cleanText(value, 1000)]);
  const description = chooseDescription(candidates.map(([, value]) => value), titleValue);
  const source = description ? candidates.find(([, value]) => value === description)?.[0] || "none" : "none";

  return {
    url: fetched.url,
    title: titleValue,
    description,
    provider: "web",
    descriptionSource: source,
    confidence: description ? (source === "body" ? "medium" : "high") : "low"
  };
}
