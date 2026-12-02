/**
 * Our own stand-in drawings, one per mood, shown until an approved animation replaces them.
 * Everything has a dark outline and its own ground, so it reads on pale and dark skies alike.
 * A part with a cmp- class may move; it gets no transform attribute, which the animation would replace.
 */
import type { ReactNode } from 'react';
import type { Mood } from '../characters/moods';

const INK = '#2f2145';
const SKIN = '#f0b184';
const HAIR = '#5a3424';
const SHIRT = '#ff7a59';
const TROUSERS = '#3f66c4';
const FUR = '#f8dcae';
const PATCH = '#b86f3c';
const WATER = '#6cc4f5';
const GRASS = '#67bd62';
const STAR = '#ffd75a';

type Face = 'happy' | 'calm' | 'sad' | 'asleep';

const EYES: Record<Face, ReactNode> = {
  happy: <path d="M-9 1q3-5 6 0M3 1q3-5 6 0" fill="none" />,
  calm: <path d="M-6-1v2M6-1v2" fill="none" strokeWidth="3.6" />,
  sad: <path d="M-6 1v2M6 1v2M-10-4l7-3M10-4l-7-3" fill="none" strokeWidth="2.6" />,
  asleep: <path d="M-9 0q3 4 6 0M3 0q3 4 6 0" fill="none" />,
};

const MOUTHS: Record<Face, ReactNode> = {
  happy: <path d="M-6 7q6 10 12 0z" fill="#8c2f45" />,
  calm: <path d="M-4 8q4 4 8 0" fill="none" />,
  sad: <path d="M-5 11q5-5 10 0" fill="none" />,
  asleep: <ellipse cx="0" cy="9" rx="2.2" ry="2.6" fill="#8c2f45" />,
};

function Head({ face }: { face: Face }) {
  return (
    <>
      <circle r="18" fill={SKIN} />
      <path d="M-18-2C-20-17-9-23 1-22C13-22 20-13 18-1C12-3 8-7 6-11C1-5-8-2-18-2Z" fill={HAIR} />
      <path d="M0-21q0-9 9-8q-5 2-3 8" fill={HAIR} />
      <g fill="#f2776f" stroke="none" opacity="0.55">
        <circle cx="-11" cy="7" r="3.4" />
        <circle cx="11" cy="7" r="3.4" />
      </g>
      {EYES[face]}
      {MOUTHS[face]}
    </>
  );
}

function PuppyHead({ face }: { face: Face }) {
  const droop = face === 'sad' || face === 'asleep';
  return (
    <>
      <circle r="15" fill={FUR} />
      <path d={droop ? 'M-9-11C-22-10-24 6-19 14C-12 15-11 3-9-11Z' : 'M-8-12C-21-17-25-3-20 6C-13 7-11-2-8-12Z'} fill={PATCH} />
      <path d={droop ? 'M9-11C22-10 24 6 19 14C12 15 11 3 9-11Z' : 'M8-12C21-17 25-3 20 6C13 7 11-2 8-12Z'} fill={PATCH} />
      <ellipse cy="6" rx="8" ry="6.5" fill="#fff3dc" stroke="none" />
      {face === 'asleep' || face === 'happy' ? (
        <path d={face === 'happy' ? 'M-8-2q2.5-4 5 0M3-2q2.5-4 5 0' : 'M-8-2q2.5 3 5 0M3-2q2.5 3 5 0'} fill="none" strokeWidth="2" />
      ) : (
        <path d="M-5.5-3v1.5M5.5-3v1.5" fill="none" strokeWidth="3.4" />
      )}
      <ellipse cy="2.5" rx="3.4" ry="2.5" fill={INK} stroke="none" />
      {face === 'happy' && <path d="M-3 8q3 9 6 0z" fill="#f4768a" strokeWidth="1.8" />}
      <path d="M0 5v2.5M-4 8q2 2 4-.5q2 2.5 4 .5" fill="none" strokeWidth="1.8" />
    </>
  );
}

/** Sitting, with its feet at (0, 0). */
function Puppy({ face }: { face: Face }) {
  return (
    <>
      <path className={face === 'sad' ? undefined : 'cmp-wag'} d={face === 'sad' ? 'M13-8q14 0 18 6q-8 4-18 0z' : 'M13-9q15-3 14-19q-9 2-9 11z'} fill={PATCH} />
      <path d="M-15 0C-18-20-9-30 0-30S18-20 15 0Z" fill={FUR} />
      <path d="M5-24q12 4 10 17q-10-2-10-17z" fill={PATCH} stroke="none" />
      <path d="M-7-16V0M7-16V0" fill="none" />
      <path d="M-12 0q0-6 5-6t5 6zM2 0q0-6 5-6t5 6z" fill="#fff3dc" />
      <g transform="translate(0 -37)">
        <PuppyHead face={face} />
      </g>
    </>
  );
}

