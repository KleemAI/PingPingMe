// Only called after the user presses Call, Join or Accept. The track stays
// local until the encrypted room has admitted this client.
export const microphoneOptions = {
  echoCancellation: true, noiseSuppression: true, autoGainControl: false, channelCount: 1,
};

export function prepareMicrophone() {
  let closed = false;
  let taken = false;
  let track: MediaStreamTrack | undefined;
  function cancel() {
    closed = true;
    clearTimeout(expiry);
    track?.stop();
  }
  const expiry = setTimeout(cancel, 30000);
  const pending = navigator.mediaDevices.getUserMedia({ audio: microphoneOptions }).then(stream => {
    track = stream.getAudioTracks()[0];
    if (closed) track?.stop();
    return track;
  }).catch(() => undefined);
  return {
    cancel,
    async take() {
      if (taken || closed) return;
      taken = true;
      const mic = await pending;
      clearTimeout(expiry);
      if (closed || mic?.readyState !== "live") return;
      track = undefined;
      return mic;
    },
  };
}
