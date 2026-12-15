export type Meeting = {code:string; media:"audio"|"video"; title:string; starts:number; expires:number; url:string};
export type Details = Meeting & {qr:string; host:boolean; subscribed:boolean};
export function meetingCode(input:string) {
  return /(?:^|#|code=)([a-f0-9]{48})$/.exec(input.trim())?.[1] ?? "";
}

export function meetingTime(value:string) {
  if(!value.trim()) return undefined;
  const iso = value.trim().replace(" ","T");
  const time = new Date(iso);
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(iso) || !Number.isFinite(+time) || +time<Date.now() ||
      time.getDate()!==Number(iso.slice(8,10)) || time.getHours()!==Number(iso.slice(11,13))) throw Error("Enter a future date and local time");
  return +time;
}

export function qrRuns(bits:string) {
  const size = Math.sqrt(bits.length);
  const runs:{x:number;y:number;length:number}[]=[];
  if (!Number.isInteger(size) || size>177 || size<21) return {size:0,runs};
  for(let y=0;y<size;y++) for(let x=0;x<size;) {
    if (bits[y*size+x]!=="1") { x++; continue; }
    const start=x;
    while(x<size && bits[y*size+x]==="1") x++;
    runs.push({x:start+4,y:y+4,length:x-start});
  }
  return {size:size+8,runs};
}
