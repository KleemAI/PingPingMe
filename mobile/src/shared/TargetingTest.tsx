import {useState} from "react";
import {marketTopics,slots,type Campaign,type Manage,type Slot} from "./advertising";
import {draft,profile,ProfileFields} from "./AudienceFields";

export default function TargetingTest({campaign,manage}:{campaign:Campaign;manage:Manage}){
  const [slot,setSlot]=useState<Slot>(campaign.placement);
  const [query,setQuery]=useState("");
  const [os,setOS]=useState("android");
  const [country,setCountry]=useState("");
  const [personalized,setPersonalized]=useState(false);
  const [details,setDetails]=useState(()=>draft());
  const [interests,setInterests]=useState("");
  const [busy,setBusy]=useState(false);
  const [result,setResult]=useState({key:"",text:""});
  const context=slot==="market"?marketTopics(query)[0]:undefined;
  const device=["android","ios"].includes(os)?"mobile":"desktop";
  const body={id:campaign.id,slot,os,device,context,viewer:{country,personalized,
    interests:personalized?interests.split(",").map(i=>i.trim()).filter(Boolean):[],
    profile:personalized?profile(details):{}}};
  const key=JSON.stringify([body,query,campaign.asOf]);
  async function check(){
    setBusy(true);
    try{
      if(slot==="market"&&query.trim()&&!context){
        setResult({key,text:"No match. This search has no recognized marketplace topic."});
        return;
      }
      const data=JSON.parse(await manage("simulate",body));
      if(data.error)throw new Error(data.error);
      setResult({key,text:data.eligible?"Eligible for this viewer. A competing ad could still win.":"Not eligible. "+data.reasons.join(". ")+ "."});
    }catch(e){setResult({key,text:e instanceof Error?e.message:"Could not check delivery"});}
    finally{setBusy(false);}
  }
  return <details>
    <summary>Test targeting</summary>
    <div className="stack">
      <p>Test a new viewer against this set alone. No real account, impressions, clicks or charges. Owner previews are separate.</p>
      <div className="pair">
        <label>Placement<select value={slot} onChange={e=>setSlot(e.target.value as Slot)}>
          {Object.entries(slots).map(([id,label])=><option value={id} key={id}>{label}</option>)}
        </select></label>
        <label>Device<select value={os} onChange={e=>setOS(e.target.value)}>
          {["android","ios","windows","macos","linux","chromeos"].map(o=><option key={o}>{o}</option>)}
        </select></label>
      </div>
      {slot==="market"&&<>
        <label>Market search<input value={query} placeholder="Leave blank to test without searching" onChange={e=>setQuery(e.target.value)}/></label>
        <div className="row">{["","Laptop","Shoes","Spotify","Netflix"].map(q=>
          <button key={q} aria-pressed={query===q} onClick={()=>setQuery(q)}>{q||"No search"}</button>)}</div>
        <small>Current topic · {context??(query.trim()?"Unrecognized":"None")}</small>
      </>}
      <label>Country code (optional)<input maxLength={2} value={country} placeholder="IN" onChange={e=>setCountry(e.target.value.toUpperCase())}/></label>
      <label className="row"><input type="checkbox" checked={personalized} onChange={e=>setPersonalized(e.target.checked)}/>Test personalized ads</label>
      {personalized&&<>
        <label>Viewer interests<input value={interests} placeholder="electronics, music" onChange={e=>setInterests(e.target.value)}/></label>
        <ProfileFields value={details} set={setDetails}/>
      </>}
      <button className="primary" disabled={busy} onClick={check}>{busy?"Checking…":"Check eligibility"}</button>
      <strong role="status">{result.key===key?result.text:""}</strong>
    </div>
  </details>;
}
