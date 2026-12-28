// The IANA zones of the countries whose networks the household is likely to follow, by the ISO 3166 codes TheTVDB uses
// (alpha-3; alpha-2 is read too). A country with several zones is given its main broadcast one.
const zones: [string, string][] = [
  ["usa us", "America/New_York"],
  ["gbr gb uk", "Europe/London"],
  ["can ca", "America/Toronto"],
  ["aus au", "Australia/Sydney"],
  ["nzl nz", "Pacific/Auckland"],
  ["irl ie", "Europe/Dublin"],
  ["deu de", "Europe/Berlin"],
  ["aut at", "Europe/Vienna"],
  ["che ch", "Europe/Zurich"],
  ["fra fr", "Europe/Paris"],
  ["esp es", "Europe/Madrid"],
  ["ita it", "Europe/Rome"],
  ["nld nl", "Europe/Amsterdam"],
  ["bel be", "Europe/Brussels"],
  ["swe se", "Europe/Stockholm"],
  ["nor no", "Europe/Oslo"],
  ["dnk dk", "Europe/Copenhagen"],
  ["fin fi", "Europe/Helsinki"],
  ["pol pl", "Europe/Warsaw"],
  ["jpn jp", "Asia/Tokyo"],
  ["kor kr", "Asia/Seoul"],
];

const byCode = new Map(
  zones.flatMap(([codes, zone]) =>
    codes.split(" ").map((code) => [code, zone] as const),
  ),
);

/** The zone of a country's networks, or null when Kestrel does not know it. */
export const timezoneOfCountry = (code: string): string | null =>
  byCode.get(code.trim().toLowerCase()) ?? null;
