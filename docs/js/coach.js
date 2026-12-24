// Only checks with a published mark get a verdict: "watch" outside it, "good" clearly inside it.
// A reference is a measured observation without a verdict. "info" means unavailable.
// The comparisons below are practice prompts, never proof of a fault. See README
// for the sources, what they measured in 3D, and why our 2D estimates are limited.
const TOP_AWAY_IN = 1.8; // Sportsbox via MyGolfSpy, furthest trailing edge across four groups
const IMPACT_IN = [3, 6]; // Sportsbox, Adam Scott's Smooth Swing. TPI's hanging back page: about 4
const DEPTH_IN = 2; // Onform, Fixing Your Slice with 3D Video Analysis
// TPI and Golf Monthly define this one by direction alone: the upper body should not point at the
// target. The slack is not a benchmark. It is room for a slightly tilted phone and tracker noise.
const LEAN_SLACK = 2.5;
const when = { address: 'At setup', top: 'Top of the backswing', impact: 'Near impact', finish: 'At the finish' };
const deg = (v) => `${Math.round(v)}°`;

export function diagnose(m, U, w) {
  const findings = [];
  const fo = m.view === 'fo';
  // Impossible timing puts the key moments themselves in doubt. That includes slow motion nobody
  // has marked: stretching good swings in time changed the verdicts in 14 of 36 tries.
  const reliable = m.graded && !m.tempo.unreal && !m.shaky && m.offSquare <= 28;
  const doubt = m.tempo.unreal ? 'The timing looks wrong, so the key moments may be off. No verdict until that is sorted out.'
    : 'The camera was shaky or off to one side, so treat this as a rough guide with no verdict.';
  // prompt: what to say when the check falls outside its published mark. good: when it is clearly inside.
  // Both are undefined for the measurements that have no published mark.
  const add = (id, topic, show, at, order, rows, saw, prompt, good) => {
    const base = { id, topic, show, at, order, when: id === 'tempo' ? 'The whole swing' : when[at], misses: [] };
    if (!m.graded || !rows) {
      const reason = m.ungraded === 'moving' ? 'The picture shifted during the swing.'
        : !m.graded ? 'The camera angle or direction is unclear.' : saw;
      findings.push({ ...base, status: 'info', name: topic, rows: [], saw: reason });
    } else {
      const graded = prompt !== undefined;
      const item = { ...base, status: 'reference', name: topic, rows, saw: graded && !reliable ? doubt : saw };
      if (reliable && prompt) Object.assign(item, prompt, { status: 'watch' });
      else if (reliable && good) Object.assign(item, good, { status: 'good' });
      findings.push(item);
    }
  };
  const row = (label, value) => ({ label, value });
  const move = (v, pos, neg) => U.tiny(v) ? 'near the setup line' : `${U.dist(v)} ${v > 0 ? pos : neg}`;
  const lateral = v => move(v, 'toward the target', 'away from the target');
  // Require the comparison to survive both display rounding and the observed
  // shared foot motion. No subtraction or camera correction in the reported value.
  const above = (v, limit) => U.inches(v - m.drift) > limit && U.roundedInches(v) > limit;
  const below = (v, limit) => U.inches(v + m.drift) < limit && U.roundedInches(v) < limit;
  // "Good" has to survive the same doubts, so a value near the mark gets no verdict either way.
  const within = (v, lo, hi) => U.inches(v - m.drift) >= lo && U.inches(v + m.drift) <= hi;
  const hidden = 'I could not see the necessary body points clearly. Keep your whole body in the picture.';

  if (fo) {
    add('setup', 'Stance width', 'stance', 'address', 1,
      Number.isFinite(m.stance) ? [row('Ankle spacing compared with shoulders', `${m.stance.toFixed(1)}× as wide`)] : null,
      Number.isFinite(m.stance) ? 'Width varies by club. Compare with a comfortable setup using the same club.' : hidden);

    const away = -m.hips.top;
    // TPI shows that turning around a stable trail hip can move the pelvis centre.
    // Check that the trail hip and knee moved away too, relative to the trail ankle.
    add('sway', 'Hips at the top', 'sway', 'top', 3, [row('Hip centre from setup', lateral(-away))],
      away > 0 && above(away, TOP_AWAY_IN)
        ? `I did not see your ${w.trail} hip and knee clearly move that way too, so this may just be your turn. Compare it on your next swing.`
        : 'Some movement away early is normal. Watch whether your hips start coming back by the top.',
      above(away, TOP_AWAY_IN) && m.hips.trailMoved && {
        name: 'Your hips are still back at the top', aka: 'a sway', misses: ['thin'],
        saw: `Your hips are about ${U.dist(away)} away from the target compared with setup. Your ${w.trail} hip and knee moved that way too.`,
        cost: 'A longer move back to centre can make it harder to contact the ball before the turf.',
        why: `You may be sliding sideways as you turn. Try letting your ${w.trail} hip turn behind you.`,
        home: { name: 'Turn beside a wall', how: `Stand with your ${w.trail} side a hand’s width from a wall. Cross your arms and turn back slowly. Keep that gap as your ${w.trail} hip turns behind you.` },
        range: { name: 'Rehearse, then hit', how: 'Make that turn once without a ball. Hit an easy iron shot with the same feel. Alternate and notice whether contact gets cleaner.' },
        done: `At the top, look for the hip dot closer to the dashed setup line, about ${U.mark(TOP_AWAY_IN)} away from the target or less.`,
      }, within(away, -TOP_AWAY_IN, TOP_AWAY_IN) && {
        name: 'Your hips stay centred going back',
        saw: `At the top your hips are ${U.tiny(away) ? 'on the line where they started' : `${lateral(-away)}, close to where they started`}. Tour players are near their setup position by the top too.`,
      });

    const lean = m.spine.top;
    add('reverse', 'Upper body at the top', 'lean', 'top', 4,
      Number.isFinite(lean) ? [row('Shoulders relative to hips', Math.abs(lean) < 1.5 ? 'upright' : `${deg(Math.abs(lean))} ${lean > 0 ? 'away from' : 'toward'} the target`)] : null,
      Number.isFinite(lean) ? 'This line joins the middle of your hips and shoulders. Yours is too close to upright to call from one camera.' : hidden,
      lean < -LEAN_SLACK && {
        name: 'You lean toward the target at the top', aka: 'a reverse spine angle', misses: ['slice'],
        saw: `At the top your upper body tilts ${deg(-lean)} toward the target. Coaches want it to point slightly away.`,
        cost: 'It can be hard to start down with your lower body from here, so your shoulders take over. Coaches link that to slices and uneven contact, and to lower back strain.',
        why: `Your hips may be sliding away from the target while your chest stays put, or your ${w.trail} hip may not be turning behind you.`,
        home: { name: 'Carry a heavy ball', how: `Without a club, hold your hands out as if carrying a heavy ball. Turn back slowly until you could drop it just outside your ${w.trail} foot. Feel your chest move over your ${w.trail} thigh. Turn through and repeat.` },
        range: { name: 'Rehearse, then hit', how: `Make that turn once with a club and stop at the top. Check that your chest is over your ${w.trail} thigh. Then hit an easy half shot with the same feel.` },
        done: `At the top, look for your upper body tilting at least ${Math.ceil(LEAN_SLACK)}° away from the target.`,
      }, lean > LEAN_SLACK && {
        name: 'You turn without leaning at the target',
        saw: `At the top your upper body tilts ${deg(lean)} away from the target. That is the direction coaches look for.`,
      });

    const v = m.hips.impact;
    const little = below(v, IMPACT_IN[0]), far = above(v, IMPACT_IN[1]);
    const check = `Compare with about ${U.mark(IMPACT_IN[0])} to ${U.mark(IMPACT_IN[1])} toward the target near impact. The right amount varies by golfer.`;
    add('shift', 'Hips near impact', 'shift', 'impact', 5, [row('Hip centre from setup', lateral(v))],
      `This is close to the edge of what coaches describe, about ${U.mark(IMPACT_IN[0])} to ${U.mark(IMPACT_IN[1])} toward the target, so I would not call it either way.`,
      little ? {
        name: 'Your hips stay back near impact', misses: ['fat'],
        saw: `Near impact your hips are ${lateral(v)}. The dashed line marks setup.`,
        cost: 'If you stay back, an iron can hit the turf before the ball.',
        why: `You may be starting down with your arms before you move toward your ${w.lead} side.`,
        home: { name: 'Step and turn', how: `Without a club, start with feet together. Turn back, take a small step toward the target with your ${w.lead} foot and turn through to a balanced finish.` },
        range: { name: 'Brush past the ball', how: 'Rehearse the step, then take your normal stance. Hit easy short irons and check that the first brush of grass is on the target side of the ball.' },
        done: check,
      } : far && {
        name: 'Your hips travel far toward the target', aka: 'a slide', misses: [],
        saw: `Your hips move about ${U.dist(v)} toward the target from setup to near impact.`,
        cost: 'Too much sideways travel can make it harder to turn through in balance.',
        why: `You might keep pushing sideways after reaching your ${w.lead} side.`,
        home: { name: 'Turn through', how: `Cross your arms. Shift gently toward your ${w.lead} foot, then turn your belt buckle toward the target. Pause in balance.` },
        range: { name: 'Hold the finish', how: 'Hit easy half shots, turning through to face the target. Hold each finish until the ball lands. Slow down if you need a step.' },
        done: check,
      }, within(v, ...IMPACT_IN) && {
        name: 'Your hips move forward in time',
        saw: `Near impact your hips are ${lateral(v)}. Coaches describe about ${U.mark(IMPACT_IN[0])} to ${U.mark(IMPACT_IN[1])}.`,
      });

    add('head', 'Head position near impact', 'headSide', 'impact', 6,
      m.head.seen ? [row('Sideways from setup', lateral(m.head.sideImpact))] : null,
      m.head.seen ? 'The rings compare your head with setup. The camera cannot place it relative to the ball.' : hidden);
  } else {
    const k = m.knee;
    const setup = [row('Forward tilt from vertical', deg(m.spine.address))];
    if (Number.isFinite(k.trail0)) setup.push(row(`${w.Trail} knee angle`, deg(k.trail0)));
    if (k.leadSeen && Number.isFinite(k.lead0)) setup.push(row(`${w.Lead} knee angle`, deg(k.lead0)));
    add('setup', 'Posture at setup', 'posture', 'address', 1, Number.isFinite(m.spine.address) ? setup : null,
      Number.isFinite(m.spine.address) ? 'The line runs from hips to shoulders. Knee angles are estimates in this view. A straight line is 180°.' : hidden);
    const kneeSeen = Number.isFinite(k.trailTop) && Number.isFinite(k.trail0);
    add('trailKnee', `${w.Trail} knee at the top`, 'trailKnee', 'top', 3,
      kneeSeen ? [row('Knee angle from setup to top', `${deg(k.trail0)} → ${deg(k.trailTop)}`)] : null,
      kneeSeen ? 'Some straightening can help you turn. A straight-looking leg in the picture may still be bent.' : hidden);

    const v = m.hips.impact;
    add('earlyExt', 'Hip depth near impact', 'hipDepth', 'impact', 5,
      [row('Hip centre from setup', move(v, 'toward the ball', 'away from the ball'))],
      `The mark coaches use is about ${U.mark(DEPTH_IN)} toward the ball. Compare the hip dot with the dashed setup line on your next swing.`,
      above(v, DEPTH_IN) && {
        name: 'Your hips move toward the ball', aka: 'early extension', misses: ['hook', 'slice', 'thin'],
        saw: `Near impact your hip centre looks about ${U.dist(v)} closer to the ball than at setup.`,
        cost: 'Less room for your arms can make contact less predictable.',
        why: `Your ${w.lead} hip may be moving toward the ball instead of turning behind you.`,
        home: { name: 'Chair turns', how: `Without a club, rest your backside lightly against a sturdy chair. Turn back with your ${w.trail} side touching it. Turn through so your ${w.lead} side takes its place.` },
        range: { name: 'Make room', how: `Leave the chair behind. Hit easy half shots feeling your ${w.lead} hip move back as you turn. Check whether you strike the centre of the face more often.` },
        done: `Near impact, look for the hip dot to move no more than about ${U.mark(DEPTH_IN)} toward the ball from the dashed line.`,
      }, within(v, -DEPTH_IN, DEPTH_IN) && {
        name: 'Your hips keep their distance from the ball',
        saw: `Near impact your hips are ${U.tiny(v) ? 'on the line where they started' : `only ${move(v, 'closer to the ball', 'further from the ball')}`}. That leaves your arms room to swing.`,
      });
  }

  add('level', 'Head height near impact', 'headHeight', 'impact', 7,
    m.head.seen ? [row('Height from setup', move(m.head.upImpact, 'higher', 'lower'))] : null,
    m.head.seen ? 'Some movement is normal. Compare the two rings on swings with the same club.' : hidden);
  if (fo) {
    const v = m.finish?.hips;
    add('finish', 'Hips at the finish', 'finish', 'finish', 8,
      m.finish ? [row(`Relative to your ${w.lead} ankle`, U.tiny(v) ? 'over it' : `${U.dist(v)} ${v > 0 ? 'past it' : 'short of it'}`)] : null,
      m.finish ? 'Try holding your finish until the ball lands to check your balance.' : 'Keep your feet in view and hold the finish while filming.');
  }
  const t = m.tempo;
  add('tempo', 'Hand timing', 'tempo', 'impact', 9,
    t.unreal ? null : [row('Backswing to downswing', `${t.ratio.toFixed(1)} to 1`)],
    t.unreal ? 'Check the slow-motion setting under Change. Film at normal speed if the clip changes speed.'
      : 'Timed on the club, playing professionals run about 2.5 to 3.5 to 1. This times your hands, which is not the same, so it has no grade. Compare it with a shot you struck well.');
  return findings;
}

