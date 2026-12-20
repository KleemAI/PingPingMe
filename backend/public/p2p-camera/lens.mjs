// Some Android devices can only open one camera at a time.
export function releaseCamera(stream) {
  for (const track of stream?.getTracks() ?? []) {
    track.onended = null;
    track.stop();
  }
}

export function lensOf(track) {
  const mode = track.getSettings?.().facingMode;
  if (mode === "user" || mode === "environment") return mode;
  if (/back|rear|environment/i.test(track.label)) return "environment";
  if (/front|selfie|user[- ]facing/i.test(track.label)) return "user";
  return "";
}

export async function openCamera(devices, desired, previous) {
  const request = extra => devices.getUserMedia({
    audio: false, video: { width: { ideal: 640 }, height: { ideal: 480 }, ...extra },
  });
  if (!previous) return request({ facingMode: { ideal: desired } });
  const validate = stream => {
    const track = stream.getVideoTracks()[0];
    const current = lensOf(track);
    if ((current && current !== desired) || (previous.id && track.getSettings?.().deviceId === previous.id)) {
      releaseCamera(stream);
      throw new Error("Same camera");
    }
    return stream;
  };
  try {
    return validate(await request({ facingMode: { exact: desired } }));
  } catch (err) {
    if (err.name === "NotAllowedError") throw err;
    // Some browsers require a specific device ID instead of a facing mode.
    const cameras = (await devices.enumerateDevices()).filter(d =>
      d.kind === "videoinput" && d.deviceId && d.deviceId !== previous.id);
    const target = cameras.find(d => lensOf(d) === desired) ??
      (previous.id && cameras.length === 1 && !lensOf(cameras[0]) ? cameras[0] : undefined);
    if (!target) throw err;
    return validate(await request({ deviceId: { exact: target.deviceId } }));
  }
}
