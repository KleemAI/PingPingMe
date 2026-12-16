import type { Person, GroupChat, PersonalChat, Community } from "../lib/types";
export type Meeting = {code:string; reminderRef?:string; media:"audio"|"video"; title:string; starts:number; expires:number; url:string};
export type Details = Meeting & {qr:string; host:boolean; subscribed:boolean};
export function reminderStatus(meeting:Details, now:number) {
  if (meeting.starts <= now) return {message:"The start time has passed. Reminders are for upcoming calls only."};
  if (meeting.host) return {message:"You’re the host. Guests can set a reminder here."};
  return meeting.subscribed
    ? {button:"Cancel reminder",message:"Reminder set"}
    : {button:"Remind me",message:""};
}

export function meetingInvite(m: Meeting) {
  return {
    title: m.title,
    text: m.title + " · " + new Date(m.starts).toLocaleString(),
    url: m.url,
  };
}

export function meetingCode(input:string) {
  return /(?:^|#|code=)([a-f0-9]{48})$/.exec(input.trim())?.[1] ?? "";
}

// Keep chat navigation inside this app. Never navigate to a pasted host.
export function meetingParts(text:string) {
  return text.split(/(https?:\/\/[^\s/?#]+\/meet#[a-f0-9]{48}\b|bizmsg:\/\/meeting\?code=[a-f0-9]{48}\b)/g);
}

export function localMeetingDate(now = new Date()) {
  return [now.getFullYear(), String(now.getMonth()+1).padStart(2,"0"), String(now.getDate()).padStart(2,"0")].join("-");
}

export function meetingStart(date: string, time: string) {
  if (!date && !time) return undefined;
  if (!time) throw Error("Choose a start time for your call");
  if (!date) throw Error("Choose a date for your call");
  return meetingTime(date+"T"+time);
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

export type InviteTarget = {
  key:string; name:string; photo?:string; kind:"Users"|"Groups"|"Communities";
  label:string; members:string[]; large?:boolean;
  to:{userId:string}|{groupId:string};
};

export function inviteTargets(me:string, chats:PersonalChat[]|null, groups:GroupChat[], communities:Community[], found:Person[]|null, query:string) {
  const result:InviteTarget[]=[];
  const seen=new Set([me]);
  const term=query.trim().toLocaleLowerCase().replace(/^@/,"");
  const matches=(value:string)=>value.toLocaleLowerCase().includes(term);
  function add(person:Person) {
    if (seen.has(person.id) || person.blocked) return;
    seen.add(person.id);
    if (!matches(person.name) && !matches(person.username??"")) return;
    result.push({key:"u:"+person.id,name:person.name,photo:person.photo,kind:"Users",
      label:person.username?"@"+person.username:"Personal",members:[person.id],to:{userId:person.id}});
  }
  for(const chat of chats??[]) {
    if(chat.blocked || chat.with.blocked) seen.add(chat.with.id);
    else add(chat.with);
  }
  found?.forEach(add);
  const announcements=new Map(communities.map(c=>[c.announcementGroupId,c]));
  for(const g of groups) {
    if (!g.canSend) continue;
    const community=announcements.get(g.id);
    if ((g.announcement || community) && !community?.admin) continue;
    const name=community?.name??g.name;
    if (!matches(name)) continue;
    const count=g.memberCount??g.members.length;
    result.push({key:"g:"+g.id,name,photo:g.photo,kind:community?"Communities":"Groups",
      label:community?"Community announcements":"Group · "+count+" members",
      members:g.members.map(m=>m.id),large:!!g.large || count>1000,to:{groupId:g.id}});
  }
  return result;
}

export async function sendInvitations(
  targets:InviteTarget[], text:string,
  seal:(members:string[],text:string)=>Promise<unknown>,
  act:(type:string,payload:Record<string,unknown>)=>Promise<unknown>,
) {
  const failed:InviteTarget[]=[];
  for (const target of targets) {
    try {
      const group="groupId" in target.to;
      const e2e=target.large?null:await seal(target.members,text);
      await act(group?"group.send":"pm.send",{
        ...target.to, attachments:[], ...(e2e?{e2e}:{text,...(group?{plain:true}:{})}),
      });
    } catch { failed.push(target); }
  }
  return failed;
}
