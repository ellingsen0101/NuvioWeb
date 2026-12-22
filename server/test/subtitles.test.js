import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { masterPlaylist, parseUpload, timestampMapped } from "../src/subtitles.js";

const ACCESS_KEY = "test-access-key-".padEnd(32, "x");
const ORIGIN = "https://nuvio.test";
const VTT = "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHei\n";

describe("subtitles for TVs", () => {
  let app;
  let base;
  let token;
  before(async () => {
    const workDir = mkdtempSync(path.join(os.tmpdir(), "nuvio-subtitle-test-"));
    const config = loadConfig({
      ACCESS_KEYS: ACCESS_KEY,
      TOKEN_SECRET: "t".repeat(48),
      ALLOWED_ORIGINS: ORIGIN,
      PORT: "0",
      INVITES_FILE: path.join(workDir, "invites.json"),
      CACHE_DIR: path.join(workDir, "cache"),
      ENABLE_TORRENTS: "false"
    });
    config.publicBaseUrl = null;
    app = await createApp(config, { logger: { info() {}, warn() {}, error() {} } });
    base = `http://127.0.0.1:${await app.listen()}`;
    const login = await fetch(`${base}/v1/auth/session`, { method: "POST", body: JSON.stringify({ accessKey: ACCESS_KEY }) });
    token = (await login.json()).token;
  });
  after(() => app.close());

  const api = (pathname, method, body) =>
    fetch(`${base}${pathname}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: body && JSON.stringify(body)
    });

  test("an uploaded track can be read from any origin, but only with its token", async () => {
    // The source is never reachable. Subtitles don't depend on it.
    const created = await (await api("/v1/playback/url", "POST", { url: "https://source.invalid/a.mp4" })).json();
    const response = await api(`/v1/playback/${created.id}/subtitles`, "PUT", { vtt: VTT, language: "no", label: "Norsk" });
    assert.equal(response.status, 200);
    const { url } = await response.json();

    const media = await fetch(url, { headers: { Origin: "https://www.gstatic.com" } });
    assert.equal(media.status, 200);
    assert.equal(media.headers.get("access-control-allow-origin"), "*");
    assert.equal(await media.text(), VTT);
    assert.equal((await fetch(url.split("?")[0])).status, 401);

    const other = await fetch(`${base}/v1/me`, { headers: { Origin: "https://www.gstatic.com" } });
    assert.equal(other.headers.get("access-control-allow-origin"), null);
  });

  test("anything but a reasonably sized WebVTT file is refused", async () => {
    const created = await (await api("/v1/playback/url", "POST", { url: "https://source.invalid/b.mp4" })).json();
    assert.equal((await api(`/v1/playback/${created.id}/subtitles`, "PUT", { vtt: "<html>" })).status, 400);
    assert.equal((await api(`/v1/playback/${created.id}/subtitles`, "PUT", { vtt: `WEBVTT\n${"x".repeat(1100000)}` })).status, 413);
  });

  test("HLS subtitles carry the video's first timestamp, and labels can't break the playlist", () => {
    assert.match(timestampMapped(VTT, 10), /^WEBVTT\nX-TIMESTAMP-MAP=MPEGTS:900000,LOCAL:00:00:00\.000\n/);
    const upload = parseUpload({ vtt: VTT, label: 'a"\n#EXT-X-ENDLIST', language: "no" });
    const master = masterPlaylist(upload, 2, "?t=x");
    assert.match(master, /NAME="a#EXT-X-ENDLIST"/);
    assert.match(master, /hls\/2\/index\.m3u8\?t=x/);
  });
});
