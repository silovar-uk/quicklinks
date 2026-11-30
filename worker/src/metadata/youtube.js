import { cleanText, timedFetch } from "./security.js";
import { extractHtmlMetadata } from "./html.js";

function youtubeNoise(value) {
  const t=String(value||'').replace(/[’‘]/g,"'").replace(/\s+/g,' ').trim();
  return /(?:videos you watch may be added to (?:the )?tv[' ]s watch history|influence tv recommendations|to avoid this, cancel and sign in to youtube|sign in to confirm (?:that )?you[' ]re not a bot|before you continue to youtube|動画の視聴履歴がテレビ|テレビの視聴履歴に追加|テレビのおすすめ動画に影響|ログインして.*ロボットではない|enjoy the videos and music you love|作成した動画を友だち、家族、世界中の人たちと共有)/i.test(t) || /^(?:sign in|log in|watch later|share|copy link|play video|ログイン|後で見る|共有|リンクをコピー|動画を再生)[.!。]?\s*$/i.test(t);
}

export function parseDurationSeconds(value) {
  if (typeof value==='number') return Number.isFinite(value)&&value>0&&value<=604800?Math.floor(value):null;
  const m=String(value||'').match(/^P(?:(\d+)D)?T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if(!m)return null;
  const n=Number(m[1]||0)*86400+Number(m[2]||0)*3600+Number(m[3]||0)*60+Number(m[4]||0);
  return n>0&&n<=604800?n:null;
}

export function parseVideoChapters(value,duration=null) {
  const arr=[];
  for(const line of String(value||'').split(/\r?\n/)){
    const m=line.trim().match(/^(?:[-*•]\s*)?(?:(\d{1,3}):)?(\d{1,3}):([0-5]\d)\s*(?:[-–—|：]\s*)?(.{2,160})$/);
    if(!m)continue;
    const n=Number(m[1]||0)*3600+Number(m[2])*60+Number(m[3]);
    if((duration&&n>=duration)||arr.some(c=>c.seconds===n))continue;
    arr.push({seconds:n,title:m[4].trim()});
  }
  return arr.sort((a,b)=>a.seconds-b.seconds).slice(0,40);
}

export function youtubeVideoId(rawUrl) {
  let url;
  try { url = new URL(rawUrl); } catch (_) { return ""; }
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  let id = "";

  if (host === "youtu.be") {
    id = url.pathname.split("/").filter(Boolean)[0] || "";
  } else if (host === "youtube.com" || host === "m.youtube.com" || host === "music.youtube.com") {
    if (url.pathname === "/watch") {
      id = url.searchParams.get("v") || "";
    } else {
      const m = url.pathname.match(/^\/(?:shorts|live|embed)\/([^/?#]+)/);
      id = m ? m[1] : "";
    }
  }

  return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : "";
}

function isGenericYoutubeDescription(text) {
  const value = cleanText(text);
  return !value || youtubeNoise(value) ||
    /^Enjoy the videos and music you love/i.test(value) ||
    /^作成した動画を友だち、家族、世界中の人たちと共有/.test(value);
}

async function youtubeOembed(rawUrl) {
  try {
    const endpoint = new URL("https://www.youtube.com/oembed");
    endpoint.searchParams.set("url", rawUrl);
    endpoint.searchParams.set("format", "json");
    const res = await timedFetch(endpoint.href, { headers: { "Accept": "application/json" } });
    if (!res.ok) return null;
    return await res.json();
  } catch (_) {
    return null;
  }
}

export async function resolveYoutubeMetadata(rawUrl, env = {}) {
  const id = youtubeVideoId(rawUrl);
  if (!id) return null;

  if (env.YOUTUBE_API_KEY) {
    try {
      const endpoint = new URL("https://www.googleapis.com/youtube/v3/videos");
      endpoint.searchParams.set("part", "snippet,contentDetails");
      endpoint.searchParams.set("id", id);
      endpoint.searchParams.set("key", env.YOUTUBE_API_KEY);

      const res = await timedFetch(endpoint.href, { headers: { "Accept": "application/json" } });
      if (res.ok) {
        const payload = await res.json();
        const entry = payload?.items?.find(item => item.id === id);
        const snippet = entry?.snippet;
        if (snippet) {
          return {
            url: rawUrl,
            title: cleanText(snippet.title, 240),
            description: isGenericYoutubeDescription(snippet.description) ? "" : cleanText(snippet.description, 1000),
            provider: "youtube",
            descriptionSource: "youtube-api",
            confidence: "high",
            author: cleanText(snippet.channelTitle, 240),
            video: { id, channel: cleanText(snippet.channelTitle,240), thumbnailUrl: snippet.thumbnails?.medium?.url || snippet.thumbnails?.default?.url || "", durationSeconds: parseDurationSeconds(entry.contentDetails?.duration), publishedAt: snippet.publishedAt || null, chapters: parseVideoChapters(snippet.description, parseDurationSeconds(entry.contentDetails?.duration)), source: "youtube-api", fetchedAt: new Date().toISOString() }
          };
        }
      }
    } catch (_) {}
  }

  const pair = await Promise.all([
    youtubeOembed(rawUrl),
    extractHtmlMetadata(`https://www.youtube.com/watch?v=${id}`, { videoOnly: true }).catch(() => null)
  ]);
  const oembed = pair[0];
  const html = pair[1];
  const description = html && !isGenericYoutubeDescription(html.description) ? html.description : "";
  const channel = cleanText(oembed?.author_name || html?.video?.channel || "", 240);

  return {
    url: html?.url || rawUrl,
    title: cleanText(oembed?.title || (html?.title && !/^YouTube$/i.test(html.title) ? html.title : "") || "", 240),
    description,
    provider: "youtube",
    descriptionSource: description ? (html?.descriptionSource || "html") : "none",
    confidence: description ? "medium" : "low",
    author: channel,
    video: { id, channel, thumbnailUrl: oembed?.thumbnail_url || html?.video?.thumbnailUrl || "", durationSeconds: parseDurationSeconds(html?.video?.duration), publishedAt: html?.video?.publishedAt || null, chapters: [], source: "youtube-oembed-meta", fetchedAt: new Date().toISOString() }
  };
}
