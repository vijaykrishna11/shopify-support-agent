/**
 * A small gazetteer: the countries and big cities shoppers and policies name most,
 * mapped to ISO country codes. "EU" is a region; "*" means "abroad" in general.
 */
const PLACES: [RegExp, string][] = [
  // Bare "us" is only a place when written in capitals ("ship to the US"); see placeCountry.
  [/\b(?:the us|usa|u\.s\.a?|united states|america|new york|california|texas|chicago|los angeles|seattle|boston|florida)\b/, "US"],
  [/\b(?:the )?(?:uk|u\.k\.|united kingdom|great britain|britain|england|scotland|wales|northern ireland|london|manchester|edinburgh)\b/, "GB"],
  [/\b(?:ireland|dublin|cork)\b/, "IE"],
  [/\b(?:canada|toronto|vancouver|montreal|ottawa|calgary)\b/, "CA"],
  [/\b(?:australia|sydney|melbourne|brisbane|perth|adelaide)\b/, "AU"],
  [/\b(?:new zealand|auckland|wellington)\b/, "NZ"],
  [/\b(?:germany|berlin|munich|hamburg)\b/, "DE"],
  [/\b(?:france|paris|lyon|marseille)\b/, "FR"],
  [/\b(?:spain|madrid|barcelona)\b/, "ES"],
  [/\b(?:italy|rome|milan)\b/, "IT"],
  [/\b(?:netherlands|holland|amsterdam)\b/, "NL"],
  [/\b(?:belgium|brussels)\b/, "BE"],
  [/\b(?:portugal|lisbon)\b/, "PT"],
  [/\b(?:austria|vienna)\b/, "AT"],
  [/\b(?:sweden|stockholm)\b/, "SE"],
  [/\b(?:denmark|copenhagen)\b/, "DK"],
  [/\b(?:poland|warsaw)\b/, "PL"],
  [/\b(?:switzerland|zurich|geneva)\b/, "CH"],
  [/\b(?:norway|oslo)\b/, "NO"],
  [/\b(?:india|mumbai|delhi|bangalore|bengaluru)\b/, "IN"],
  [/\b(?:japan|tokyo)\b/, "JP"],
  [/\b(?:china|beijing|shanghai)\b/, "CN"],
  [/\b(?:singapore)\b/, "SG"],
  [/\b(?:mexico)\b/, "MX"],
  [/\b(?:brazil)\b/, "BR"],
  [/\b(?:europe|european union|the eu|eu (?:countries|member states|addresses))\b|\beu\b/, "EU"],
  [/\b(?:overseas|abroad|worldwide|internationally|international|other countries|rest of the world)\b/, "*"],
];

const EU = new Set(["AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE"]);

/** The first place named in the text, as a country code, "EU" or "*". */
export function placeCountry(s: string): string | undefined {
  return placesIn(s)[0];
}

/** Every place named in the text. */
export function placesIn(s: string): string[] {
  const t = s.toLowerCase();
  const out = PLACES.filter(([re]) => re.test(t)).map(([, c]) => c);
  if (/\bUS\b/.test(s) && !out.includes("US")) out.unshift("US");
  return out;
}

/** Is `country` inside `region` (a country code, "EU" or "*")? */
export function inRegion(country: string, region: string): boolean {
  const c = country.toUpperCase();
  const r = region.toUpperCase();
  return r === "*" || r === c || (r === "EU" && EU.has(c));
}

/** Is a place outside the store's home country? */
export function isAbroad(place: string, home: string): boolean {
  if (place === "*") return true;
  if (place === "EU") return true;
  return place.toUpperCase() !== home.toUpperCase();
}
