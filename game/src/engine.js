// TAILWIND COURIER — pure game engine (no DOM, no rendering).
// A courier plane threads 36 canyon checkpoints and drops 12 packages
// across 5 named canyon zones before its fuel or the 52-second wind
// window runs out. The dilemma is measured, not decorative:
//   always-boost -> the tank runs dry around checkpoint 30
//   always-eco   -> the wind window closes first
//   always-cruise-> falls short on fuel unless it rides thermals
//   mixed pilot  -> finishes: boost headwinds, draft thermals, ease off
//                   at drops (boost overshoots a package drop)
// Constants below are the exact numbers the build's simulation gate
// (sim-check.mjs) proves on this engine over 300 seeds.

export const CHECKPOINTS = 36;
export const PACKAGES = 12;
export const ZONE_COUNT = 5;
export const TANK = 55; // fuel units
export const WINDOW = 52; // wind-window seconds before the canyon wind turns
export const SPEED = { boost: 1.6, cruise: 1.0, eco: 0.65 }; // segments per second, before wind
export const BURN = { boost: 2.7, cruise: 1.6, eco: 0.85 }; // fuel per second
export const THERMAL_SAVE = { eco: 0.45, cruise: 0.85 }; // drafting a thermal: slow flight saves most
export const HEADWIND = 0.72;
export const TAILWIND = 1.25;
export const GUST_ECO_TIME = 1.5; // a gust pushes the slow plane off line: segment time x1.5
export const MISS_TIME_PENALTY = 1.0; // seconds lost threading the wrong lane
export const MAX_MISSES = 4; // more than this many missed rings ends the run
export const FINISH_PACKAGES = 10; // a finish needs at least this many of 12 delivered
export const STEER_RATE = 3.0; // altitude lanes per second the plane can climb or sink
export const GUST_PUSH = 0.55; // lanes a gust shoves an eco plane sideways

export const ZONES = [
  { name: 'DAWN REACH', label: 'DAWN' },
  { name: 'MIDDAY FLATS', label: 'MIDDAY' },
  { name: 'DUSK NARROWS', label: 'DUSK' },
  { name: 'NIGHT CUT', label: 'NIGHT' },
  { name: 'DAYBREAK GATE', label: 'DAYBREAK' },
];

export function zoneOf(index) {
  return Math.min(ZONE_COUNT - 1, Math.floor(index / (CHECKPOINTS / ZONE_COUNT)));
}

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// The course is generated, never handcrafted: 36 segments, each with a
// zone, a wind (head/tail/calm), an optional thermal to draft, an
// optional telegraphed gust, a package drop on every 3rd checkpoint
// (12 total), and the altitude lane its ring hangs in.
export function genCourse(seed) {
  const R = rng(seed);
  const segs = [];
  for (let i = 0; i < CHECKPOINTS; i++) {
    const roll = R();
    const wind = roll < 0.30 ? 'head' : roll < 0.55 ? 'tail' : 'calm';
    segs.push({
      i,
      zone: zoneOf(i),
      wind,
      thermal: R() < 0.38,
      gust: R() < 0.22,
      drop: (i + 1) % 3 === 0,
      lane: Math.floor(R() * 3),
      gustDir: R() < 0.5 ? -1 : 1,
    });
  }
  return segs;
}

export function createGame(seed = 20261220) {
  return {
    seed,
    course: genCourse(seed),
    phase: 'title', // title | playing | finished | failed
    segIndex: 0,
    segProgress: 0, // 0..1 through the current segment
    fuel: TANK,
    t: 0,
    delivered: 0,
    overshot: 0,
    nearMiss: 0,
    misses: 0,
    threaded: 0,
    lanePos: 1, // continuous altitude lane position, 0..2
    targetLane: 1,
    mode: 'cruise',
    fail: null, // fuel | time | course | packages
    grade: null,
    score: 0,
    lastEvents: [],
  };
}

export function startRun(g) {
  const fresh = createGame(g.seed);
  fresh.phase = 'playing';
  return fresh;
}

function segSpeed(seg, mode) {
  let speed = SPEED[mode];
  if (seg.wind === 'head') speed *= HEADWIND;
  if (seg.wind === 'tail') speed *= TAILWIND;
  if (seg.gust && mode === 'eco') speed /= GUST_ECO_TIME;
  return speed;
}

function burnRate(seg, mode) {
  let burn = BURN[mode];
  if (seg.thermal && mode !== 'boost') burn *= THERMAL_SAVE[mode];
  return burn;
}

export function gradeFor(g) {
  const points = g.delivered * 100 + Math.round(g.fuel) * 4 + g.nearMiss * 6 - g.misses * 15;
  if (g.delivered >= 12 && g.fuel >= 4) return { grade: 'S', points };
  if (points >= 1180) return { grade: 'A', points };
  if (points >= 1060) return { grade: 'B', points };
  return { grade: 'C', points };
}