/** A limb: a coloured stroke with the same dark edge as everything else. */
function Limb({ d, colour, width = 8 }: { d: string; colour: string; width?: number }) {
  return (
    <>
      <path d={d} fill="none" strokeWidth={width + 4.4} />
      <path d={d} fill="none" stroke={colour} strokeWidth={width} />
    </>
  );
}

const Hand = ({ x, y }: { x: number; y: number }) => <circle cx={x} cy={y} r="5" fill={SKIN} />;

const Ground = ({ fill }: { fill: string }) => <ellipse cx="100" cy="143" rx="93" ry="13" fill={fill} />;

function Flower({ x, y, petal }: { x: number; y: number; petal: string }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <g className="cmp-sway">
        <path d="M0 0V-19" fill="none" stroke="#2f7d46" strokeWidth="3" />
        <path d="M0-8q8-8 12-2q-5 6-12 2z" fill="#3f9d55" strokeWidth="1.6" />
        <g transform="translate(0 -23)" strokeWidth="1.8">
          {[0, 72, 144, 216, 288].map((turn) => (
            <circle key={turn} cy="-6" r="5.2" fill={petal} transform={`rotate(${turn})`} />
          ))}
          <circle r="4" fill={STAR} />
        </g>
      </g>
    </g>
  );
}

const Star = ({ x, y, size }: { x: number; y: number; size: number }) => (
  <g transform={`translate(${x} ${y}) scale(${size})`}>
    <path className="cmp-twinkle" d="M0-8Q1.6-1.6 8 0Q1.6 1.6 0 8Q-1.6 1.6-8 0Q-1.6-1.6 0-8Z" fill={STAR} strokeWidth="1.4" />
  </g>
);

const Drop = ({ x, y }: { x: number; y: number }) => (
  <g transform={`translate(${x} ${y})`}>
    <path className="cmp-fall" d="M0-6Q5 2 3 4.5A4 4 0 0 1-3 4.5Q-5 2 0-6Z" fill={WATER} stroke="#e9f8ff" strokeWidth="1.6" />
  </g>
);

function SunnyPlay() {
  return (
    <>
      <Ground fill={GRASS} />
      <Flower x={24} y={142} petal="#ff8fb1" />
      <Flower x={180} y={141} petal="#ffffff" />
      <g className="cmp-hop">
        <Limb d="M66 118L58 139M80 118L92 137" colour={TROUSERS} width={9} />
        <Limb d="M62 94Q46 88 43 70M84 94Q100 88 103 70" colour={SKIN} width={7} />
        <path d="M60 91Q73 83 86 91L89 121H57Z" fill={SHIRT} />
        <g transform="translate(73 68) rotate(-5)">
          <Head face="happy" />
        </g>
      </g>
      <g transform="translate(135 141)">
        <g className="cmp-hop">
          <Puppy face="happy" />
        </g>
      </g>
      <Flower x={47} y={150} petal="#b99bff" />
      <Flower x={163} y={151} petal="#ff9f43" />
      <g className="cmp-sway">
        <path d="M122 46q-12-14-14-3t14 3q2 15 11 8t-11-8q12-14 14-3t-14 3z" fill="#ffd75a" strokeWidth="1.8" />
      </g>
    </>
  );
}

function RainSplash() {
  return (
    <>
      <Ground fill="#8497ad" />
      <g className="cmp-ripple">
        <ellipse cx="78" cy="143" rx="46" ry="8" fill={WATER} />
        <ellipse cx="78" cy="143" rx="31" ry="4.5" fill="none" stroke="#e9f8ff" strokeWidth="2" />
      </g>
      <Limb d="M70 114L63 132M84 114L92 131" colour={TROUSERS} width={9} />
      <path d="M55 128h13v9q0 5-6 5H50q-2-7 5-9zM87 127h13l1 6q7 2 5 9H94q-6 0-6-5z" fill={STAR} />
      <path d="M65 89Q77 81 89 89L95 117H59Z" fill={STAR} />
      <g transform="translate(76 70)">
        <Head face="happy" />
      </g>
      <path d="M103 99V46" fill="none" strokeWidth="3.4" />
      <Limb d="M87 95L103 90" colour={STAR} width={7} />
      <Hand x={103} y={90} />
      <path d="M45 50C48 6 148 2 156 46q-9-9-19 0q-9-9-18 0q-9-9-18 0q-9-9-19 0q-9-9-18 0q-9-7-19 4z" fill="#f0506e" />
      <path d="M101 14Q80 24 82 46M101 14q22 10 18 32M101 14v-7" fill="none" strokeWidth="2" />
      <path d="M46 131q-8-12-16-9M52 122q-3-10-10-13M108 131q8-12 16-9" fill="none" stroke="#e9f8ff" strokeWidth="3" />
      <g transform="translate(150 142)">
        <Puppy face="happy" />
      </g>
      <Drop x={22} y={44} />
      <Drop x={34} y={86} />
      <Drop x={174} y={34} />
      <Drop x={186} y={78} />
      <Drop x={160} y={66} />
      <Drop x={16} y={112} />
    </>
  );
}

