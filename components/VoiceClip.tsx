"use client";

import { Pause, Play } from "lucide-react";
import { useRef, useState } from "react";

function clock(seconds: number) {
  return Math.floor(seconds / 60) + ":" + String(Math.floor(seconds % 60)).padStart(2,"0");
}

export function VoiceClip({src,label,initialDuration=0}: {src:string;label:string;initialDuration?:number}) {
  const audio = useRef<HTMLAudioElement>(null);
  const [speed,setSpeed] = useState(1);
  const [playing,setPlaying] = useState(false);
  const [elapsed,setElapsed] = useState(0);
  const [duration,setDuration] = useState(initialDuration);
  const [error,setError] = useState(false);
  const toggle = async () => {
    const player = audio.current;
    if (!player) return;
    if (!player.paused) return player.pause();
    setError(false);
    try {
      if (player.error) player.load();
      await player.play();
    } catch { setError(true); }
  };
  return <div className="flex w-72 max-w-full items-center gap-2 py-1" role="group" aria-label={label} onClick={e=>e.stopPropagation()}>
    <audio preload="metadata" src={src} ref={audio} aria-label={label}
      onPlay={()=>setPlaying(true)} onPause={()=>setPlaying(false)} onError={()=>setError(true)}
      onTimeUpdate={e=>setElapsed(e.currentTarget.currentTime)}
      onDurationChange={e=>setDuration(Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration>0?e.currentTarget.duration:initialDuration)}
      onRateChange={e=>setSpeed(e.currentTarget.playbackRate)}/>
    <button type="button" onClick={toggle} aria-label={playing?"Pause voice message":"Play voice message"}
      className="grid size-11 shrink-0 place-items-center rounded-full bg-[var(--primary)] text-[var(--on-primary)]">
      {playing?<Pause size={18} fill="currentColor"/>:<Play size={18} fill="currentColor" className="ml-0.5"/>}
    </button>
    <div className="min-w-0 flex-1">
      <input type="range" min={0} max={duration} step={0.01} disabled={!duration}
        value={Math.min(elapsed,duration)} aria-label="Seek voice message" aria-valuetext={clock(elapsed)}
        onChange={e=>{if(audio.current) audio.current.currentTime=e.target.valueAsNumber}}
        className="block h-7 w-full cursor-pointer accent-[var(--accent-strong)]"/>
      <div className="flex justify-between text-xs tabular-nums text-[var(--muted)]">
        {error ? <span role="alert">Tap play to retry</span> : <><span>{clock(elapsed)}</span><span>{duration?clock(duration):"–:––"}</span></>}
      </div>
    </div>
    <button type="button" className="grid h-11 min-w-11 place-items-center text-xs font-semibold text-[var(--accent-strong)]"
      aria-label={"Playback speed "+speed+"x"} onClick={()=>{
        if (audio.current) audio.current.playbackRate = speed === 1 ? 1.5 : speed === 1.5 ? 2 : 1;
      }}><span className="rounded-full bg-[var(--accent-soft)] px-2 py-1.5">{speed}×</span></button>
  </div>;
}