function finishSegment(g, seg, events) {
  const threaded = Math.abs(g.lanePos - seg.lane) < 0.5;
  if (threaded) {
    g.threaded++;
    events.push({ type: 'threaded', seg: seg.i });
  } else {
    g.misses++;
    g.t += MISS_TIME_PENALTY;
    events.push({ type: 'missed', seg: seg.i, misses: g.misses });
    if (g.misses > MAX_MISSES) {
      g.phase = 'failed'; g.fail = 'course';
      events.push({ type: 'failed', fail: 'course' });
      return;
    }
  }
  if (seg.gust && g.mode !== 'eco' && threaded) {
    g.nearMiss++;
    events.push({ type: 'gust-near-miss', seg: seg.i, nearMiss: g.nearMiss });
  }
  if (seg.drop) {
    if (threaded && g.mode !== 'boost') {
      g.delivered++;
      events.push({ type: 'delivered', seg: seg.i, delivered: g.delivered });
    } else if (threaded) {
      g.overshot++;
      events.push({ type: 'overshot', seg: seg.i });
    } else {
      events.push({ type: 'drop-missed', seg: seg.i });
    }
  }
  g.segIndex++;
  g.segProgress = 0;
  if (g.segIndex >= CHECKPOINTS) {
    if (g.delivered >= FINISH_PACKAGES) {
      g.phase = 'finished';
      const scored = gradeFor(g);
      g.grade = scored.grade; g.score = scored.points;
      events.push({ type: 'finished', grade: g.grade, score: g.score });
    } else {
      g.phase = 'failed'; g.fail = 'packages';
      events.push({ type: 'failed', fail: 'packages' });
    }
    return;
  }
  const next = g.course[g.segIndex];
  if (next.zone !== seg.zone) events.push({ type: 'zone', zone: next.zone });
  if (next.thermal) events.push({ type: 'thermal-ahead', seg: next.i });
  if (next.gust) events.push({ type: 'gust-ahead', seg: next.i });
}

// Advance the run by dt seconds. input: { laneDir: -1|0|1, targetLane?: 0..2, mode }.
// Returns the events produced this step (also stored on g.lastEvents).
export function step(g, dt, input = {}) {
  const events = [];
  g.lastEvents = events;
  if (g.phase !== 'playing') return events;
  const seg = g.course[g.segIndex];
  if (!seg) return events;

  if (input.mode && SPEED[input.mode]) g.mode = input.mode;
  if (typeof input.targetLane === 'number') {
    g.targetLane = Math.max(0, Math.min(2, input.targetLane));
  } else if (input.laneDir) {
    g.targetLane = Math.max(0, Math.min(2, g.targetLane + input.laneDir));
  }

  // Steering: ease the plane toward the target lane; a gust shoves a
  // slow (eco) plane sideways for the whole segment it blows through.
  const delta = g.targetLane - g.lanePos;
  const move = Math.sign(delta) * Math.min(Math.abs(delta), STEER_RATE * dt);
  g.lanePos += move;
  if (seg.gust && g.mode === 'eco') {
    g.lanePos = Math.max(0, Math.min(2, g.lanePos + seg.gustDir * GUST_PUSH * dt));
  }

  const speed = segSpeed(seg, g.mode);
  g.segProgress += speed * dt;
  g.fuel -= burnRate(seg, g.mode) * dt;
  g.t += dt;

  if (g.fuel < 0) {
    g.fuel = 0;
    g.phase = 'failed'; g.fail = 'fuel';
    events.push({ type: 'failed', fail: 'fuel' });
    return events;
  }
  if (g.t > WINDOW) {
    g.phase = 'failed'; g.fail = 'time';
    events.push({ type: 'failed', fail: 'time' });
    return events;
  }
  if (g.segProgress >= 1) finishSegment(g, seg, events);
  return events;
}

// HUD instruments, always lit: altitude from the lane, speed from the
// throttle and wind, heading as the canyon bends through its zones.
export function instruments(g) {
  const seg = g.course[Math.min(g.segIndex, CHECKPOINTS - 1)];
  const alt = Math.round(820 + g.lanePos * 460 + Math.sin(g.t * 2.1) * 14);
  const spd = Math.round(segSpeed(seg, g.mode) * 62);
  const hdg = (12 + g.segIndex * 7 + Math.round(g.segProgress * 7)) % 360;
  return { alt, spd, hdg, zone: seg.zone, wind: seg.wind, thermal: seg.thermal, gust: seg.gust };
}

// The mixed pilot the simulation gate flies: boost headwinds when the
// pace demands it, draft thermals on eco, cruise gusts (eco gets pushed
// off line), never boost a drop, ease off when fuel runs low.
export function mixedMode(seg, st) {
  const paceNeeded = st.remaining / Math.max(1, WINDOW - st.t);
  if (seg.drop) return seg.thermal ? 'eco' : 'cruise';
  if (seg.wind === 'head') return paceNeeded > 0.9 && st.fuel > 10 ? 'boost' : 'cruise';
  if (seg.gust) return 'cruise';
  if (seg.thermal) return paceNeeded < 0.82 ? 'eco' : 'cruise';
  if (seg.wind === 'tail') return paceNeeded < 0.90 ? 'eco' : 'cruise';
  if (paceNeeded > 1.0 && st.fuel > 8) return 'boost';
  if (st.fuel < 12 && paceNeeded < 0.95) return 'eco';
  return 'cruise';
}
