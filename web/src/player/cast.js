// Chromecast, through Google's Cast sender library and its default receiver. Only Chrome-based
// browsers have it: no browser on iPhone or iPad can cast this way, which is what AirPlay is for.
const SENDER_URL = "https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1";

// What the oldest Chromecast plays. A stream prepared for these plays on every model.
export const CAST_CAPABILITIES = {
  hlsNative: false,
  mse: true,
  h264: true,
  hevc: false,
  vp9: false,
  av1: false,
  aac: true,
  ac3: false,
  eac3: false,
  opus: false
};

export function canUseCast(userAgent = navigator.userAgent) {
  return Boolean(globalThis.chrome) && /Chrome\//.test(userAgent) && !/iPad|iPhone|iPod|CriOS|EdgiOS/.test(userAgent);
}

let loading = null;

// Resolves to true once the library is ready and the browser says it can cast.
export function loadCast() {
  if (!canUseCast()) return Promise.resolve(false);
  loading ||= new Promise((resolve) => {
    const ready = (available) => {
      if (available && globalThis.cast?.framework) {
        globalThis.cast.framework.CastContext.getInstance().setOptions({
          receiverApplicationId: globalThis.chrome.cast.media.DEFAULT_MEDIA_RECEIVER_APP_ID,
          autoJoinPolicy: globalThis.chrome.cast.AutoJoinPolicy.ORIGIN_SCOPED
        });
      }
      resolve(Boolean(available && globalThis.cast?.framework));
    };
    if (globalThis.cast?.framework) {
      ready(true);
      return;
    }
    globalThis.__onGCastApiAvailable = ready;
    const script = document.createElement("script");
    script.src = SENDER_URL;
    script.onerror = () => resolve(false);
    document.head.append(script);
  });
  return loading;
}

// Asks which TV to use and returns a handle for it, or null when the person closes the chooser.
export async function startCast({ onChange, onEnded, onFinished }) {
  const { framework } = globalThis.cast;
  const media = globalThis.chrome.cast.media;
  const context = framework.CastContext.getInstance();
  try {
    await context.requestSession();
  } catch (error) {
    if (error === "cancel" || error?.code === "cancel") return null;
    throw new Error("Couldn't connect to the TV. Check that it's on the same network.");
  }
  const session = context.getCurrentSession();
  if (!session) return null;

  const player = new framework.RemotePlayer();
  const controller = new framework.RemotePlayerController(player);
  let finished = false;
  let lastTime = 0;
  let closed = false;

  const handle = () => {
    if (closed) return;
    const current = session.getMediaSession();
    if (current?.idleReason === media.IdleReason.FINISHED) {
      if (!finished) {
        finished = true;
        onFinished?.();
      }
      return;
    }
    if (!player.isConnected) {
      close();
      onEnded?.(lastTime);
      return;
    }
    if (player.isMediaLoaded) lastTime = player.currentTime;
    onChange?.();
  };
  const event = framework.RemotePlayerEventType.ANY_CHANGE;
  controller.addEventListener(event, handle);

  function close() {
    closed = true;
    controller.removeEventListener(event, handle);
  }

  return {
    deviceName: session.getCastDevice()?.friendlyName || "your TV",
    time: () => (player.isMediaLoaded ? player.currentTime : lastTime),
    paused: () => player.isPaused,
    seekableEnd: () => session.getMediaSession()?.liveSeekableRange?.end ?? (player.duration || 0),
    playOrPause: () => controller.playOrPause(),
    seek(seconds) {
      player.currentTime = seconds;
      controller.seek();
    },
    async load({ url, kind, title, startAt = 0, subtitles = null }) {
      const info = new media.MediaInfo(url, kind === "hls" ? "application/vnd.apple.mpegurl" : "video/mp4");
      info.streamType = media.StreamType.BUFFERED;
      if (kind === "hls") {
        // The backend converts H.264 into transport-stream segments.
        info.hlsSegmentFormat = media.HlsSegmentFormat.TS;
        info.hlsVideoSegmentFormat = media.HlsVideoSegmentFormat.MPEG2_TS;
      }
      info.metadata = new media.GenericMediaMetadata();
      info.metadata.title = title;
      if (subtitles) {
        const track = new media.Track(1, media.TrackType.TEXT);
        track.trackContentId = subtitles.url;
        track.trackContentType = "text/vtt";
        track.subtype = media.TextTrackType.SUBTITLES;
        track.name = subtitles.label;
        track.language = subtitles.language;
        info.tracks = [track];
      }
      const request = new media.LoadRequest(info);
      request.currentTime = startAt;
      request.activeTrackIds = subtitles ? [1] : [];
      finished = false;
      lastTime = startAt;
      await session.loadMedia(request);
    },
    stop() {
      close();
      context.endCurrentSession(true);
    }
  };
}
