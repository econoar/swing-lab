// The coaching layer: turns measurements into a short list of findings a golfer can act on.
// Each finding is one fault (or one thing done well), in plain words, with what it costs,
// why it happens, a drill for home, a drill for the range and how to tell it is fixed.
// Where the numbers come from: tour averages published by Sportsbox AI and GOLFTEC, TPI's swing
// characteristics, Tour Tempo, and drills taught by TPI, HackMotion and GOLF Top 100 teachers.

const ORDER = { work: 2, watch: 1, good: 0, info: -1 };
const worse = (a, b) => (ORDER[a] >= ORDER[b] ? a : b);

function grade(v, good, watch) {
  if (v >= good[0] && v <= good[1]) return 'good';
  if (v >= watch[0] && v <= watch[1]) return 'watch';
  return 'work';
}

const deg = (v) => `${Math.round(v)}°`;

// m: measurements, U: units ({ dist, tiny }), w: side words ({ lead, trail, Lead, Trail })
export function diagnose(m, U, w) {
  const F = [];
  const fo = m.view === 'fo';
  // without a still setup to measure from, or with a moving camera, positions cannot be graded hard
  const soften = (s) => (!m.graded ? 'info' : (m.shaky || m.offSquare > 28) && s === 'work' ? 'watch' : s);
  const ungraded = m.ungraded === 'moving'
    ? 'The picture moves too much during this swing to measure this.'
    : 'The camera angle or direction is unclear. Check the view and film again.';
  const add = (f) => {
    if (f.status === 'info' && f.id !== 'tempo') { f.name = `${f.topic}: not measured`; f.saw = ungraded; }
    F.push(f);
  };
  const blockSide = w.trail, hookSide = w.lead; // a right-hander blocks right and hooks left

  // ---------- setup ----------
  if (fo) {
    const v = m.stance;
    // No measured tour data exists for stance width, so only the extremes are flagged.
    const status = soften(v < 0.75 || v > 2.1 ? 'watch' : 'good');
    const base = {
      id: 'setup', topic: 'Stance', show: 'stance', at: 'address', when: 'At setup', order: 1, status, v,
      rows: [{ label: 'Feet compared with shoulders', value: `${v.toFixed(1)}× as wide`, want: 'Good: about 1 to 1.8×, wider for the driver', g: { min: 0.4, max: 2.6, lo: 0.9, hi: 1.8, v } }],
      misses: [],
    };
    if (status === 'good' || status === 'info') {
      add({ ...base, name: 'Solid stance width', saw: `Your feet are ${v.toFixed(1)} times as wide as your shoulders: wide enough to stay balanced, narrow enough to turn.` });
    } else if (v < 0.75) {
      add({
        ...base, name: 'Your stance is narrow',
        saw: `Your feet are only ${v.toFixed(1)} times as wide as your shoulders. For a full swing most good players have the insides of their heels about under their shoulders.`,
        cost: 'It is hard to stay balanced once you swing hard, so your lower body gets busy and contact gets patchy.',
        why: 'It usually just creeps in. Nobody checks their feet once they are over the ball.',
        home: { name: 'Heels under shoulders', how: 'Stand in front of a mirror with a club across your shoulders. Set the insides of your heels under the ends of your shoulders. That is your stance for irons; go a touch wider for the driver.' },
        range: { name: 'Two clubs on the ground', how: 'Lay two clubs on the ground pointing at you, marking where each heel goes. Hit 10 balls stepping into that same width every time.' },
        done: 'Your feet measure at least as wide as your shoulders on your next video.',
      });
    } else {
      add({
        ...base, name: 'Your stance is very wide',
        saw: `Your feet are ${v.toFixed(1)} times as wide as your shoulders. For a full swing most good players have the insides of their heels about under their shoulders.`,
        cost: `A very wide base feels stable but locks your hips, so you slide instead of turning and struggle to get onto your ${w.lead} foot.`,
        why: 'It usually comes from trying to feel powerful or stable with the driver.',
        home: { name: 'Heels under shoulders', how: 'Stand in front of a mirror with a club across your shoulders. Set the insides of your heels under the ends of your shoulders. That is your stance for irons; go a touch wider for the driver.' },
        range: { name: 'Two clubs on the ground', how: 'Lay two clubs on the ground pointing at you, marking where each heel goes. Hit 10 balls stepping into that same width every time.' },
        done: 'Your feet measure under twice your shoulder width on your next video.',
      });
    }
  } else {
    const a = m.spine.address, k = m.knee.leadSeen ? 0.5 * (m.knee.trail0 + m.knee.lead0) : m.knee.trail0;
    const straightest = m.knee.leadSeen ? Math.max(m.knee.trail0, m.knee.lead0) : m.knee.trail0;
    const deepest = m.knee.leadSeen ? Math.min(m.knee.trail0, m.knee.lead0) : m.knee.trail0;
    // This line runs hip to shoulder, which reads about 10° less than the "chest bend" tour figures (39–44°).
    const sBend = grade(a, [24, 46], [19, 52]);
    const sKnee = straightest > 174 || deepest < 134 ? 'work' : straightest > 169 || deepest < 141 ? 'watch' : 'good';
    const status = soften(worse(sBend, sKnee));
    const kneeIssue = ORDER[sKnee] > ORDER[sBend] || (sKnee !== 'good' && sKnee === sBend && a >= 24 && a <= 46);
    const base = {
      id: 'setup', topic: 'Setup posture', show: kneeIssue ? 'kneesSetup' : 'posture', at: 'address', when: 'At setup', order: 1, status, v: kneeIssue ? k : a,
      rows: [
        { label: 'Bend forward from the hips', value: deg(a), want: 'Good: about 25–45°', g: { min: 5, max: 65, lo: 24, hi: 46, v: a } },
        { label: m.knee.leadSeen ? 'Knee bend (180° is a straight leg)' : `${w.Trail} knee bend (180° is a straight leg)`, value: deg(k), want: 'Good: about 145–165°', g: { min: 120, max: 180, lo: 141, hi: 169, v: m.knee.leadSeen ? (straightest > 169 ? straightest : deepest) : k } },
      ],
      misses: ['thin', 'fat'],
    };
    const hinge = { name: 'Club down your back', how: 'Hold a club along your spine so it touches the back of your head, your upper back and your tailbone. Soften your knees, then push your hips back until your chest tilts toward the floor, keeping all three touching. Stop when your arms would hang straight down from your shoulders. Do it 10 times.' };
    const routine = { name: 'Same setup every ball', how: 'Before each of 10 balls: stand tall, soften your knees, hinge from the hips until the club reaches the ground. Let your arms hang; feel your weight between the balls of your feet and your heels.' };
    if (status === 'good' || status === 'info') {
      add({ ...base, name: 'Athletic setup', saw: `You are bent forward ${deg(a)} from the hips with soft knees (${deg(k)}). That is a good, balanced place to swing from.` });
    } else if (kneeIssue && straightest > 169) {
      add({
        ...base, name: 'Your legs are too straight at setup',
        saw: `Your ${m.knee.leadSeen ? 'knees are' : `${w.trail} knee is`} at ${deg(straightest)} at setup, where 180° is a locked leg. Good players have a soft, springy bend, around 150–165°.`,
        cost: 'Stiff legs leave you nothing to turn against, so your body lifts and dips during the swing to make up for it. That shows up as thin and fat shots.',
        why: 'It often comes from reaching for the ball with a straight back, or simply from standing up between shots and never sitting back in.',
        home: { name: 'Lock, then unlock', how: 'Take your stance with both legs locked straight. Now let your knees pop forward just enough that you could bounce on them, with your kneecaps over your shoelaces. That small bend is all you need. Repeat 10 times.' },
        range: routine,
        done: `Your knee bend measures under 168° at setup on your next video.`,
      });
    } else if (kneeIssue) {
      add({
        ...base, name: 'You sit too deep in your knees',
        saw: `Your ${m.knee.leadSeen ? 'knees are' : `${w.trail} knee is`} bent to ${deg(deepest)} at setup. Good players are around 150–165°: soft, not squatting.`,
        cost: 'Sitting down like you are on a bar stool puts your weight in your heels. During the swing it rocks forward to your toes and your hips push in toward the ball, which means blocks and thin shots.',
        why: 'People are told to "bend your knees" and overdo it. The bend should come from your hips, not a squat.',
        home: { name: 'Lock, then unlock', how: 'Take your stance with both legs locked straight. Now let your knees pop forward just enough that you could bounce on them, with your kneecaps over your shoelaces. Then tilt forward from the hips, as if looking over a fence. Repeat 10 times.' },
        range: routine,
        done: 'Your knee bend measures over 142° at setup on your next video.',
      });
    } else if (a < 24) {
      add({
        ...base, name: 'You stand too upright at setup',
        saw: `You are bent forward only ${deg(a)} from the hips. Good players tilt more, so their arms hang straight down under their shoulders.`,
        cost: 'With no tilt your arms have no room to swing past your body. The swing gets flat and handsy, and where the club meets the ground changes from swing to swing.',
        why: 'Usually standing too close to the ball, or bending the knees instead of tilting from the hips.',
        home: hinge, range: routine,
        done: 'Your forward bend measures 25° or more at setup on your next video.',
      });
    } else {
      add({
        ...base, name: 'You are bent over too far at setup',
        saw: `You are bent forward ${deg(a)} from the hips. Good players sit between about 25° and 45°.`,
        cost: 'Hunched that far over, your weight sits on your toes and your body has to stand up during the swing to stay balanced: thin shots, and a sore back.',
        why: 'Usually standing too far from the ball and reaching for it, or slumping the shoulders.',
        home: hinge, range: routine,
        done: 'Your forward bend measures under 46° at setup on your next video.',
      });
    }
  }

  // ---------- top of the backswing ----------
  if (fo) {
    // Hips sliding away from the target. Tour hips drift under 2 in early and are back to centre by the top.
    const v = -m.hips.top, head = -m.head.sideTop;
    let status = grade(v, [-99, 2.5], [-99, 4.5]);
    if (status === 'good' && head > 6) status = 'watch'; // the upper body can slide even when the hips do not
    status = soften(status);
    const rows = [
      { label: 'Hips at the top', value: U.tiny(v) ? 'centred' : `${U.dist(v)} ${v > 0 ? 'away from' : 'toward'} the target`, want: `Good: within ${U.dist(2.5)} of where they started`, g: { min: -6, max: 10, lo: -6, hi: 2.5, v } },
      { label: 'Head at the top', value: U.tiny(head) ? 'centred' : `${U.dist(head)} ${head > 0 ? 'away from' : 'toward'} the target`, want: `A small move away is normal: up to ${U.dist(3.5)}`, g: { min: -6, max: 10, lo: -1.5, hi: 3.5, v: head } },
    ];
    const base = { id: 'sway', topic: 'Sliding off the ball', show: 'sway', at: 'top', when: 'Top of the backswing', order: 3, status, v, rows, misses: ['fat', 'thin', 'slice'] };
    if (status === 'good' || status === 'info') {
      add({ ...base, name: 'You turn without sliding', saw: `At the top your hips are ${U.tiny(v) ? 'right where they started' : `only ${U.dist(v)} ${v > 0 ? 'away from' : 'toward'} the target`}. You are turning around your ${w.trail} hip, not sliding across it.` });
    } else {
      const hipsSlide = v > 2.5;
      add({
        ...base, aka: 'a sway',
        name: hipsSlide ? 'You slide away from the ball going back' : 'Your upper body drifts off the ball going back',
        saw: hipsSlide
          ? `At the top of your backswing your hips have slid about ${U.dist(v)} away from the target${head > 3.5 ? `, and your head has gone ${U.dist(head)} with them` : ''}. Tour players are back to centre, or close to it, by the top: they turn, they do not slide.`
          : `At the top of your backswing your head has drifted about ${U.dist(head)} away from the target. A small move is normal; this much means your whole upper body is sliding.`,
        cost: 'Whatever slides back has to slide forward again, at speed, to find the ball. When the timing is a little off the club hits the ground early or late: fat one swing, thin the next, and less power either way.',
        why: `Most golfers do it trying to "shift their weight". Weight shift is pressure moving into your ${w.trail} foot while you turn, not your body moving sideways.`,
        home: { name: 'Turn beside a wall', how: `Stand in a doorway or beside a wall with your ${w.trail} hip a hand's width from it. Cross your arms on your chest and make slow backswings. Push down into the inside of your ${w.trail} foot and turn your ${w.trail} hip back behind you. Your hip should not touch the wall. Do it 10 times.` },
        range: { name: 'Stick outside your hip', how: `Push an alignment stick or a spare club into the ground just outside your ${w.trail} hip. Hit 10 half-speed shots without bumping it, then 5 at full speed.` },
        done: `Your hips stay within ${U.dist(2.5)} of where they started at the top.`,
      });
    }

    // Leaning toward the target at the top. Tour chests sit 1–2 in behind the hips here.
    const lean = m.spine.top, headFwd = m.head.sideTop;
    let st = grade(lean, [-2.5, 99], [-7, 99]);
    if (headFwd > 3) st = worse(st, 'watch');
    st = soften(st);
    const base2 = {
      id: 'reverse', topic: 'Lean at the top', show: 'lean', at: 'top', when: 'Top of the backswing', order: 4, status: st, v: lean,
      rows: [{ label: 'Upper body at the top', value: Math.abs(lean) < 1.5 ? 'upright' : `${deg(Math.abs(lean))} ${lean > 0 ? 'away from' : 'toward'} the target`, want: 'Good: upright, or tilted a little away from the target', g: { min: -20, max: 25, lo: -2.5, hi: 25, v: lean } }],
      misses: ['slice', 'fat', 'thin'],
    };
    if (st === 'good' || st === 'info') {
      add({ ...base2, name: 'You load behind the ball', saw: `At the top your chest is ${lean > 1.5 ? `tilted ${deg(lean)} away from the target` : 'stacked over your hips'}, so your weight is where it can push forward from.` });
    } else {
      add({
        ...base2, aka: 'a reverse pivot',
        name: 'You lean toward the target at the top',
        saw: lean < -2.5
          ? `At the top of your backswing your upper body is tilted ${deg(-lean)} toward the target. Good players are upright or tilted slightly away, with their chest behind the ball.`
          : `Your head moves about ${U.dist(headFwd)} toward the target going back, which tips your upper body the wrong way at the top.`,
        cost: 'From there your weight falls backward as you swing down and the club comes over the top: slices, weak contact and fat shots. It is also hard on your lower back.',
        why: 'Usually from trying to keep your head perfectly still or "down", or from sliding your hips back instead of turning them.',
        home: { name: 'Cross-arm turns', how: `Cross your arms on your chest and take your golf posture. Turn back until your chest is over your ${w.trail} thigh and your ${w.lead} shoulder is behind where the ball would be. You should feel coiled, with pressure in your ${w.trail} heel. Pause for a second, then turn through to a finish. Do it 10 times.` },
        range: { name: 'Pause at the top', how: `Hit 10 half-speed shots with a one-second pause at the top. In the pause, check that your ${w.lead} shoulder is behind the ball and you feel your ${w.trail} heel.` },
        done: 'Your upper body is upright or tilted away from the target at the top.',
      });
    }
  } else {
    // Trail knee. Letting it straighten helps the turn; only a fully locked leg is worth a look.
    const top = m.knee.trailTop, a = m.knee.trail0;
    const status = soften(top > 176 ? 'watch' : 'good');
    const base = {
      id: 'trailKnee', topic: `${w.Trail} knee`, show: 'trailKnee', at: 'top', when: 'Top of the backswing', order: 3, status, v: top,
      rows: [{ label: `${w.Trail} knee at the top (180° is locked)`, value: deg(top), want: `It was ${deg(a)} at setup. Some straightening is fine`, g: { min: 130, max: 180, lo: 130, hi: 176, v: top } }],
      misses: [],
    };
    if (status === 'good' || status === 'info') {
      add({ ...base, name: `Your ${w.trail} leg stays springy`, saw: `Your ${w.trail} knee goes from ${deg(a)} at setup to ${deg(top)} at the top. Letting it straighten a little is normal and helps you turn; it never locks.` });
    } else {
      add({
        ...base, name: `Your ${w.trail} leg locks straight at the top`,
        saw: `Your ${w.trail} knee goes from ${deg(a)} at setup to ${deg(top)} at the top, which is fully straight. Letting it straighten a little is fine and helps you turn. Locking it is not.`,
        cost: 'A locked back leg lets your hips spin and tip instead of loading, so there is nothing to push off as you start down. You lose power and your contact varies.',
        why: 'Usually from trying to make a bigger turn than your hips allow.',
        home: { name: 'Squash the bug', how: `In your stance, twist the toes of your ${w.trail} foot into the ground as if squashing a bug, and keep that pressure while you make 10 slow backswings. You will feel your ${w.trail} thigh and backside tighten instead of the knee snapping straight.` },
        range: { name: 'Three-quarter swings', how: `Hit 10 shots swinging back only until your ${w.lead} arm is level with the ground, keeping that same pressure under your ${w.trail} foot.` },
        done: `Your ${w.trail} knee stays under 175° at the top.`,
      });
    }
  }

  // ---------- downswing and impact ----------
  let stoodUp = false; // set when the hips already explain a rising head and chest
  if (!fo) {
    // Hips pushing toward the ball. TPI sees it in two of three amateurs and almost no tour players.
    const v = m.hips.impact, lift = m.spine.address - m.spine.impact, rise = m.head.upImpact;
    let status = grade(v, [-99, 2.0], [-99, 3.5]);
    if (status === 'watch' && (lift > 6 || rise > 1.5)) status = 'work';
    status = soften(status);
    const base = {
      id: 'earlyExt', topic: 'Hips through impact', show: 'hipDepth', at: 'impact', when: 'At impact', order: 5, status, v,
      rows: [{ label: 'Hips at impact', value: U.tiny(v) ? 'on their starting line' : `${U.dist(v)} ${v > 0 ? 'closer to' : 'further from'} the ball`, want: `Good: within ${U.dist(2.0)} of the line they started on`, g: { min: -4, max: 8, lo: -4, hi: 2.0, v } }],
      misses: ['hook', 'thin'],
    };
    if (status === 'good' || status === 'info') {
      add({ ...base, name: 'Your hips stay back', saw: `Your hips ${U.tiny(v) ? 'stay on the line they started on' : `finish only ${U.dist(v)} ${v > 0 ? 'closer to' : 'further from'} the ball`} through impact, which leaves your arms room to swing past your body.` });
    } else {
      stoodUp = lift > 6 || rise > 1.5;
      const extra = [];
      if (lift > 6) extra.push(`your chest lifts ${deg(lift)}`);
      if (rise > 1.5) extra.push(`your head comes up ${U.dist(rise)}`);
      if (rise > 1.5) base.rows.push({ label: 'Head height at impact', value: `${U.dist(rise)} higher than at setup`, want: `Good: level, or up to ${U.dist(4.5)} lower`, g: { min: -10, max: 8, lo: -4.5, hi: 1.5, v: rise } });
      if (lift > 6) base.rows.push({ label: 'Forward bend, setup to impact', value: `${deg(m.spine.address)} → ${deg(m.spine.impact)}`, want: 'Good: within about 6° of setup', g: { min: -20, max: 20, lo: -6, hi: 6, v: -lift } });
      add({
        ...base, aka: 'early extension',
        name: 'Your hips push in toward the ball',
        saw: `On the way down your hips move about ${U.dist(v)} toward the ball${extra.length ? `, and ${extra.join(' and ')}` : ''}. Good players' hips stay back on the line they started on. About two in three amateurs do this; almost no tour players do.`,
        cost: `Your arms run out of room, so the club gets trapped behind you. You either leave the face open and block it ${blockSide}, flip your hands and hook it ${hookSide}, or stand up and catch it thin.`,
        why: 'Most often your weight rocks onto your toes as you start down, or your hips stop turning and push forward instead. Sometimes the body is making room for a club that is coming down too steeply, which a coach can check.',
        home: { name: 'Backside on the wall', how: `Take your posture with your backside just touching a wall or the back of a chair. Make slow practice swings. Going back, your ${w.trail} cheek stays on it. Coming down, your ${w.lead} cheek takes its place. Feel your belt buckle push back, away from the ball, as you start down. Do it 10 times.` },
        range: { name: 'Bag behind you', how: 'Stand your golf bag or a chair just behind you so it brushes your backside at setup. Hit 10 balls at half speed keeping contact until after the ball has gone, then 5 at full speed.' },
        done: `Your hips stay within ${U.dist(2.0)} of the line they started on at impact.`,
      });
    }
  } else {
    // Getting onto the lead side. Tour hips are 3½–5 in toward the target at impact.
    const v = m.hips.impact;
    const status = soften(v > 11 ? 'watch' : grade(v, [3, 99], [1.2, 99]));
    const base = {
      id: 'shift', topic: 'Weight shift', show: 'shift', at: 'impact', when: 'At impact', order: 5, status, v,
      rows: [{ label: 'Hips at impact', value: U.tiny(v) ? 'where they started' : `${U.dist(v)} ${v > 0 ? 'toward the target' : 'behind where they started'}`, want: `Good: ${U.dist(3)} to ${U.dist(8)} toward the target`, g: { min: -4, max: 14, lo: 3, hi: 11, v } }],
      misses: ['fat', 'thin', 'slice'],
    };
    if (status === 'good' || status === 'info') {
      add({ ...base, name: `You get onto your ${w.lead} side`, saw: `By impact your hips have moved ${U.dist(v)} toward the target, so your weight is on your ${w.lead} foot when the club arrives. Tour players move about 3½ to 5 inches.` });
    } else if (v > 11) {
      add({
        ...base, aka: 'a slide',
        name: 'Your hips slide past the ball',
        saw: `By impact your hips have moved ${U.dist(v)} toward the target. Tour players move about 3½ to 5 inches, then turn.`,
        cost: `When the hips keep sliding instead of turning, your upper body gets left behind and the club arrives late and open: pushes and blocks to the ${blockSide}.`,
        why: `Usually from overdoing "get your weight forward". Once your weight is on your ${w.lead} foot, the hips should turn, not keep travelling.`,
        home: { name: 'Post up', how: `Stand with your ${w.lead} hip a hand's width from a wall or door frame. Make slow swings: bump your hip toward the wall, then turn your belt buckle to the target without touching it. Do it 10 times.` },
        range: { name: `${w.Lead} foot only`, how: `Hit 10 soft shots with nearly all your weight on your ${w.lead} foot and your ${w.trail} foot back on its toe. You cannot slide from there; you can only turn.` },
        done: `Your hips are no more than ${U.dist(8)} toward the target at impact.`,
      });
    } else {
      add({
        ...base, aka: 'hanging back',
        name: `You hang back on your ${w.trail} foot`,
        saw: `At impact your hips ${v > 0 && !U.tiny(v) ? `have moved only ${U.dist(v)} toward the target` : v < 0 && !U.tiny(v) ? `are still ${U.dist(v)} behind where they started` : 'have not moved toward the target at all'}. Tour players are 3½ to 5 inches toward the target by now, with most of their weight on the ${w.lead} foot.`,
        cost: 'The club reaches the bottom of its arc behind the ball. You hit the ground first (fat), or catch the ball on the way up (thin), or float it high and short. It also costs you a lot of distance.',
        why: 'Usually from trying to help the ball into the air, or from throwing the club at the ball with your arms before your body has moved forward.',
        home: { name: 'Step-through swings', how: `Start with your feet together. Swing back, and as you start down step your ${w.lead} foot toward the target and swing through, letting your ${w.trail} foot come up onto its toe. Finish with your belt buckle facing the target. Do it 10 times without a ball.` },
        range: { name: 'Ball further forward', how: `Take your normal setup, then tee the ball about 6 inches closer to the target than usual. To reach it you have to move onto your ${w.lead} side. Hit 10 easy shots, then 5 from the normal spot with the same feeling.` },
        done: `Your hips are at least ${U.dist(3)} toward the target at impact.`,
      });
    }

    // Head getting ahead of the ball. With irons a small move forward is normal.
    const h = m.head.sideImpact;
    const st = soften(grade(h, [-99, 3.5], [-99, 6]));
    const base2 = {
      id: 'head', topic: 'Head position', show: 'headSide', at: 'impact', when: 'At impact', order: 6, status: st, v: h,
      rows: [{ label: 'Head at impact', value: U.tiny(h) ? 'where it started' : `${U.dist(h)} ${h > 0 ? 'toward the target' : 'behind where it started'}`, want: `Good: no more than ${U.dist(3.5)} toward the target`, g: { min: -8, max: 10, lo: -8, hi: 3.5, v: h } }],
      misses: ['slice'],
    };
    if (st === 'good' || st === 'info') {
      add({ ...base2, name: 'Your head stays behind the ball', saw: `At impact your head is ${U.tiny(h) ? 'right where it started' : `${U.dist(h)} ${h > 0 ? 'toward the target from' : 'behind'} where it started`}. Your body moves forward underneath it, which is what good players do.` });
    } else {
      add({
        ...base2, name: 'Your head lunges toward the target',
        saw: `By impact your head has moved about ${U.dist(h)} toward the target. Good players' hips move forward while the head stays back, behind the ball.`,
        cost: 'When your upper body dives at the ball the club comes down steep and across it: pulls, slices, low shots, and pop-ups with the driver.',
        why: 'The shoulders are starting the downswing instead of the lower body.',
        home: { name: 'Mark on the mirror', how: 'Stick a bit of tape on a mirror at head height. Hold a club across your chest, take your posture so the tape covers your face, and turn back and through slowly. Your head can move a little, but it should not pass the tape toward the target until you are finishing.' },
        range: { name: 'Feet together', how: 'Hit 10 easy shots with your feet touching. You cannot lunge without losing your balance, so your head learns to stay back.' },
        done: `Your head is no more than ${U.dist(3.5)} toward the target at impact.`,
      });
    }
  }

  // Head height (and, from behind, forward bend) from setup to impact.
  // Tour chests drop about 2 in on the way down and are still below setup height at impact.
  {
    const v = m.head.upImpact, d = fo ? 0 : m.spine.impact - m.spine.address;
    const sHead = grade(v, [-4.5, 1.5], [-7, 3]);
    const sBend = fo ? 'good' : grade(Math.abs(d), [0, 6], [0, 10]);
    const rising = (ORDER[sHead] > 0 && v > 0) || (ORDER[sBend] > 0 && d < 0 && !(ORDER[sHead] > 0 && v < 0));
    const status = soften(worse(sHead, sBend));
    const rows = [{ label: 'Head height at impact', value: U.tiny(v) ? 'level with setup' : `${U.dist(v)} ${v > 0 ? 'higher' : 'lower'} than at setup`, want: `Good: level, or up to ${U.dist(4.5)} lower`, g: { min: -10, max: 8, lo: -4.5, hi: 1.5, v } }];
    if (!fo) rows.push({ label: 'Forward bend, setup to impact', value: `${deg(m.spine.address)} → ${deg(m.spine.impact)}`, want: 'Good: within about 6° of setup', g: { min: -20, max: 20, lo: -6, hi: 6, v: d } });
    const base = { id: 'level', topic: 'Head height', show: fo || ORDER[sHead] >= ORDER[sBend] ? 'headHeight' : 'posture', at: 'impact', when: 'At impact', order: 7, status, v, rows, misses: rising ? ['thin'] : ['fat'] };
    if (status === 'good' || status === 'info') {
      add({ ...base, name: 'Your head stays level', saw: `Your head is ${U.tiny(v) ? 'level with where it started' : `${U.dist(v)} ${v > 0 ? 'higher' : 'lower'} than at setup`} at impact${fo ? '' : ` and you keep your forward bend (${deg(m.spine.address)} at setup, ${deg(m.spine.impact)} at impact)`}. A small drop on the way down is normal.` });
    } else if (rising && stoodUp) {
      // already told as part of the hips pushing in: one fault, not two
    } else if (rising) {
      add({
        ...base, aka: 'losing your posture',
        name: 'You stand up before impact',
        saw: `By impact ${ORDER[sHead] > 0 ? `your head is ${U.dist(v)} higher than at setup` : `your chest has lifted ${deg(-d)}`}${ORDER[sHead] > 0 && ORDER[sBend] > 0 ? ` and your chest has lifted ${deg(-d)}` : ''}. Good players are level or a touch lower than they started when the club reaches the ball.`,
        cost: 'The club reaches the ball higher than it started, so you catch it thin or top it. Your arms also have to straighten early to reach, which costs power.',
        why: 'Often an instinct to lift the ball into the air, or a fear of hitting the ground. The loft on the club does the lifting.',
        home: { name: 'Head on the wall', how: 'Without a club, take your posture facing a wall with your forehead resting lightly on it (use a folded towel). Cross your arms and make 10 slow turns back and through, keeping the same light pressure all the way to where impact would be.' },
        range: { name: 'Chest down, hold the finish', how: `Hit 10 half-speed shots keeping your chest pointing down at the ball until the club has passed your ${w.lead} thigh. Brush the grass after the ball every time.` },
        done: 'Your head is level with setup, or a little lower, at impact.',
      });
    } else {
      add({
        ...base, name: 'You drop down into the ball',
        saw: `By impact ${ORDER[sHead] > 0 ? `your head is ${U.dist(v)} lower than at setup` : `you are bent over ${deg(d)} more than at setup`}. Some drop is normal (tour players sink about 2 inches on the way down), but this much brings the club into the ground early.`,
        cost: 'The club reaches the ground before the ball: fat shots, or thin ones when you pull your arms in to save it.',
        why: 'Usually the knees or waist fold as you start down, often after standing up or swaying in the backswing.',
        home: { name: 'Head on the wall', how: 'Without a club, take your posture facing a wall with your forehead resting lightly on it (use a folded towel). Cross your arms and make 10 slow turns back and through, keeping the same light pressure and the same height all the way.' },
        range: { name: 'Brush the tee', how: 'Push a tee into the ground so only the top shows, and hit 10 half-speed shots that clip the tee without taking a deep divot.' },
        done: `Your head is no more than ${U.dist(4.5)} lower than setup at impact.`,
      });
    }
  }

  // ---------- finish ----------
  if (fo && m.finish) {
    const v = m.finish.hips, heel = m.finish.heel; // hips relative to the lead ankle; trail heel lift
    const heelDown = Number.isFinite(heel) && heel < 2;
    // No published numbers for this one, so it never rates worse than "worth a look".
    const status = soften(v < -11 || (v < -8 && heelDown) ? 'watch' : 'good');
    const base = {
      id: 'finish', topic: 'Finish', show: 'finish', at: 'finish', when: 'At the finish', order: 8, status, v,
      rows: [{ label: `Hips compared with your ${w.lead} foot`, value: v > -1.5 ? 'over it' : `${U.dist(v)} short of it`, want: `Good: over the foot, or within ${U.dist(8)}`, g: { min: -22, max: 6, lo: -8, hi: 6, v } }],
      misses: ['fat', 'thin'],
    };
    if (status === 'good' || status === 'info') {
      add({ ...base, name: `You finish on your ${w.lead} side`, saw: `At the finish your hips are ${v > -1.5 ? `over your ${w.lead} foot` : `within ${U.dist(v)} of your ${w.lead} foot`}${Number.isFinite(heel) && heel >= 2 ? ` and your ${w.trail} heel is off the ground` : ''}. That is a balanced finish.` });
    } else {
      add({
        ...base, name: 'You finish on your back foot',
        saw: `At the finish your hips are still ${U.dist(v)} short of your ${w.lead} foot${heelDown ? ` and your ${w.trail} heel is still on the ground` : ''}. Good players end up standing on the ${w.lead} leg, belt buckle at the target, ${w.trail} foot up on its toe.`,
        cost: 'Where you finish shows where your weight was at impact. Falling back means the club bottomed out early: fat and thin shots, and less distance.',
        why: 'Usually from trying to lift the ball, or from swinging with the arms while the body stays behind.',
        home: { name: 'Pose the finish', how: `Without a club, step into a finish and hold it: all your weight on your ${w.lead} leg, belt buckle and chest facing the target, ${w.trail} foot on its toe. You should be able to lift the ${w.trail} foot. Then make 10 slow swings that end in exactly that pose.` },
        range: { name: 'Hold it till it lands', how: 'Hit 10 shots at about 70% and hold each finish until the ball lands. If you cannot hold it, swing easier until you can.' },
        done: `Your hips finish within ${U.dist(8)} of your ${w.lead} foot with your ${w.trail} heel up.`,
      });
    }
  }

  // ---------- tempo ----------
  {
    const t = m.tempo, r = t.ratio;
    const times = `${t.back.toFixed(2)} s back, ${t.down.toFixed(2)} s down`;
    const base = {
      id: 'tempo', topic: 'Tempo', show: 'tempo', at: 'top', when: 'The whole swing', order: 9, v: r, misses: [],
      rows: [{ label: 'Backswing time to downswing time', value: `${r.toFixed(1)} to 1`, want: 'Tour players: about 3 to 1 (¾ of a second back, ¼ down)', g: { min: 1, max: 5.5, lo: 2.3, hi: 3.6, v: r } }],
    };
    // Only flag what the video can resolve: a downswing is a handful of frames, so the limits
    // widen by the timing error. (Timed from the hands, which turn round a touch before the club.)
    const slack = t.fuzzy ? Number(t.fuzzy) : 0.15;
    const status = soften(grade(r, [2.3 - slack, 3.6 + slack], [1.9 - slack, 4.2 + slack]));
    const count = { name: 'Count it', how: 'Make practice swings counting evenly out loud: "one, two, three" on the way back and "four" as the club reaches the ball. Keep the count at the same steady pace for every club. Do it 10 times.' };
    const three = { name: 'Three speeds', how: 'Hit three balls: one with the slowest swing you can make, one with the fastest, and one in between. Repeat three times. The in-between swing is usually your best rhythm; that is the one to take to the course.' };
    if (!m.graded) {
      add({ ...base, status: 'info', name: 'Tempo not measured', saw: ungraded });
    } else if (t.unreal) {
      add({
        ...base, status: 'info', name: 'Tempo not measured',
        saw: t.unreal === 'slow'
          ? `The downswing lasts ${t.down.toFixed(2)} s in this clip. A real one takes about a quarter of a second, so this looks like slow motion. Tap "Change" at the top and set the slow-motion speed, or film at normal speed (phone slow-mo clips often change speed part-way through).`
          : `The downswing lasts only ${t.down.toFixed(2)} s in this clip, which is faster than a real swing. Tap "Change" at the top and check the slow-motion setting.`,
      });
    } else if (status === 'good') {
      add({ ...base, status, name: 'Smooth tempo', saw: `Your backswing takes ${r.toFixed(1)} times as long as your downswing (${times}). Tour players are close to 3 to 1, whatever their overall speed.${t.fuzzy ? ` At this video's frame rate that is good to about ±${t.fuzzy}.` : ''}` });
    } else if (r > 3) {
      add({
        ...base, status, name: 'Your backswing is slow',
        saw: `Your backswing takes ${r.toFixed(1)} times as long as your downswing (${times}). Tour players are close to 3 to 1: about three quarters of a second back, a quarter down.`,
        cost: 'A slow, careful backswing loses its rhythm, and it usually turns into a rushed lunge from the top. That costs you both distance and solid contact.',
        why: 'Most golfers think they swing too fast. The coaches behind Tour Tempo found the opposite: most amateurs are too slow going back, trying to place the club in position.',
        home: count, range: three,
        done: 'Your tempo measures between 2.3 and 3.6 to 1.',
      });
    } else if (t.down > 0.33) {
      add({
        ...base, status, name: 'Your downswing is slow',
        saw: `Your downswing takes ${t.down.toFixed(2)} s, against ${t.back.toFixed(2)} s going back: ${r.toFixed(1)} to 1. Tour downswings take about a quarter of a second, a third of the backswing.${t.down > 0.36 ? ' If this was filmed in slow motion, tap "Change" at the top and set it; the timing is off otherwise.' : ''}`,
        cost: 'A slow downswing usually means you are steering the club at the ball instead of swinging through it. That costs distance and tends to leave the face open.',
        why: 'Trying to guide the club onto the ball, or easing off before impact.',
        home: { name: 'Whoosh', how: 'Turn a club upside down and hold it by the head end. Make 10 swings trying to make the loudest "whoosh" you can, and make it happen past where the ball would be, not before.' },
        range: three,
        done: 'Your tempo measures between 2.3 and 3.6 to 1.',
      });
    } else {
      add({
        ...base, status, name: 'Your backswing is rushed',
        saw: `Your backswing takes only ${r.toFixed(1)} times as long as your downswing (${times}). Tour players are close to 3 to 1: about three quarters of a second back, a quarter down.${t.fuzzy ? ` At this video's frame rate that is good to about ±${t.fuzzy}.` : ''}`,
        cost: 'A snatched backswing does not give your body time to turn and load, so the arms take over and the swing gets short and out of sequence.',
        why: 'Usually tension: gripping hard and pulling the club away with the hands.',
        home: count, range: three,
        done: 'Your tempo measures between 2.3 and 3.6 to 1.',
      });
    }
  }

  // which earlier faults tend to cause which later ones
  const AFTER = { reverse: ['sway'], shift: ['reverse', 'sway'], head: ['reverse'], level: ['setup'], earlyExt: ['setup'], finish: ['shift', 'reverse', 'sway'] };
  const flagged = (f) => f.status === 'work' || f.status === 'watch';
  for (const f of F) {
    if (!flagged(f)) continue;
    const cause = (AFTER[f.id] || []).map((id) => F.find((x) => x.id === id)).find((x) => x && flagged(x));
    if (cause) f.tie = `This often follows from an earlier fault: “${cause.name}”. Fix that one first, then check this again.`;
  }
  return F;
}

const MISS = {
  slice: { noun: 'slices' },
  hook: { noun: 'hooks' },
  fat: { noun: 'fat shots' },
  thin: { noun: 'thin and topped shots' },
};

// Which finding to start with, and why. Coaches fix causes before symptoms: setup, then the
// backswing, then the downswing, then tempo. Among the flagged findings, the earliest one that
// clearly needs work comes first.
export function prioritise(findings, miss, sw) {
  for (const f of findings) delete f.missTag;
  const flagged = findings.filter((f) => f.status === 'work' || f.status === 'watch');
  const pick = (list) => list.filter((f) => f.status === 'work').sort((a, b) => a.order - b.order)[0]
    || list.slice().sort((a, b) => a.order - b.order)[0] || null;
  let first = pick(flagged), reason = '', missNote = '';
  const lead = sw.say.lead;
  if (miss && MISS[miss]) {
    const tied = flagged.filter((f) => f.misses.includes(miss));
    for (const f of tied) f.missTag = `Often behind ${MISS[miss].noun}`;
    if (tied.length) {
      first = pick(tied);
      reason = `Start here: of everything flagged, this is the one most tied to your ${MISS[miss].noun}.`;
    } else {
      const other = sw.view === 'fo' ? 'down the line (from behind)' : 'face on (from the front)';
      missNote = {
        slice: `Nothing measured here explains a slice. A slice comes from the club face being open to the path of the swing, and this app tracks your body, not the club. The usual first check is your grip: at setup you should be able to see two or three knuckles on your ${lead} hand.`,
        hook: `Nothing measured here explains a hook. A hook comes from the club face being closed to the path of the swing, and this app tracks your body, not the club. The usual first check is your grip: if you can see all four knuckles on your ${lead} hand at setup, it is turned too far over.`,
        fat: `Nothing measured from this angle explains fat shots. ${sw.view === 'fo' ? 'Check where the ball is in your stance: too far forward and the club reaches the ground first.' : 'They usually come from where your weight is at impact, which shows up face on. Film one from the front to check.'}`,
        thin: `Nothing measured from this angle explains thin shots. Film one ${other} as well: ${sw.view === 'fo' ? 'standing up through impact shows best from there.' : 'hanging back on your back foot shows best from there.'}`,
      }[miss];
    }
  }
  if (first && !reason) {
    const later = flagged.filter((f) => f !== first);
    if (!later.length) reason = 'This is the only thing flagged from this angle, so it is the one to work on.';
    else if (first.id === 'setup') reason = 'Start here: your setup shapes everything that comes after it, and it is the easiest thing to change.';
    else if (first.id === 'tempo') reason = 'Start here: it is the clearest thing to work on in this swing.';
    else if (later.some((f) => f.order > first.order)) reason = 'Start here: it comes earliest in your swing, and the faults after it often follow from it. One change at a time.';
    else reason = 'Start here: it is the biggest thing in this swing. One change at a time.';
  }
  const rest = flagged.filter((f) => f !== first).sort((a, b) => ORDER[b.status] - ORDER[a.status] || a.order - b.order);
  const good = findings.filter((f) => f.status === 'good').sort((a, b) => a.order - b.order);
  const info = findings.filter((f) => f.status === 'info').sort((a, b) => a.order - b.order);
  // when nothing is flagged, the check nearest its limit is still worth knowing about
  let closest = null;
  if (!first) {
    let least = 0.07;
    for (const f of good) {
      const g = f.rows[0].g, span = g.max - g.min, gaps = [];
      if (g.lo > g.min) gaps.push((g.v - g.lo) / span);
      if (g.hi < g.max) gaps.push((g.hi - g.v) / span);
      const gap = Math.min(...gaps);
      if (gap < least) { least = gap; closest = f; }
    }
  }
  return { first, reason, rest, good, info, missNote, closest };
}

export const CANT_SEE = {
  dtl: ['What this angle cannot show', 'From behind, the camera cannot judge side-to-side moves: sliding off the ball, getting onto your front foot, or balance at the finish. Film a swing face on to check those.'],
  fo: ['What this angle cannot show', 'From the front, the camera cannot judge your posture or whether your hips push in toward the ball. Film a swing down the line (from behind, looking at the target) to check those.'],
};

// Plain text for a coach, or for the golfer's own notes.
export function summarise(sw, plan) {
  const L = [];
  L.push(`My golf swing, measured by Swing lab (${sw.labels.view.toLowerCase()}, ${sw.labels.hand.toLowerCase()}).`);
  const plain = (label) => label.replace(/\s*\(.*?\)/, '').toLowerCase();
  const line = (f) => `${f.name}${f.aka ? ` (${f.aka})` : ''}: ${f.rows.map((r) => `${plain(r.label)} ${r.value}`).join('; ')}`;
  if (plan.first) L.push('', `FIX FIRST: ${line(plan.first)}`, plan.first.saw);
  if (plan.rest.length) { L.push('', 'ALSO FLAGGED'); for (const f of plan.rest) L.push(`- ${line(f)}`); }
  if (plan.good.length) { L.push('', 'GOOD'); for (const f of plan.good) L.push(`- ${line(f)}`); }
  if (plan.info.length) { L.push('', 'NOT MEASURED'); for (const f of plan.info) L.push(`- ${f.name}`); }
  if (sw.m.graded && !sw.m.tempo.unreal) L.push('', `Tempo ${sw.tempo.ratio.toFixed(1)} to 1 (${sw.tempo.back.toFixed(2)} s back, ${sw.tempo.down.toFixed(2)} s down).`);
  for (const n of sw.notes) L.push(`Note: ${n}`);
  L.push('', `Measured from one phone video with body tracking: good to about an inch and a few degrees. It does not see the club or the ball.${sw.units.assumed ? ' Distances assume a height of 5 ft 9 in.' : ''}`);
  return L.join('\n');
}
