// All measurements remain in this page. Each sample comes from a fresh face
// detection. Any lost face invalidates the movement sequence.
export function observe(result) {
  const count = result.faceLandmarks.length;
  if (count !== 1) return { count };
  const points = result.faceLandmarks[0];
  const left = points[33], right = points[263], nose = points[1];
  const span = right.x - left.x;
  const eyeLine = (left.y + right.y) / 2;
  const mouth = points[13], chin = points[152];
  // Require both eyes, nose, mouth and chin in a plausible upright arrangement.
  if (!(span > 0 && Math.abs(left.y - right.y) < span * .45 &&
    nose.x > left.x && nose.x < right.x && eyeLine < nose.y &&
    nose.y < mouth.y && mouth.y < chin.y && mouth.x > left.x && mouth.x < right.x)) return { count: 0 };
  const scores = result.faceBlendshapes[0]?.categories ?? [];
  const blink = side => scores.find(c => c.categoryName === "eyeBlink" + side)?.score;
  const a = blink("Left"), b = blink("Right");
  // Verify the expression scores against actual eyelid separation relative
  // to the same person's initial open eyes. Discard these values on reset.
  const lids = [(points[145].y - points[159].y) / span, (points[374].y - points[386].y) / span];
  return {
    count, centered: nose.x > .22 && nose.x < .78 && nose.y > .22 && nose.y < .78 &&
      span > .14 && left.x > .02 && right.x < .98 && chin.y < .99 && points[10].y > .01,
    turn: (nose.x - (left.x + right.x) / 2) / span, lids,
    open: a < .28 && b < .28 && lids.every(gap => gap > .018),
    shut: a > .50 && b > .50,
  };
}

export function challenge(direction) {
  let phase = 0, since, samples = 0, lastFace, blinkTime, baseline;
  let lastIssue = "no_face", absentSince, absentType;
  function clearHold() { since = undefined; samples = 0; }
  function reset() {
    phase = 0;
    clearHold();
    lastFace = blinkTime = baseline = undefined;
  }
  function stable(ok, now, duration, minimum) {
    if (!ok) { clearHold(); return false; }
    since ??= now;
    samples++;
    if (now - since < duration || samples < minimum) return false;
    clearHold();
    return true;
  }
  return {
    failure: () => lastIssue,
    update(frame, now) {
      if (frame.count !== 1) {
        reset();
        lastIssue = frame.count > 1 ? "multiple" : "no_face";
        if (absentType !== lastIssue) { absentSince = now; absentType = lastIssue; }
        return {
          step: 0, hint: frame.count > 1 ? "Only one person at a time" : "No face detected. Look into the camera.",
          failed: now - absentSince >= (frame.count > 1 ? 2500 : 6000),
        };
      }
      absentType = undefined;
      if (lastFace != null && (now <= lastFace || now - lastFace > 500)) reset();
      lastFace = now;
      lastIssue = "motion";
      if (!frame.centered) {
        reset();
        return { step: 0, hint: "Move closer and center your face" };
      }
      const front = Math.abs(frame.turn) < .115;
      if (phase === 0 && stable(front && frame.open, now, 600, 5)) {
        baseline = frame.lids;
        phase = 1;
      } else if (phase === 1) {
        const closed = front && frame.shut && frame.lids.every((gap, i) => gap < baseline[i] * .68);
        if (stable(closed, now, 55, 2)) { phase = 2; blinkTime = now; }
      } else if (phase === 2) {
        if (now - blinkTime > 2000) { clearHold(); phase = 1; }
        else if (stable(front && frame.open, now, 100, 2)) phase = 3;
      } else if (phase === 3) {
        const turn = frame.turn * (direction === "left" ? 1 : -1);
        if (stable(turn > .165 && frame.open, now, 300, 3)) phase = 4;
      } else if (phase === 4 && stable(front && frame.open, now, 500, 4)) phase = 5;
      return [
        { step: 0, hint: "Look straight ahead with eyes open" },
        { step: 1, hint: "Close both eyes briefly" },
        { step: 1, hint: "Open your eyes" },
        { step: 2, hint: direction === "left" ? "← Turn your head to your left" : "Turn your head to your right →" },
        { step: 3, hint: "Look straight ahead again" },
        { step: 4, hint: "Returning to My Products…", done: true },
      ][phase];
    },
  };
}
