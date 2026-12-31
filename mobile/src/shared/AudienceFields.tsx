import {useState} from "react";
import type {Audience,Filters,Manage,Profile,Saved} from "./advertising";

const words=(s:string)=>s.split(",").map(v=>v.trim()).filter(Boolean);
const num=(s:string)=>s.trim()?Number(s):undefined;
const csv=(v?:string[])=>v?.join(", ")??"";
export function draft(a:Audience={},p:Profile={}){
  const point=a.area??p.location;
  return {countries:"",keywords:"",device:"all",states:csv(a.states),cities:csv(a.cities),languages:csv(a.languages),
    categories:csv(a.categories??p.categories),minAge:String(a.minAge??""),maxAge:String(a.maxAge??""),gender:a.gender??p.gender??"",
    os:a.os??"",lat:String(point?.lat??""),lng:String(point?.lng??""),km:String(a.area?.km??""),
    excludeCountries:csv(a.excludeCountries),excludeCities:csv(a.excludeCities),excludeInterests:csv(a.excludeInterests),
    state:p.state??"",city:p.city??"",language:p.language??"",age:String(p.age??"")};
}
type Draft=ReturnType<typeof draft>;
export function fromFilters(f:Filters):Draft{
  return {...draft(f.audience),countries:csv(f.countries),keywords:csv(f.keywords),device:f.device};
}
export function profile(d:Draft):Profile{
  return {state:d.state.trim()||undefined,city:d.city.trim()||undefined,language:d.language.trim()||undefined,
    categories:words(d.categories),age:num(d.age),gender:d.gender||undefined,
    location:d.lat||d.lng?{lat:num(d.lat)!,lng:num(d.lng)!}:undefined};
}
export function filters(d:Draft):Filters{
  return {countries:words(d.countries),device:d.device,keywords:words(d.keywords),audience:{
    states:words(d.states),cities:words(d.cities),languages:words(d.languages),categories:words(d.categories),
    minAge:num(d.minAge),maxAge:num(d.maxAge),gender:d.gender||undefined,os:d.os||undefined,
    excludeCountries:words(d.excludeCountries),excludeCities:words(d.excludeCities),excludeInterests:words(d.excludeInterests),
    area:d.lat||d.lng||d.km?{lat:num(d.lat)!,lng:num(d.lng)!,km:num(d.km)!}:undefined}};
}
type Props={value:Draft;set:(v:Draft)=>void};
function inputs({value,set}:Props){
  const field=(k:keyof Draft,label:string,hint="",min?:number,max?:number,required=false)=>
    <label>{label}<input type={min===undefined?"text":"number"} placeholder={hint} value={value[k]} min={min} max={max}
      step={k==="lat"||k==="lng"||k==="km"?"any":undefined} required={required}
      onChange={e=>set({...value,[k]:e.target.value})}/></label>;
  const select=(k:keyof Draft,label:string,options:string[],empty="Any")=>
    <label>{label}<select value={value[k]} onChange={e=>set({...value,[k]:e.target.value})}>
      <option value="">{empty}</option>{options.map(o=><option key={o} value={o}>{o}</option>)}</select></label>;
  const needed=!!(value.lat||value.lng||value.km);
  const location=<div className="pair">{field("lat","Latitude","19.08",-90,90,needed)}{field("lng","Longitude","72.88",-180,180,needed)}</div>;
  const gender=(empty:string)=>select("gender","Gender",["woman","man","nonbinary"],empty);
  return {field,select,location,gender,needed};
}
export function ProfileFields(props:Props){
  const {field,location,gender}=inputs(props);
  return <div className="stack">
    <p>Optional details for personalized ads. Use a town centre for approximate location. Coordinates are rounded to two decimal places.</p>
    <div className="pair">{field("state","State","Maharashtra")}{field("city","City","Mumbai")}
      {field("language","Language","Hindi")}{field("age","Age (18–100)","",18,100)}{gender("Prefer not to say")}
      {field("categories","Categories","electronics, fashion")}</div>
    {location}
  </div>;
}
export function audienceSummary(a:Audience={}){
  return [
    a.states?.join(", "),a.cities?.join(", "),a.languages?.join(", "),
    a.minAge||a.maxAge?"Ages "+(a.minAge??18)+"–"+(a.maxAge??100):"",
    a.gender,a.os,a.categories?.join(", "),
    a.area?a.area.km+" km around "+a.area.lat+", "+a.area.lng:"",
    a.excludeCountries?.length?"Exclude countries "+a.excludeCountries.join(", "):"",
    a.excludeCities?.length?"Exclude cities "+a.excludeCities.join(", "):"",
    a.excludeInterests?.length?"Exclude interests "+a.excludeInterests.join(", "):""
  ].filter(Boolean).join(" · ");
}
export function AudienceFields({value,set,saved:list,manage,onSaved}:{saved:Saved[];manage:Manage;onSaved:(s:Saved[])=>void}&Props){
  const {field,select,location,gender,needed}=inputs({value,set});

  const [name,setName]=useState("");
  const [busy,setBusy]=useState(false);
  const [note,setNote]=useState("");
  const [estimate,setEstimate]=useState({key:"",text:""});
  const current=filters(value);
  const key=JSON.stringify(current);
  const selected=list.find(s=>s.name.toLowerCase()===name.trim().toLowerCase());
  async function run(action:"save"|"delete"|"estimate"){
    setBusy(true);setNote("");
    try{
      const payload=action==="estimate"?{action,filters:current}:action==="delete"?{action,name}:{action,name,filters:current};
      const result=JSON.parse(await manage("audiences",payload));
      if(result.error)throw new Error(result.error);
      if(action==="estimate")setEstimate({key,text:result.estimate});
      else {onSaved(result.saved);setNote(action==="save"?"Audience saved":"Audience deleted");if(action==="delete")setName("");}
    }catch(e){setNote(e instanceof Error?e.message:"Unable to update audience");}
    finally{setBusy(false);}
  }
  return <div className="stack">
    <label>Load saved audience<select value="" disabled={busy} onChange={e=>{
      const item=list.find(s=>s.name===e.target.value);
      if(item){set(fromFilters(item.filters));setName(item.name);setNote("");}
    }}><option value="">Choose an audience</option>{list.map(s=><option key={s.name}>{s.name}</option>)}</select></label>
    <p>Separate values with commas. Match any value within each field and all filled fields together. Leave blank for everyone.</p>
    <div className="pair">
      {field("countries","Country codes","IN, AE")}{field("states","States","Maharashtra")}
      {field("cities","Cities","Mumbai, Pune")}{field("languages","Languages","Hindi, English")}
      {field("minAge","Minimum age","18",18,100)}{field("maxAge","Maximum age","100",18,100)}
      {gender("Any")}{field("categories","Categories","fashion, electronics")}
      {field("keywords","Interest keywords","music, entertainment")}
      <label>Device<select value={value.device} onChange={e=>set({...value,device:e.target.value})}>
        <option value="all">All devices</option><option value="desktop">Desktop</option><option value="mobile">Mobile</option>
      </select></label>
      {select("os","Operating system",["android","ios","windows","macos","linux","chromeos","other"])}
    </div>
    <strong>Radius (optional)</strong>
    <p>Enter the centre and distance in kilometres. Only people who share an approximate location can match.</p>
    {location}{field("km","Radius in km","25",1,2000,needed)}
    <strong>Exclusions</strong>
    <div className="pair">{field("excludeCountries","Exclude country codes","AE")}{field("excludeCities","Exclude cities","Pune")}
      {field("excludeInterests","Exclude interests","music")}</div>
    <div className="row"><button type="button" disabled={busy} onClick={()=>run("estimate")}>Estimate audience</button>
      <strong aria-live="polite">{estimate.key===key?estimate.text+" potential accounts":""}</strong></div>
    <p>Based on active accounts and saved preferences. Device, OS, recent topics, competition and budgets affect actual delivery. Counts below 10 are hidden.</p>
    <label>Audience name<input maxLength={60} placeholder="Mumbai shoppers" value={name} onChange={e=>setName(e.target.value)}/></label>
    <div className="row">
      <button type="button" disabled={busy||!name.trim()} onClick={()=>run("save")}>{selected?"Update audience":"Save audience"}</button>
      {selected&&<button type="button" disabled={busy} onClick={()=>run("delete")}>Delete saved audience</button>}
      <button type="button" disabled={busy} onClick={()=>{set(draft());setName("");setNote("");}}>Clear filters</button>
    </div>
    {note&&<p role="status">{note}</p>}
  </div>;
}