const MISS = { slice: 'slices', hook: 'hooks', fat: 'fat shots', thin: 'thin shots' };

// Use the first observed opportunity in swing order, with a preference for the
// golfer's practice goal. Neither the sequence nor the miss establishes causation.
export function prioritise(findings, miss) {
  const ordered = [...findings].sort((a, b) => a.order - b.order);
  const flagged = ordered.filter(f => f.status === 'work' || f.status === 'watch');
  const match = MISS[miss] && flagged.find(f => f.misses.includes(miss));
  const first = match || flagged[0] || null;
  const reason = match ? `Try this first for your ${MISS[miss]}. Check whether the shot improves.`
    : flagged.length > 1 ? 'Try the earlier move first, then film again before changing anything else.' : '';
  const missNote = MISS[miss] && !match
    ? `This view cannot explain your ${MISS[miss]}. A coach can check the club and contact alongside this video.` : '';
  return {
    first, reason, missNote, rest: flagged.filter(f => f !== first),
    good: ordered.filter(f => f.status === 'good'),
    reference: ordered.filter(f => f.status === 'reference'),
    info: ordered.filter(f => f.status === 'info'),
  };
}

export const CANT_SEE = {
  dtl: ['What this angle cannot show', 'Film face on to see how far your hips move toward or away from the target.'],
  fo: ['What this angle cannot show', 'Film from behind, looking toward the target, to see your forward tilt and how close your hips move to the ball.'],
};

export function summarise(sw, plan) {
  const lines = [`Swing lab · ${sw.labels.view} · ${sw.labels.hand}`];
  for (const note of sw.notes) lines.push(note);
  if (plan.first) {
    const f = plan.first;
    lines.push('', `Check first — ${f.name}`, f.saw, f.range.how, f.done);
  }
  if (plan.good.length) {
    lines.push('', 'Going well');
    for (const f of plan.good) lines.push(`• ${f.name} (${f.rows.map(r => r.value).join(', ')})`);
  }
  if (plan.rest.length || plan.reference.length) {
    lines.push('', 'Other observations');
    for (const f of [...plan.rest, ...plan.reference]) {
      lines.push(`• ${f.topic} — ${f.rows.map(r => r.label + ' ' + r.value).join(', ')}`);
    }
  }
  if (plan.info.length) lines.push('', `Not measured — ${plan.info.map(f => f.topic).join(', ')}`);
  lines.push('', 'Estimates from one camera. Impact is inferred from the hands. The club, ball and foot pressure are not tracked.');
  if (sw.units.assumed && sw.m.graded) lines.push('Distances assume a height of 175 cm (5 ft 9 in).');
  return lines.join('\n');
}
