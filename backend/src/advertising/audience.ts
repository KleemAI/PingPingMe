import { z } from "zod";

const word=z.string().trim().toLowerCase().min(1).max(48);
const list=z.array(word).max(30);
const age=z.number().int().min(18).max(100);
const gender=z.enum(["woman","man","nonbinary"]);
const point=z.object({lat:z.number().min(-90).max(90),lng:z.number().min(-180).max(180)}).strict();
export const profileSchema=z.object({
  state:word,city:word,language:word,age,gender,categories:list,
  location:point.transform(p=>({lat:Math.round(p.lat*100)/100,lng:Math.round(p.lng*100)/100}))
}).partial().strict();
export const system=z.enum(["android","ios","windows","macos","linux","chromeos","other"]);
export const audienceSchema=z.object({
  states:list,cities:list,languages:list,categories:list,minAge:age,maxAge:age,gender,
  os:system,area:point.extend({km:z.number().min(1).max(2000)}),
  excludeCountries:z.array(z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/)).max(100),
  excludeCities:list,excludeInterests:list
}).partial().strict().refine(a=>!a.minAge||!a.maxAge||a.minAge<=a.maxAge,"Minimum age exceeds maximum age");
export const filters=z.object({
  countries:z.array(z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/)).max(100),
  device:z.enum(["all","desktop","mobile"]),keywords:list,audience:audienceSchema
}).strict();
export type Profile=z.infer<typeof profileSchema>;
export type Audience=z.infer<typeof audienceSchema>;
export type Filters=z.infer<typeof filters>;
export type Saved={name:string;filters:Filters};

function distance(a:z.infer<typeof point>,b:z.infer<typeof point>){
  const rad=Math.PI/180;
  const h=Math.sin((a.lat-b.lat)*rad/2)**2+Math.cos(a.lat*rad)*Math.cos(b.lat*rad)*Math.sin((a.lng-b.lng)*rad/2)**2;
  return 12742*Math.asin(Math.sqrt(Math.min(1,h)));
}
type Viewer={country:string;personalized:boolean;profile?:Profile;interests:string[]};
export function matches(a:Audience={},viewer:Viewer|null,topics:string[],os?:string,context?:string){
  const p:Profile=viewer?.personalized?viewer.profile??{}:{};
  if(a.os && a.os!==os) return false;
  if(a.excludeCountries?.includes(viewer?.country??"")||a.excludeCities?.includes(p.city??"")||
    topics.some(t=>a.excludeInterests?.includes(t)))return false;
  if(a.states?.length&&!a.states.includes(p.state??""))return false;
  if(a.cities?.length&&!a.cities.includes(p.city??""))return false;
  if(a.languages?.length&&!a.languages.includes(p.language??""))return false;
  if(a.categories?.length&&!(context&&a.categories.includes(context))&&!p.categories?.some(t=>a.categories?.includes(t)))return false;
  if(a.gender&&p.gender!==a.gender)return false;
  if((a.minAge||a.maxAge)&&(!p.age||p.age<(a.minAge??18)||p.age>(a.maxAge??100)))return false;
  return !a.area || (!!p.location&&distance(a.area,p.location)<=a.area.km);
}

// Estimate potential accounts before request-specific signals (OS, device and recent topics).
export function potential(f:Filters,v:Viewer){
  const interests=v.personalized?v.interests:[];
  return (!f.countries.length||f.countries.includes(v.country)) &&
    (!f.keywords.length||f.keywords.some(k=>interests.includes(k))) &&
    matches(f.audience,v,interests,f.audience.os);
}