function WindowSad() {
  return (
    <>
      {/* A warm room around a cold window. */}
      <rect x="14" y="6" width="172" height="150" rx="14" fill="#f4c98b" />
      <rect x="32" y="18" width="136" height="104" rx="6" fill="#53677f" />
      <path d="M52 30l-8 16M78 26l-8 16M150 34l-8 16M128 24l-8 16M60 62l-8 16M158 72l-8 16" fill="none" stroke="#b8d4ee" strokeWidth="2.4" />
      <Drop x={46} y={90} />
      <Drop x={110} y={44} />
      <Drop x={152} y={102} />
      <path d="M100 18v104M32 62h136" fill="none" stroke="#fff3dc" strokeWidth="4" />
      <path d="M32 18h22q2 62-22 82zM168 18h-22q-2 62 22 82z" fill="#d95d6a" />
      <path d="M55 127Q55 98 78 98t23 29Z" fill="#7c6bc4" />
      <g transform="translate(79 84) rotate(11)">
        <Head face="sad" />
      </g>
      <g transform="translate(132 127)">
        <g transform="scale(0.9)">
          <g transform="translate(0 -24)">
            <PuppyHead face="sad" />
          </g>
        </g>
      </g>
      <rect x="22" y="122" width="156" height="13" rx="5" fill="#fff3dc" />
      <Limb d="M62 123Q80 131 90 108" colour="#7c6bc4" />
      <Hand x={91} y={103} />
      <path d="M115 126q0-8 7-8t7 8zM136 126q0-8 7-8t7 8z" fill="#fff3dc" />
    </>
  );
}

function NightSleep() {
  return (
    <>
      <path d="M154 12a26 26 0 1 0 29 36a21 21 0 0 1-29-36z" fill={STAR} />
      <Star x={26} y={34} size={1} />
      <Star x={68} y={18} size={0.7} />
      <Star x={112} y={40} size={0.85} />
      <Star x={188} y={78} size={0.65} />
      <Ground fill="#4c5a99" />
      <rect x="14" y="112" width="62" height="30" rx="14" fill="#fff3dc" />
      <g className="cmp-breathe">
        <path d="M54 144C56 110 84 100 108 108S134 130 132 144Z" fill="#7c6bc4" />
        <path d="M62 120q28-12 60 4" fill="none" stroke="#c9bcff" strokeWidth="5" />
      </g>
      <g transform="translate(48 113) rotate(-20)">
        <Head face="asleep" />
      </g>
      <Hand x={66} y={132} />
      <g className="cmp-breathe">
        <path d="M133 143C130 113 190 108 189 143Z" fill={FUR} />
        <path d="M168 118q18 4 18 20q-16 0-18-20z" fill={PATCH} />
        <path d="M185 142q-8 10-34 4q18-3 22-11z" fill={PATCH} />
      </g>
      <g transform="translate(144 131) rotate(-8)">
        <PuppyHead face="asleep" />
      </g>
      {/* Sleep marks, outlined twice so they show on any sky. */}
      <g className="cmp-twinkle">
        <path d="M82 76h12L82 90h12M101 56h9l-9 11h9" fill="none" strokeWidth="6" />
        <path d="M82 76h12L82 90h12M101 56h9l-9 11h9" fill="none" stroke="#ffffff" strokeWidth="2.6" />
      </g>
    </>
  );
}

function Idle() {
  return (
    <>
      <Ground fill="#8fbf7a" />
      <g className="cmp-breathe">
        <path d="M61 99Q75 90 89 99L92 130H58Z" fill="#2fa7a0" />
        <g transform="translate(75 76)">
          <Head face="calm" />
        </g>
      </g>
      <Limb d="M66 133L40 139M84 133L110 139" colour={TROUSERS} width={11} />
      <path d="M40 131q-11 0-10 9t12 6zM110 131q11 0 10 9t-12 6z" fill={SHIRT} />
      <g className="cmp-breathe">
        <Limb d="M63 104Q51 112 51 126M87 104Q99 112 99 126" colour="#2fa7a0" width={7} />
        <Hand x={51} y={129} />
        <Hand x={99} y={129} />
      </g>
      <g transform="translate(148 142)">
        <Puppy face="calm" />
      </g>
    </>
  );
}

const SCENES: Record<Mood, () => ReactNode> = {
  sunny_play: SunnyPlay,
  rain_splash: RainSplash,
  window_sad: WindowSad,
  night_sleep: NightSleep,
  idle: Idle,
};

export function Placeholder({ mood }: { mood: Mood }) {
  const Scene = SCENES[mood];
  return (
    <svg
      viewBox="0 0 200 160"
      data-placeholder={mood}
      focusable="false"
      stroke={INK}
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <Scene />
    </svg>
  );
}
