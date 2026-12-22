// Subtitles a player uploads so that a TV can fetch them, for Chromecast and AirPlay.

export const MAX_SUBTITLE_BYTES = 1024 * 1024;

const clean = (value, fallback, length) => String(value || "").replace(/["\r\n]/g, "").trim().slice(0, length) || fallback;

export function parseUpload(body = {}) {
  const vtt = typeof body.vtt === "string" ? body.vtt.replace(/\r\n?/g, "\n") : "";
  if (!vtt.startsWith("WEBVTT")) return null;
  return { vtt, language: clean(body.language, "und", 8), label: clean(body.label, "Subtitles", 40) };
}

// HLS needs to be told which video timestamp the first subtitle second belongs to.
export function timestampMapped(vtt, firstPts = 0) {
  const map = `X-TIMESTAMP-MAP=MPEGTS:${Math.max(0, Math.round(firstPts * 90000))},LOCAL:00:00:00.000`;
  return vtt.replace(/^WEBVTT[^\n]*\n/, (header) => `${header}${map}\n`);
}

export function subtitlePlaylist(duration, query) {
  const seconds = Math.max(1, Math.ceil(duration || 0));
  return [
    "#EXTM3U",
    "#EXT-X-VERSION:3",
    `#EXT-X-TARGETDURATION:${seconds}`,
    "#EXT-X-PLAYLIST-TYPE:VOD",
    `#EXTINF:${seconds},`,
    `subtitles-hls.vtt${query}`,
    "#EXT-X-ENDLIST",
    ""
  ].join("\n");
}

export function masterPlaylist({ language, label }, generation, query) {
  return [
    "#EXTM3U",
    "#EXT-X-VERSION:7",
    `#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="${label}",LANGUAGE="${language}",DEFAULT=YES,AUTOSELECT=YES,URI="subtitles.m3u8${query}"`,
    '#EXT-X-STREAM-INF:BANDWIDTH=8000000,SUBTITLES="subs"',
    `hls/${generation}/index.m3u8${query}`,
    ""
  ].join("\n");
}
