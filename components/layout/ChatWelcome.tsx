import { SquarePen } from "lucide-react";

export default function ChatWelcome({start}:{start:()=>void}) {
  return <div className="flex max-w-sm flex-col items-center px-5 pb-8">
    <svg aria-hidden="true" viewBox="0 0 340 212" className="mb-5 w-full max-w-[300px]">
      <defs>
        <linearGradient id="pp-blue" x2="0.7" y2="1"><stop stopColor="#6bc4ff"/><stop offset="1" stopColor="#2462dc"/></linearGradient>
        <linearGradient id="pp-mint" x2=".9" y2="1"><stop stopColor="#84e7db"/><stop offset="1" stopColor="#16a49f"/></linearGradient>
      </defs>
      <ellipse cx="170" cy="103" rx="117" ry="95" fill="var(--accent)" opacity=".07"/>
      <path d="M22 145c17 57 83 45 72 20s-50 14 11 26c103 21 244-75 199-125" fill="none" stroke="var(--accent-strong)" strokeWidth="2.2" strokeDasharray="4 7" strokeLinecap="round" opacity=".5"/>
      <g transform="rotate(9 223 123)">
        <path d="M180 82h72a23 23 0 0 1 23 23v35a22 22 0 0 1-19 22l5 20-34-20h-47a23 23 0 0 1-23-23v-34a23 23 0 0 1 23-23" fill="url(#pp-mint)"/>
        <path d="m211 119 10 10 20-22" fill="none" stroke="white" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round"/>
      </g>
      <g transform="rotate(-9 143 97)">
        <path d="M100 40h84a29 29 0 0 1 29 29v44a29 29 0 0 1-29 29h-52l-38 23 5-23a29 29 0 0 1-28-29V69a29 29 0 0 1 29-29" fill="url(#pp-blue)" stroke="var(--chat-bg)" strokeWidth="5" strokeLinejoin="round"/>
        {[114,142,170].map(x=><circle key={x} cx={x} cy="91" r="8" fill="white"/>)}
      </g>
      <path d="m249 34 5-16 5 16 15 5-15 5-5 15-5-15-15-5Z" fill="#f6b94b"/>
      <path d="m38 89 3-11 4 11 10 3-10 4-4 11-3-11-11-4Z" fill="#4699fa"/>
      <circle cx="60" cy="42" r="5" fill="#3cc9bc"/><circle cx="285" cy="163" r="5" fill="#699fed"/>
    </svg>
    <h2 className="text-[26px] font-semibold tracking-tight text-[var(--text)]">Welcome to pingpingme</h2>
    <p className="mt-2 text-[15px] leading-6">Choose a conversation or start a new chat.</p>
    <button className="pp-action mt-6 flex min-h-12 items-center gap-2 rounded-2xl px-6 text-sm font-semibold" onClick={start}>
      <SquarePen size={18}/>Start a chat
    </button>
  </div>;
}
