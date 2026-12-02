/**
 * The girl and puppy for one mood. With approved art: the poster first, then (motion allowed, no Data Saver)
 * a muted looping video that fades in once it is really playing. Any failure falls back to the poster, and a
 * poster that cannot load falls back to the drawn placeholder. Hidden from screen readers: it only restates
 * the weather, which the page already gives as text.
 */
import { useEffect, useRef, useState } from 'react';
import type { Mood } from '../characters/moods';
import { useCardMotion, useRunning } from '../cards/CardShell';
import { usePaused } from '../lib/paused';
import type { Tier } from '../lib/tier';
import './companion.css';
import { manifest, type ArtAsset } from './manifest';
import { Placeholder } from './Placeholder';

export interface ArtPlayerProps {
  mood: Mood;
  tier: Tier;
  /** Defaults to the mood's entry in the manifest. */
  asset?: ArtAsset;
}

const saveData = () => (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;

export function ArtPlayer({ mood, tier, asset = manifest[mood] }: ArtPlayerProps) {
  // A new mood starts afresh, so a video still loading for the old one can never show under the new one.
  return <Player key={mood} mood={mood} tier={tier} asset={asset} />;
}

function Player({ mood, tier, asset }: ArtPlayerProps) {
  const motion = useCardMotion(tier);
  const { ref, running } = useRunning<HTMLDivElement>();
  const paused = usePaused();
  // Paused before the video came: the poster alone. Paused after: the same video stays, frozen on its frame.
  const [videoAllowed, setVideoAllowed] = useState(!paused);
  if (!paused && !videoAllowed) setVideoAllowed(true);
  const [poster, setPoster] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [videoFailed, setVideoFailed] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const keptWhole = useRef(false);
  const wholeFetch = useRef<AbortController | null>(null);

  // Unmount or a new mood ends the whole-file download.
  useEffect(() => () => wholeFetch.current?.abort(), []);

  useEffect(() => {
    if (!video) return;
    // When the video goes, its download goes too: without sources, load() resets it and stops the network.
    return () => {
      // Still in the page: a development re-run of effects, not a removal.
      if (video.isConnected) return;
      video.querySelectorAll('source').forEach((source) => source.remove());
      video.load();
    };
  }, [video]);

  useEffect(() => {
    if (!video) return;
    if (!running) {
      video.pause();
      return;
    }
    video.play().catch((error: unknown) => {
      // A pause while play() was pending is not a failure; a refusal (power saving, policy) is.
      if (!(error instanceof DOMException && error.name === 'AbortError')) setVideoFailed(true);
    });
  }, [video, running]);

  if (!asset || poster === 'failed') {
    return (
      <div ref={ref} className="atm-companion" aria-hidden="true" data-motion={motion} data-running={running}>
        <Placeholder mood={mood} />
      </div>
    );
  }

  const fail = () => setVideoFailed(true);
  const onPlaying = () => {
    setPlaying(true);
    // Browsers ask for video in byte ranges (206), which the service worker does not keep. One whole-file
    // request lets it keep a full copy, so the art still plays offline. No worker in control: nothing to keep it.
    if (keptWhole.current || !video?.currentSrc || !navigator.serviceWorker?.controller) return;
    keptWhole.current = true;
    const controller = new AbortController();
    wholeFetch.current = controller;
    fetch(video.currentSrc, { signal: controller.signal })
      // The worker keeps its own copy; the page needs none of the body.
      .then((response) => response.body?.cancel())
      .catch(() => {});
  };
  const showVideo = videoAllowed && motion !== 'none' && !saveData() && poster === 'ready' && !videoFailed;
  const objectPosition = asset.focus ?? '50% 60%';
  return (
    <div ref={ref} className="atm-art-media" aria-hidden="true" data-running={running}>
      <img src={asset.poster} alt="" style={{ objectPosition }} onLoad={() => setPoster('ready')} onError={() => setPoster('failed')} />
      {showVideo && (
        <video
          ref={setVideo}
          muted
          loop
          playsInline
          preload="auto"
          style={{ objectPosition }}
          data-playing={playing}
          onPlaying={onPlaying}
          onError={fail}
        >
          {asset.webm && <source src={asset.webm} type="video/webm" />}
          {/* The error of the last source is the one that means no source worked. */}
          <source src={asset.mp4} type="video/mp4" onError={fail} />
        </video>
      )}
    </div>
  );
}
