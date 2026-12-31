export const catalog={
  "mobile accessories":/\b(phone cases?|screen protectors?|chargers?|power\s*banks?|charging cables?|mobile accessories)\b/,
  "gaming":/\b(gaming|games?|xbox|playstation|nintendo|steam deck|ps[45])\b/,
  "music":/\b(spotify|music|audio|guitars?|pianos?|instruments?)\b/,
  "entertainment":/\b(entertainment|netflix|prime\s+video|streaming|disney|hotstar|movies?|cinema)\b/,
  "electronics":/\b(phones?|smartphones?|mobiles?|iphones?\d*|samsung|l[ae]p\s*tops?|macbooks?|computers?|desktops?(?!\s+wallpaper)|tablets?|electronics?|headphones?|earbuds?|speakers?|smart\s*watch(?:es)?|televisions?|tv|cameras?)\b/,
  "jewellery":/\b(jewell?ery|earrings?|necklaces?|bracelets?|bangles?)\b/,
  "fashion":/\b(fashion|shoes?|clothing|sneakers?|shirts?|jeans|dresses|dress|sarees?|handbags?|jackets?)\b/,
  "beauty":/\b(beauty|cosmetics|makeup|skin\s*care|shampoo|perfume|lipstick|personal care)\b/,
  "home and furniture":/\b(furniture|sofas?|chairs?|tables?|mattresses?|home decor|beds?)\b/,
  "automobiles":/\b(automobiles?|cars?|motorcycles?|scooters?|automotive|tyres?)\b/,
  "food and groceries":/\b(food|grocer(y|ies)|vegetables?|fruits?|snacks?|coffee|rice|chocolate)\b/,
  "sports":/\b(sports?|cricket|football|tennis|badminton|basketball|bicycles?|dumbbells?)\b/,
  "travel":/\b(travel|hotels?|flights?|luggage|suitcases?|holidays?|tours?)\b/,
  "education":/\b(education|courses?|tutorials?|tuition|classes|training)\b/,
  "software":/\b(software|subscriptions?|ai tools|antivirus|microsoft 365|cloud storage|saas)\b/,
  "books":/\b(books?|novels?|ebooks?|comics?|textbooks?)\b/,
  "business services":/\b(business services|accounting|printing|consulting|graphic design|web design)\b/,
  "toys":/\b(toys?|dolls?|puzzles?|lego|building blocks)\b/,
  "pet supplies":/\b(pet supplies|pets?|dog food|cat food|leashes?|petcare)\b/,
  "appliances":/\b(appliances?|refrigerators?|fridges?|washing machines?|microwaves?|air conditioners?|dishwashers?)\b/
} as const;
export type Topic=keyof typeof catalog;
export function marketTopics(query:string):Topic[]{
  const text=query.normalize("NFKC").toLowerCase().replace(/[-_]+/g," ");
  if(/\b(medical|therapy|religion|religious|politics|political|pregnancy|diagnosis|sexual|diabetes|depression|cancer)\b/.test(text))return [];
  const hits=(Object.keys(catalog) as Topic[]).filter(k=>catalog[k].test(text));
  if(hits.includes("pet supplies"))return ["pet supplies"];
  if(hits.includes("electronics")&&/\bl[ae]p\s*tops?\b/.test(text))return ["electronics",...hits.filter(k=>k!=="electronics")];
  return hits;
}
