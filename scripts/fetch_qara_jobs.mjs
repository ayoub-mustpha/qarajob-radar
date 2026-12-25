// scripts/fetch_qara_jobs.mjs (v2.5 — post-run v2.4 : 80/80 OK)
// Collecteur QARA / Dispositifs Médicaux pour QARAJob Live (GitHub Actions)
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const TIMEOUT_MS = 15000;
const MAX_DESC = 6000;

// ---------------------------------------------------------------------------
// LISTE DES ENTREPRISES & ATS (80 sources actives)
// ---------------------------------------------------------------------------
const SMARTRECRUITERS = [
  'Eurofins', 'Nemera', 'AdvancedMedicalSolutions1', 'URGO1',
  'Santen', 'Ergomed', 'EVERSANA1', 'Lonza', 'FusionConsulting',
  'PhoenixOCP', 'Vetoquinol', 'AbbVie', 'ABL2',
  'GroupeHospitalierParisSaintJoseph', 'ALTEN', 'SGS',
  'BIOGARAN', 'QIMA'
];

const ASHBY = [
  'Resilience Care', 'scarlet', 'flinn', 'rematiq-gmbh',
  'tandem-health', 'neko-health', 'doctolib',
  'lifen', 'nabla', 'sunday-natural', 'cognito-therapeutics'
];

// Greenhouse héberge aussi les boards EU (job-boards.eu.greenhouse.io) sur boards-api.greenhouse.io
const GREENHOUSE = [
  'ketryx', 'heartflowinc', 'pulsebiosciences', 'natera',
  'iovancebiotherapeutics', 'veracyte', 'telixus',
  'inspiremedicalsystemsinc', 'lightforceorthodontics', 'personalisinc',
  'mirumpharmaceuticals', 'alnylampharmaceuticals', 'anteristech', 'kailera',
  'ogt', 'aoporphanpharmaceuticalsgmbh', 'clinchoice', 'pfm'
];

const RECRUITEE = [
  'juvisepharmaceuticals', 'mediantechnologies', 'rhpartners', 'alaragroup'
];

// Workable (v3 list + v2 full description, avec repli v1 widget)
const WORKABLE = [
  'withings', 'excelya', 'corwave-1', 'robeaute'
];

// Flux RSS Teamtailor
const TEAMTAILOR_RSS = [
  { company: 'Ividata Life Sciences', url: 'https://recrutement.ividata.com/jobs.rss', isPureHealth: true },
  { company: 'Implicity', url: 'https://implicity.teamtailor.com/jobs.rss', isPureHealth: true },
  { company: 'PolyPeptide', url: 'https://careers.polypeptide.com/jobs.rss', isPureHealth: true },
  { company: 'Damae Medical', url: 'https://damaemedical.teamtailor.com/jobs.rss', isPureHealth: true },
  { company: 'BIOSerenity', url: 'https://careers.bioserenity.com/jobs.rss', fallbackUrl: 'https://bioserenity-1743515112.teamtailor.com/jobs.rss', isPureHealth: true },
  { company: 'IMSM', url: 'https://imsm.teamtailor.com/jobs.rss', isPureHealth: false }
];

// Flux RSS gratuits Talent-Soft (grands acteurs santé / DM / biologie FR)
const TALENTSOFT_RSS = [
  { company: 'Macopharma', host: 'macopharma-career.talent-soft.com', defaultLoc: 'Mouvaux (59), France', isPureHealth: true },
  { company: 'Vygon', host: 'vygon-career.talent-soft.com', defaultLoc: 'Écouen (95), France', isPureHealth: true },
  { company: 'UNICANCER', host: 'centres-unicancer-recrutement.talent-soft.com', defaultLoc: 'France', isPureHealth: false },
  { company: 'Gustave Roussy', host: 'gustaveroussy-career.talent-soft.com', defaultLoc: 'Villejuif (94), France', isPureHealth: false },
  { company: 'EFS', host: 'efs-recrute.talent-soft.com', defaultLoc: 'France', isPureHealth: false },
  { company: 'Cerba HealthCare', host: 'cerbahealthcare-employee.talent-soft.com', defaultLoc: 'Issy-les-Moulineaux (92), France', isPureHealth: false },
  { company: 'Institut Pasteur', host: 'institutpasteur-recrute.talent-soft.com', defaultLoc: 'Paris 15e (75), France', isPureHealth: false }
];

const BREEZY = ['upsa'];
const PERSONIO = ['floy', 'vivira', 'dornier-medtech'];
const PINPOINT = ['advitaortho'];

// Rotation JSearch : 1 seule requête par run (6 runs/jour = ~180 req/mois < 200)
const JSEARCH_QUERIES = [
  'affaires reglementaires dispositifs medicaux France',
  'QARA ISO 13485 qualite France',
  'ingenieur qualite sante materiovigilance France',
  'charge affaires reglementaires qualite dispositifs medicaux CDI CDD France'
];
const JSEARCH_CACHE_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

const GENERALIST_SLUGS = new Set([
  'alten', 'sgs', 'rhpartners', 'fusionconsulting', 'doctolib', 'sunday-natural', 'eurofins', 'qima'
]);

const BLACKLIST_DOMAINS = ['jobleads', 'jobgether', 'jooble', 'talent.com', 'trabajo', 'bizme'];

const SOURCE_PRIORITY = {
  SmartRecruiters: 100, Ashby: 100, Greenhouse: 100, 'Greenhouse EU': 100,
  Recruitee: 100, Workable: 96, Teamtailor: 95, 'Breezy HR': 95,
  Personio: 95, Pinpoint: 95, 'Talent-Soft': 92, APEC: 80,
  LinkedIn: 76, WTTJ: 76, Hellowork: 72, Kelly: 70, Indeed: 68,
  'Adzuna FR': 62, JSearch: 60, 'The Muse': 45, Arbeitnow: 45,
  Remotive: 40, Jobicy: 38, Himalayas: 35
};

const NAMED_ENTITIES = {
  nbsp: ' ', quot: '"', apos: "'", lt: '<', gt: '>', amp: '&',
  mdash: '—', ndash: '–', hellip: '…', rsquo: "'", lsquo: "'",
  rdquo: '"', ldquo: '"', euro: '€', pound: '£', trade: '™',
  reg: '®', copy: '©', bull: '•', middot: '·'
};

// ---------------------------------------------------------------------------
// UTILITAIRES & DÉCODAGE HTML MULTI-PASSES
// ---------------------------------------------------------------------------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function canonicalCompanyKey(name) {
  const n = norm(name).trim();
  if (/^meent\b/.test(n)) return 'meent';
  if (/^precision\s+(?:for\s+medicine|medicine\s+group)\b/.test(n)) return 'precision-for-medicine';
  if (/^septodont\b/.test(n)) return 'septodont';
  return n;
}

function normTitlePair(t) {
  return norm(t)
    .replace(/[–—-]/g, ' ')
    .replace(/\b(?:h\s*\/\s*f|f\s*\/\s*h|h\/f\/x|f\/h\/x)\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function decodeEntities(str) {
  let s = String(str || '');
  for (let i = 0; i < 3; i++) {
    const next = s
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1')
      .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
        const code = parseInt(hex, 16);
        return code > 0 && code <= 0x10FFFF ? String.fromCodePoint(code) : ' ';
      })
      .replace(/&#(\d+);/g, (_, dec) => {
        const code = parseInt(dec, 10);
        return code > 0 && code <= 0x10FFFF ? String.fromCodePoint(code) : ' ';
      })
      .replace(/&([a-z]+);/gi, (m, name) => {
        const low = name.toLowerCase();
        return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, low) ? NAMED_ENTITIES[low] : m;
      });
    if (next === s) break;
    s = next;
  }
  return s;
}

function stripHtml(html) {
  if (!html) return '';
  return decodeEntities(html)
    .replace(/\r\n?/g, '\n')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|li|div|h[1-6]|tr)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/^\s*\d+(?:\.\d+){2,}\s*$/gm, '')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function cleanInline(str) {
  return decodeEntities(str).replace(/<[^>]*>/g, ' ').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
}

function cleanTitle(str) {
  return cleanInline(str)
    .replace(/^(?:nos\s+super\s+offres|offre\s+d['’]emploi)\s*[|•:\-]+\s*/i, '')
    .replace(/^(?:20\d{2}-[a-z0-9-]{3,12}|r[eé]f\.?\s*:?\s*[a-z0-9-]{3,14})\s*[-–:|]\s*/i, '')
    .trim();
}

function isBlacklistedUrl(url) {
  if (!url || !/^https?:\/\//i.test(url)) return true;
  const low = url.toLowerCase();
  return BLACKLIST_DOMAINS.some((d) => low.includes(d));
}

function normUrl(url) {
  try {
    const u = new URL(url);
    const keep = ['gh_jid', 'id', 'jobid', 'job_id', 'posting_id', 'jid', 'reqid'];
    const kept = [];
    for (const [k, v] of u.searchParams.entries()) {
      if (keep.includes(k.toLowerCase())) kept.push(`${k.toLowerCase()}=${v}`);
    }
    kept.sort();
    const base = (u.origin + u.pathname).replace(/\/+$/, '').toLowerCase();
    return kept.length ? `${base}?${kept.join('&')}` : base;
  } catch {
    return String(url || '').toLowerCase().trim();
  }
}

function cap(slug) {
  return String(slug || '').replace(/[._-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).trim();
}

async function fetchWithTimeout(url, opts = {}, timeoutMs = TIMEOUT_MS) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...opts,
      signal: ctrl.signal,
      headers: { 'User-Agent': 'QARAJob-Radar/2.5', ...(opts.headers || {}) }
    });
  } finally {
    clearTimeout(timer);
  }
}

async function getJson(url, opts = {}) {
  const res = await fetchWithTimeout(url, opts);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await res.json();
}

async function postJson(url, body, opts = {}) {
  const res = await fetchWithTimeout(url, {
    method: 'POST',
    body: JSON.stringify(body),
    ...opts,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(opts.headers || {}) }
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await res.json();
}

async function getText(url, opts = {}) {
  const res = await fetchWithTimeout(url, opts);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await res.text();
}

// ---------------------------------------------------------------------------
// FILTRE MÉTIER QARA v2.5
// ---------------------------------------------------------------------------
function isValidQara(title, desc, isPureHealth = false) {
  const rawTitle = cleanTitle(title);
  const rawDesc = String(desc || '').slice(0, MAX_DESC);
  const tNorm = norm(rawTitle);
  const fullNorm = `${tNorm} ${norm(rawDesc)}`;

  const healthRe = /\b(iso[\s-]*13485|iso[\s-]*14971|iso[\s-]*15189|iso[\s-]*15223|iso[\s-]*10993|iso[\s\/a-z-]*17025|2017\/745|2017\/746|eu[\s-]*mdr|ivdr|dispositifs?\s+medicau[x]?|medical\s+devices?|medtech|marquage\s+ce|ce\s+mark|organisme\s+notifie|notified\s+body|gmed|ennov|samd|iec[\s-]*62304|materiovigilance|pharmacovigilance|pmcf|psur|dhf|dmr|dhr|eudamed|prrc|pcvr|fda\b|510\s*\(?k\)?|21\s*cfr|qara|ra\/qa|qa\/ra|gmp\b|bpf\b|bpl\b|bpd\b|gxp\b|gvp\b|glp\b|gcp\b|pharma(?:ceutique|ceutical)?|biotech|sante|healthcare|life\s+sciences?|sciences?\s+de\s+la\s+vie|hopital|hospital|clinique|clinical|laboratoire|biologie\s+medicale|diagnostic|biomedical|sterilisation|biocompatibilite|haute\s+autorite\s+de\s+sante)\b/i;
  const agencyAcronymRe = /\b(ANSM|HAS|EMA)\b/;
  const hasHealth = healthRe.test(fullNorm) || agencyAcronymRe.test(`${rawTitle} ${rawDesc}`);

  const hardExcludeTitle = /\b(java|javascript|typescript|python|golang|rust|c\+\+|c#|dotnet|\.net|ruby|php|swift|kotlin|scala|react|angular|vue|node\.?js|frontend|front[\s-]*end|backend|back[\s-]*end|full[\s-]*stack|fullstack|software\s+(?:engineer|developer|architect|dev)|developpeur|developer|devops|sre|site\s+reliability|cloud\s+(?:engineer|architect)|data\s+engineer|data\s+scientist|machine\s+learning|ml\s+engineer|ai\s+engineer|qa\s+automation|test\s+automation|automation\s+qa|sdet|mobile\s+(?:engineer|developer)|ios|android|embedded\s+software|firmware|cybersecurity|soc\s+analyst|threat\s+detection|managed\s+detection|sales|account\s+executive|business\s+development|bdr|sdr|marketing|recruiter|talent\s+acquisition|human\s+resources|hr\s+business\s+partner|hrbp|\bhr\b|\brh\b|comptable|accountant|controller|finance|financial|legal\s+counsel|compliance\s+counsel|legal\s+technology|juriste|paralegal|privacy\s+compliance|data\s+privacy|ethics\s*(?:&|and|,)\s*compliance|it\s*-\s*ethics|mobility\s+and\s+compliance|security\s*&\s*compliance|member\s+experience|member\s+care|customer\s+success|customer\s+support|call\s+center|cx\s+lead|proposals?\s+manager|product\s+designer|ux|ui\s+designer|graphic\s+designer|chef\s+de\s+projet\s+it|scrum\s+master|product\s+owner|it\s+support|helpdesk|sysadmin|network\s+engineer|chantier|batiment|genie\s+civil|ferroviaire|aeronautique|automobile|nucleaire|soudage|chaudronnerie|agroalimentaire|food\s+(?:store|safety|supplements?|testing|hygiene)|hygiene\s+alimentaire|gms\b|cosmetics?|complements?\s+alimentaires?|pet\s+(?:food|nutrition)|environment(?:al)?\s+(?:testing|quality)|audit\s+methodology|haccp|linguistic|localization|translation|traducteur|game\s+qa|assurance\s+credit|aml\b|kyc\b|tax\s+compliance|anti[\s-]*fraud|anti[\s-]*corruption|privacy\s+counsel|dpo\b|infirmier|medecin\b|aide[\s-]*soignant|secretaire\s+medical|manipulateur|brancardier)\b/i;
  if (hardExcludeTitle.test(tNorm)) return false;

  const hardDivisionRe = /\b(eurofins\s+hygiene\s+alimentaire|eurofins\s+analyses\s+alimentaires|eurofins\s+environment\s+testing|eurofins\s+usa\s+food\s+testing|eurofins\s+cosmetics|division\s+alimentaire\s+france|animal\s+legal\s+defense\s+fund|pet\s+nutrition\s+care|zesty\s+paws|food\s+supplements?\s+(?:development|products?|portfolio)|relevant\s+food\s+supplements|global\s+cosmetic\s+regulations|cosmetics\s*[,\/]\s*personal\s+care|sexual\s+wellbeing|sex\s+toys?|intimate\s+accessories|personal\s+lubricants|contact\s+centre\s+or\s+member\s+support|nylon\s+recycling|decarbonising\s+the\s+textile|big\s+four\s+audit|financial\s+statements|sapin\s+ii|anti[\s-]*corruption|hcc\s+officer|foreign\s+corrupt\s+practices|payment\s+institution|acpr\b|amlo\b|mifid|basel\s+iii|crypto|blockchain|support\s+to\s+sales\s+teams\s+driving\s+new\s+opportunities|adoption\s+of\s+veeva['’]?s\s+regulatory\s+products|textile\s+testing|consumer\s+goods\s+inspection)\b/i;
  if (hardDivisionRe.test(fullNorm)) return false;

  const softHybrid = /\b(qhse|qse|hse|ehs|hygiene\s+securite|environnement|securite\s+incendie|data\s+analyst)\b/i;
  if (softHybrid.test(tNorm) && !hasHealth) return false;

  const qaraTitle = /\b(qara|ra\/qa|qa\/ra|qualite|quality|reglementaire|regulatory|metrologie|metrology|smq|qms|iso[\s-]*13485|iso[\s-]*9001|iso[\s-]*14971|iso[\s-]*15189|iso[\s-]*15223|iso[\s-]*10993|iso[\s-]*17025|mdr|ivdr|materiovigilance|pharmacovigilance|vigilance|post[\s-]*market|\bpms\b|pmcf|marquage\s+ce|ce\s+mark|affaires?\s+cliniques?|clinical\s+affairs?|affaires?\s+pharmaceutiques?|clinical\s+evaluation|evaluation\s+clinique|\bcer\b|medical\s+writer|redacteur\s+medical|documentation\s+technique|technical\s+documentation|technical\s+file|dossier\s+technique|gestion\s+des\s+risques?|risk\s+management|etiquetage|labelling|labeling|\budi\b|eudamed|\bprrc\b|\bpcvr\b|\bcmc\b|samd|iec[\s-]*62304|validation\s+(?:engineer|specialist|ingenieur|de\s+procedes?)|qualification|audit(?:eur|or)?|compliance|conformite|\bcapa\b|non[\s-]*conformite|dispositifs?\s+medicau[x]?|medical\s+device|biomedical\s+(?:quality|regulatory|compliance|safety)|(?:qualite|quality|reglementaire|regulatory|compliance|conformite)\s+biomedical[e]?|biocompatibilite|sterilisation|sterilization|gxp|gvp|gmp|bpf|bpl|bpd|glp|gcp|batch\s+release|liberation\s+de\s+lots?|document\s+control|controle\s+documentaire|controle\s+qualite|quality\s+control)\b/i;
  if (!qaraTitle.test(tNorm)) return false;

  const nonHealthSector = /\b(managed\s+detection|threat\s+hunting|siem|edr|xdr|ransomware|aml\b|kyc\b|anti[\s-]*money\s+laundering|sox\s+compliance|gdpr\s+dpo|tax\s+compliance|financial\s+audit|fintech|banking|banque|insurance\s+underwriting|batiment|btp|genie\s+civil|construction\s+site|chantier|ferroviaire|railway|aeronautique|aerospace|aviation|automobile|automotive|iatf[\s-]*16949|en[\s-]*9100|as[\s-]*9100|nucleaire|nuclear|oil\s*&\s*gas|petrole|agroalimentaire|food\s+industry|ifs\s+food|brcgs|iso[\s-]*22000|iso[\s-]*14001|iso[\s-]*45001|soudage|welding|chaudronnerie|linguistic\s+qa|localization\s+qa|call\s+center|customer\s+service\s+qa)\b/i;
  if (nonHealthSector.test(fullNorm) && !hasHealth) return false;

  if (/\bhaccp\b/i.test(fullNorm) && !/\b(iso[\s-]*13485|mdr|dispositifs?\s+medicau[x]?|medical\s+devices?|gmp|bpf|pharma)\b/i.test(fullNorm)) {
    return false;
  }

  const isGenericQa = /\b(quality\s+assurance|qa\s+engineer|qa\s+specialist|qa\s+lead|qa\s+analyst|test\s+engineer|quality\s+engineer)\b/i.test(tNorm);
  const swQa = /\b(selenium|cypress|playwright|appium|junit|testng|postman|rest\s+api|graphql|ci\/cd|jenkins|github\s+actions|sprint|jira|automated\s+tests|regression\s+testing|web\s+application|mobile\s+app|microservices|java\b|javascript|typescript)\b/i.test(fullNorm);
  if (isGenericQa && swQa && !hasHealth) return false;

  const explicitDm = /\b(qara|ra\/qa|qa\/ra|dispositifs?\s+medicau[x]?|medical\s+device|iso[\s-]*13485|iso[\s-]*14971|iso[\s-]*15189|mdr|ivdr|materiovigilance|pharmacovigilance|affaires?\s+reglementaires?|regulatory\s+affairs?|marquage\s+ce|affaires?\s+pharmaceutiques?|eudamed|\bprrc\b|\bpcvr\b|samd|iec[\s-]*62304)\b/i.test(tNorm);
  if (!isPureHealth && !explicitDm && !hasHealth) return false;
  return true;
}

// ---------------------------------------------------------------------------
// 1. CONNECTEUR : TALENT-SOFT RSS (nettoyage codes internes & villes IDF)
// ---------------------------------------------------------------------------
function formatFrenchCityNice(rawCity) {
  const c = cleanInline(rawCity).replace(/^si[eè]ge\s*-\s*/i, '');
  const cNorm = norm(c);
  if (/kremlin[\s-]*bicetre/.test(cNorm)) return 'Le Kremlin-Bicêtre (94), France';
  if (/\becouen\b/.test(cNorm)) return 'Écouen (95), France';
  if (/\bvillejuif\b/.test(cNorm)) return 'Villejuif (94), France';
  if (/\bmouvaux\b/.test(cNorm)) return 'Mouvaux (59), France';
  if (/issy[\s-]*les[\s-]*moulineaux/.test(cNorm)) return 'Issy-les-Moulineaux (92), France';
  const pretty = (c === c.toUpperCase() && c.length > 3)
    ? c.toLowerCase().replace(/(^|[\s\-'])([a-zà-ÿ])/g, (_, sep, ch) => sep + ch.toUpperCase())
    : c;
  return /\b(france|fr)\b/i.test(pretty) ? pretty : `${pretty}, France`;
}

function extractTalentSoftLocation(title, desc, defaultLoc) {
  const lieuMatch = String(desc || '').match(/(?:lieu(?:\s+de\s+travail)?|localisation)\s*:\s*([^<\n|;•]{2,56})/i);
  if (lieuMatch) {
    const city = cleanInline(lieuMatch[1]);
    if (city && !/^france$/i.test(city)) return formatFrenchCityNice(city);
  }
  const parenRe = /\(([A-ZÀ-Ÿ][A-Za-zÀ-ÿ0-9\s'\-]{2,34})\)/g;
  const ignoreRe = /^(?:h\/f|f\/h|f\/h\/x|h\/f\/x|cdi|cdd|stage|alternance|interim|\d+\s*mois|temps\s+plein|full[\s-]*time|hybride|remote)$/i;
  let pm;
  while ((pm = parenRe.exec(String(title || ''))) !== null) {
    const candidate = cleanInline(pm[1]);
    if (!ignoreRe.test(candidate) && candidate.length >= 3) return formatFrenchCityNice(candidate);
  }
  return defaultLoc || 'France';
}

async function fetchTalentSoftRss({ company, host, defaultLoc, isPureHealth = false }) {
  const urls = [
    `https://${host}/handlers/offerRss.ashx?LCID=1036`,
    `https://${host}/handlers/offerRss.ashx`
  ];
  let xml = '';
  let lastErr = null;
  for (const u of urls) {
    try {
      const txt = await getText(u, { headers: { Accept: 'application/rss+xml, application/xml, text/xml, */*' } });
      if (/<item\b/i.test(txt) || /<channel\b/i.test(txt)) {
        xml = txt;
        break;
      }
      lastErr = new Error('Flux non-RSS');
    } catch (e) {
      lastErr = e;
    }
  }
  if (!xml) throw lastErr || new Error('RSS Talent-Soft inaccessible');

  const items = [];
  const itemRe = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let m;
  while ((m = itemRe.exec(xml)) !== null) {
    const block = m[1];
    const rawTag = (tag) => {
      const r = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
      return r ? r[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim() : '';
    };
    const title = cleanTitle(rawTag('title'));
    const link = decodeEntities(rawTag('link')).trim();
    const pubDate = rawTag('pubDate') || rawTag('dc:date') || rawTag('a10:updated') || '';
    const cats = [...block.matchAll(/<category[^>]*>([\s\S]*?)<\/category>/gi)]
      .map((c) => cleanInline(c[1]))
      .filter(Boolean)
      .join(' • ');
    const descRaw = stripHtml(rawTag('description'));
    const fullDesc = cats ? `${cats}\n${descRaw}` : descRaw;
    const location = extractTalentSoftLocation(title, descRaw, defaultLoc);

    items.push({
      sourceLabel: 'Talent-Soft',
      isPureHealth,
      title,
      company,
      url: link,
      location,
      date: pubDate || null,
      description: fullDesc
    });
  }
  return items;
}

// ---------------------------------------------------------------------------
// 2. ATS BLOQUÉS PAR CORS (Workable v3/v2, Teamtailor, Breezy, Personio, Pinpoint)
// ---------------------------------------------------------------------------
function parseTeamtailorRss(xml, fallbackCompany, isPureHealth = true) {
  const items = [];
  const itemRe = /<item>([\s\S]*?)<\/item>/gi;
  let m;
  while ((m = itemRe.exec(xml)) !== null) {
    const block = m[1];
    const rawTag = (tag) => {
      const r = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
      return r ? r[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim() : '';
    };
    const title = cleanTitle(rawTag('title'));
    const link = rawTag('link');
    const pubDate = rawTag('pubDate');
    const description = stripHtml(rawTag('description'));
    const company = cleanInline(rawTag('company_name')) || fallbackCompany;
    const remoteRaw = norm(rawTag('remoteStatus'));
    const explicitWorkMode = /fully|remote/.test(remoteRaw) && !/none|no/.test(remoteRaw)
      ? 'remote'
      : (/hybrid/.test(remoteRaw) ? 'hybrid' : (/onsite|none/.test(remoteRaw) ? 'onsite' : ''));

    const locs = [];
    const locRe = /<tt:location\b[^>]*>([\s\S]*?)<\/tt:location>/gi;
    let lm;
    while ((lm = locRe.exec(block)) !== null) {
      const lb = lm[1];
      const getL = (t) => cleanInline(lb.match(new RegExp(`<tt:${t}[^>]*>([\\s\\S]*?)<\\/tt:${t}>`, 'i'))?.[1] || '');
      const parts = [getL('city'), getL('country')].filter(Boolean);
      const label = parts.length ? parts.join(', ') : getL('name');
      if (label && !locs.includes(label)) locs.push(label);
    }

    items.push({
      sourceLabel: 'Teamtailor',
      isPureHealth,
      title,
      company,
      url: link,
      location: locs.join(' / ') || 'Europe',
      date: pubDate,
      description,
      explicitWorkMode
    });
  }
  return items;
}

async function fetchWorkable(slug) {
  const companyLabel = cap(slug).replace(/\s+1$/, '');
  const mapWorkplace = (wp, isRem) => {
    const w = norm(wp);
    if (w === 'remote') return 'remote';
    if (w === 'hybrid') return 'hybrid';
    if (w === 'on_site' || w === 'onsite') return 'onsite';
    return isRem ? 'remote' : '';
  };

  try {
    const allResults = [];
    let token = undefined;
    for (let page = 0; page < 5; page++) {
      const payload = { query: '', location: [], department: [], worktype: [], remote: [] };
      if (token) payload.token = token;
      const d = await postJson(`https://apply.workable.com/api/v3/accounts/${encodeURIComponent(slug)}/jobs`, payload);
      const rows = Array.isArray(d.results) ? d.results : [];
      allResults.push(...rows);
      if (!d.nextPage || rows.length === 0) break;
      token = d.nextPage;
      await sleep(120);
    }

    const out = [];
    let detailedCount = 0;
    for (const j of allResults) {
      const title = cleanTitle(j.title);
      const dept = Array.isArray(j.department) ? j.department.join(' ') : String(j.department || '');
      if (!isValidQara(title, `${title} ${dept}`, true)) continue;

      const locObj = j.location || (Array.isArray(j.locations) ? j.locations[0] : null) || {};
      let loc = [locObj.city, locObj.region, locObj.countryName || locObj.country].filter(Boolean).join(', ');
      if (!loc) loc = j.remote ? 'Remote' : 'France';

      let desc = stripHtml(`${title} ${dept} ${loc}`);
      let explicitContract = '';
      if (j.shortcode && detailedCount < 25) {
        try {
          const det = await getJson(`https://apply.workable.com/api/v2/accounts/${encodeURIComponent(slug)}/jobs/${encodeURIComponent(j.shortcode)}`);
          desc = stripHtml([det.description, det.requirements, det.benefits].filter(Boolean).join('\n\n')) || desc;
          explicitContract = det.type || '';
          detailedCount++;
          await sleep(90);
        } catch {}
      }

      const jobUrl = j.shortcode
        ? `https://apply.workable.com/${encodeURIComponent(slug)}/j/${j.shortcode}/`
        : (j.url || '');

      out.push({
        sourceLabel: 'Workable',
        isPureHealth: true,
        title,
        company: companyLabel,
        url: jobUrl,
        location: cleanInline(loc),
        date: j.published || j.published_on || null,
        description: desc,
        explicitWorkMode: mapWorkplace(j.workplace, Boolean(j.remote)),
        explicitContract
      });
    }
    return out;
  } catch {
    const d = await getJson(`https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(slug)}`);
    return (d.jobs || []).map((j) => ({
      sourceLabel: 'Workable', isPureHealth: true,
      title: cleanTitle(j.title), company: cleanInline(d.name || companyLabel), url: j.url,
      location: [j.city, j.country].filter(Boolean).join(', ') || (j.telecommuting ? 'Remote' : ''),
      date: j.published_on, description: stripHtml(`${j.title} ${j.department || ''}`),
      explicitWorkMode: j.telecommuting ? 'remote' : ''
    }));
  }
}

async function fetchTeamtailor({ company, url, fallbackUrl, isPureHealth = true }) {
  try {
    const xml = await getText(url);
    return parseTeamtailorRss(xml, company, isPureHealth);
  } catch (err) {
    if (!fallbackUrl) throw err;
    const xml = await getText(fallbackUrl);
    return parseTeamtailorRss(xml, company, isPureHealth);
  }
}

async function fetchBreezy(slug) {
  const list = await getJson(`https://${encodeURIComponent(slug)}.breezy.hr/json`);
  return (Array.isArray(list) ? list : []).map((j) => ({
    sourceLabel: 'Breezy HR', isPureHealth: true,
    title: cleanTitle(j.name), company: cleanInline(j.company?.name || cap(slug)), url: j.url,
    location: cleanInline(j.location?.name || 'France'), date: j.published_date,
    description: stripHtml(`${j.name} ${j.department || ''} ${j.description || ''}`),
    explicitWorkMode: j.location?.is_remote ? 'remote' : ''
  }));
}

async function fetchPersonio(slug) {
  const xml = await getText(`https://${encodeURIComponent(slug)}.jobs.personio.de/xml?language=en`);
  const jobs = [];
  const re = /<position>([\s\S]*?)<\/position>/gi;
  let m;
  while ((m = re.exec(xml)) !== null) {
    const b = m[1];
    const get = (t) => cleanInline(b.match(new RegExp(`<${t}>([\\s\\S]*?)<\\/${t}>`, 'i'))?.[1] || '');
    const id = get('id');
    jobs.push({
      sourceLabel: 'Personio', isPureHealth: true,
      title: cleanTitle(get('name')), company: cap(slug),
      url: `https://${slug}.jobs.personio.de/job/${id}`,
      location: get('office') || 'Europe', date: get('createdAt'),
      description: stripHtml(b.match(/<jobDescriptions>([\s\S]*?)<\/jobDescriptions>/i)?.[1] || '')
    });
  }
  return jobs;
}

async function fetchPinpoint(slug) {
  const d = await getJson(`https://${encodeURIComponent(slug)}.pinpointhq.com/postings.json`);
  return (d.data || []).map((j) => ({
    sourceLabel: 'Pinpoint', isPureHealth: true,
    title: cleanTitle(j.title), company: cap(slug), url: j.url,
    location: cleanInline(j.location?.name || (j.workplace_type === 'remote' ? 'Remote' : 'Europe')),
    date: j.deadline_at || j.created_at,
    description: stripHtml(j.description || ''),
    explicitWorkMode: j.workplace_type || ''
  }));
}

// ---------------------------------------------------------------------------
// 3. ATS DIRECTS (SmartRecruiters + détail, Ashby, Greenhouse, Recruitee)
// ---------------------------------------------------------------------------
async function fetchSmartRecruiters(slug) {
  const isPureHealth = !GENERALIST_SLUGS.has(slug.toLowerCase());
  const queries = ['qualite', 'quality', 'regulatory', 'reglementaire', 'qara', 'vigilance'];
  const seen = new Set();
  const list = [];
  for (const q of queries) {
    try {
      const d = await getJson(`https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(slug)}/postings?limit=100&q=${encodeURIComponent(q)}`);
      for (const j of d.content || []) {
        if (!seen.has(j.id)) { seen.add(j.id); list.push(j); }
      }
    } catch {}
    await sleep(120);
  }
  const results = [];
  for (const j of list) {
    const loc = [j.location?.city, j.location?.region, j.location?.country].filter(Boolean).join(', ');
    if (!isValidQara(j.name, `${j.name} ${j.department?.label || ''}`, isPureHealth)) continue;
    let desc = `${j.name} ${j.department?.label || ''} ${loc}`;
    let sal = '';
    try {
      const det = await getJson(`https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(slug)}/postings/${encodeURIComponent(j.id)}`);
      const s = det.jobAd?.sections || {};
      desc = [s.companyDescription?.text, s.jobDescription?.text, s.qualifications?.text, s.additionalInformation?.text]
        .filter(Boolean).join('\n\n');
      if (det.compensation?.min || det.compensation?.max) {
        sal = `${det.compensation.min || ''}-${det.compensation.max || ''} ${det.compensation.currency || 'EUR'}`.trim();
      }
      await sleep(90);
    } catch {}
    results.push({
      sourceLabel: 'SmartRecruiters', isPureHealth,
      title: cleanTitle(j.name), company: cleanInline(j.company?.name || cap(slug)),
      url: `https://jobs.smartrecruiters.com/${encodeURIComponent(slug)}/${j.id}`,
      location: j.location?.remote ? `Remote (${loc || 'France'})` : (loc || 'France'),
      date: j.releasedDate, description: stripHtml(desc), salary: sal,
      explicitWorkMode: j.location?.remote ? 'remote' : (j.location?.hybrid ? 'hybrid' : ''),
      explicitContract: j.typeOfEmployment?.label || ''
    });
  }
  return results;
}

async function fetchAshby(slug) {
  const isPureHealth = !GENERALIST_SLUGS.has(slug.toLowerCase());
  const d = await getJson(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(slug)}`);
  return (d.jobs || []).map((j) => ({
    sourceLabel: 'Ashby', isPureHealth,
    title: cleanTitle(j.title), company: cap(slug), url: j.jobUrl,
    location: cleanInline(j.location || (j.isRemote ? 'Full Remote' : '')),
    date: j.publishedAt, description: stripHtml(j.descriptionPlain || j.descriptionHtml || ''),
    salary: j.compensation?.compensationTierSummary || '',
    explicitWorkMode: j.workplaceType || (j.isRemote ? 'remote' : ''),
    explicitContract: j.employmentType || ''
  }));
}

async function fetchGreenhouse(slug) {
  const d = await getJson(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(slug)}/jobs?content=true`);
  return (d.jobs || []).map((j) => ({
    sourceLabel: 'Greenhouse', isPureHealth: true,
    title: cleanTitle(j.title), company: slug === 'pfm' ? 'Precision for Medicine' : cap(slug), url: j.absolute_url,
    location: cleanInline(j.location?.name || ''), date: j.first_published || j.updated_at,
    updatedAt: j.updated_at || null, description: stripHtml(j.content || '')
  }));
}

async function fetchRecruitee(slug) {
  const isPureHealth = !GENERALIST_SLUGS.has(slug.toLowerCase());
  const d = await getJson(`https://${encodeURIComponent(slug)}.recruitee.com/api/offers/`);
  return (d.offers || []).map((j) => ({
    sourceLabel: 'Recruitee', isPureHealth,
    title: cleanTitle(j.title), company: cleanInline(j.company_name || cap(slug)), url: j.careers_url,
    location: cleanInline(j.location || (j.remote ? 'Full Remote' : '')),
    date: j.published_at || j.created_at,
    description: stripHtml(`${j.description || ''} ${j.requirements || ''}`),
    explicitWorkMode: j.remote ? 'remote' : (j.hybrid ? 'hybrid' : '')
  }));
}

// ---------------------------------------------------------------------------
// 4. APIS PUBLIQUES + ADZUNA / JSEARCH v2 (QUOTA-SAFE)
// ---------------------------------------------------------------------------
async function fetchTheMuse() {
  const urls = [
    'https://www.themuse.com/api/public/jobs?category=Healthcare&location=Paris%2C%20France&page=1',
    'https://www.themuse.com/api/public/jobs?category=Science%20and%20Engineering&location=Paris%2C%20France&page=1',
    'https://www.themuse.com/api/public/jobs?category=Healthcare&location=Flexible%20%2F%20Remote&page=1'
  ];
  const out = [];
  for (const u of urls) {
    try {
      const d = await getJson(u);
      for (const j of d.results || []) {
        const loc = (j.locations || []).map((l) => l.name).join(', ');
        out.push({
          sourceLabel: 'The Muse', isPureHealth: false,
          title: cleanTitle(j.name), company: cleanInline(j.company?.name || 'Entreprise'),
          url: j.refs?.landing_page, location: cleanInline(loc || 'Remote'),
          date: j.publication_date, description: stripHtml(j.contents || ''),
          explicitWorkMode: /remote|flexible/i.test(loc) ? 'remote' : ''
        });
      }
      await sleep(160);
    } catch {}
  }
  return out;
}

function enrichArbeitnowLocation(loc, url, desc) {
  const base = cleanInline(loc || 'Europe');
  const lNorm = norm(base);
  const dNorm = norm(String(desc || '').slice(0, 4000));
  if (/arbeitnow\.co\.uk/i.test(url) && !/\b(uk|united\s+kingdom|england|scotland|wales|london)\b/.test(lNorm)) {
    return `${base}, UK`;
  }
  if (/arbeitnow\.nl/i.test(url) && lNorm === 'europe' && /\bnetherlands[\s-]*based\b/.test(dNorm)) {
    return 'Netherlands (Remote EU)';
  }
  return base;
}

async function fetchArbeitnow() {
  const out = [];
  for (const p of [1, 2, 3]) {
    try {
      const d = await getJson(`https://www.arbeitnow.com/api/job-board-api?page=${p}`);
      for (const j of d.data || []) {
        const desc = stripHtml(`${j.description || ''} ${(j.tags || []).join(' ')}`);
        out.push({
          sourceLabel: 'Arbeitnow', isPureHealth: false,
          title: cleanTitle(j.title), company: cleanInline(j.company_name), url: j.url,
          location: enrichArbeitnowLocation(j.location || (j.remote ? 'Remote Europe' : 'Europe'), j.url || '', desc),
          date: j.created_at ? new Date(j.created_at * 1000).toISOString() : null,
          description: desc,
          explicitWorkMode: j.remote ? 'remote' : ''
        });
      }
      await sleep(180);
    } catch {}
  }
  return out;
}

async function fetchRemotive() {
  const d = await getJson('https://remotive.com/api/remote-jobs?search=regulatory');
  return (d.jobs || []).map((j) => ({
    sourceLabel: 'Remotive', isPureHealth: false,
    title: cleanTitle(j.title), company: cleanInline(j.company_name), url: j.url,
    location: cleanInline(j.candidate_required_location || 'Remote'),
    date: j.publication_date, description: stripHtml(j.description || ''),
    salary: j.salary || '', explicitWorkMode: 'remote'
  }));
}

async function fetchJobicy() {
  const d = await getJson('https://jobicy.com/api/v2/remote-jobs?count=50&tag=quality');
  return (d.jobs || []).map((j) => ({
    sourceLabel: 'Jobicy', isPureHealth: false,
    title: cleanTitle(j.jobTitle), company: cleanInline(j.companyName), url: j.url,
    location: cleanInline(j.jobGeo || 'Remote'), date: j.pubDate,
    description: stripHtml(j.jobExcerpt || ''),
    salary: (j.annualSalaryMin || j.annualSalaryMax) ? `${j.annualSalaryMin || ''}-${j.annualSalaryMax || ''} ${j.salaryCurrency || ''}`.trim() : '',
    explicitWorkMode: 'remote'
  }));
}

async function fetchHimalayas() {
  const d = await getJson('https://himalayas.app/jobs/api/search?q=regulatory%20affairs&sort=recent');
  return (d.jobs || []).map((j) => ({
    sourceLabel: 'Himalayas', isPureHealth: false,
    title: cleanTitle(j.title), company: cleanInline(j.companyName), url: j.applicationLink || j.guid,
    location: Array.isArray(j.locationRestrictions) && j.locationRestrictions.length
      ? `Remote (${j.locationRestrictions.join(', ')})` : 'Remote Worldwide',
    date: j.pubDate ? new Date(j.pubDate * 1000).toISOString() : null,
    description: stripHtml(`${j.excerpt || ''} ${j.description || ''}`),
    salary: (j.minSalary || j.maxSalary) ? `${j.minSalary || ''}-${j.maxSalary || ''} ${j.currency || ''}`.trim() : '',
    explicitWorkMode: 'remote'
  }));
}

async function fetchAdzunaOptional() {
  const appId = process.env.ADZUNA_APP_ID;
  const appKey = process.env.ADZUNA_APP_KEY;
  if (!appId || !appKey) return { skipped: true, items: [] };
  const queries = [
    'affaires reglementaires dispositifs medicaux',
    'QARA ISO 13485',
    'ingenieur qualite dispositifs medicaux'
  ];
  const out = [];
  for (const q of queries) {
    try {
      const d = await getJson(
        `https://api.adzuna.com/v1/api/jobs/fr/search/1?app_id=${encodeURIComponent(appId)}&app_key=${encodeURIComponent(appKey)}&results_per_page=30&what=${encodeURIComponent(q)}&sort_by=date&content-type=application/json`
      );
      for (const j of d.results || []) {
        out.push({
          sourceLabel: 'Adzuna FR', isPureHealth: false,
          title: cleanTitle(j.title), company: cleanInline(j.company?.display_name || 'Entreprise FR'),
          url: j.redirect_url, location: cleanInline(j.location?.display_name || 'France'),
          date: j.created, description: stripHtml(j.description || ''),
          salary: j.salary_min || j.salary_max ? `${Math.round(j.salary_min || j.salary_max)}-${Math.round(j.salary_max || j.salary_min)} €` : '',
          explicitContract: j.contract_type || ''
        });
      }
    } catch {}
  }
  return { skipped: false, items: out };
}

async function loadPreviousJSearchJobs() {
  try {
    const content = await readFile(join('docs', 'jobs.json'), 'utf8');
    const parsed = JSON.parse(content);
    const list = Array.isArray(parsed?.jobs) ? parsed.jobs : [];
    const cutoff = Date.now() - JSEARCH_CACHE_MAX_AGE_MS;
    return list.filter((j) => {
      if (!j || !j.fromJSearch || !j.url || isBlacklistedUrl(j.url)) return false;
      const ts = Date.parse(j.date || j.cachedAt || '');
      return !Number.isNaN(ts) && ts >= cutoff;
    });
  } catch {
    return [];
  }
}

async function fetchJSearchOptional() {
  const key = process.env.RAPIDAPI_KEY;
  if (!key) return { skipped: true, items: [] };

  const preserved = await loadPreviousJSearchJobs();
  const runSlot = Math.floor(Date.now() / (3 * 3600 * 1000));
  const queryIndex = runSlot % JSEARCH_QUERIES.length;
  const query = JSEARCH_QUERIES[queryIndex];
  console.log(`[JSearch v2] Requête ${queryIndex + 1}/${JSEARCH_QUERIES.length} : ${query}`);

  const merged = new Map();
  for (const prev of preserved) merged.set(normUrl(prev.url), prev);

  try {
    const d = await getJson(
      `https://jsearch.p.rapidapi.com/search-v2?query=${encodeURIComponent(query)}&country=fr&date_posted=week`,
      { headers: { 'x-rapidapi-key': key, 'x-rapidapi-host': 'jsearch.p.rapidapi.com' } }
    );
    const rows = Array.isArray(d?.data?.jobs) ? d.data.jobs : (Array.isArray(d?.data) ? d.data : []);
    const nowIso = new Date().toISOString();

    for (const j of rows) {
      const jobUrl = j.job_apply_link || j.apply_link || j.job_google_link || j.apply_options?.[0]?.apply_link;
      if (!jobUrl || isBlacklistedUrl(jobUrl)) continue;
      const pub = j.job_publisher || j.publisher || j.apply_options?.[0]?.publisher || 'JSearch';
      const label = /apec/i.test(pub) ? 'APEC'
        : (/linkedin/i.test(pub) ? 'LinkedIn'
          : (/indeed/i.test(pub) ? 'Indeed'
            : (/welcome/i.test(pub) ? 'WTTJ'
              : (/hellowork/i.test(pub) ? 'Hellowork'
                : (/kelly/i.test(pub) ? 'Kelly' : 'JSearch')))));

      merged.set(normUrl(jobUrl), {
        sourceLabel: label,
        isPureHealth: false,
        fromJSearch: true,
        cachedAt: nowIso,
        title: cleanTitle(j.job_title || j.title),
        company: cleanInline(j.employer_name || j.company_name || 'Entreprise'),
        url: jobUrl,
        location: cleanInline([j.job_city, j.job_state, j.job_country].filter(Boolean).join(', ') || j.job_location || 'France'),
        date: j.job_posted_at_datetime_utc || j.posted_at || nowIso,
        description: stripHtml(j.job_description || j.description || ''),
        salary: (j.job_min_salary || j.job_max_salary)
          ? `${j.job_min_salary || ''}-${j.job_max_salary || ''} ${j.job_salary_currency || 'EUR'}`.trim()
          : '',
        explicitWorkMode: (j.job_is_remote || j.is_remote) ? 'remote' : '',
        explicitContract: j.job_employment_type || ''
      });
    }

    return { skipped: false, items: Array.from(merged.values()) };
  } catch (e) {
    const msg = String(e.message || 'err');
    const reason = /429/.test(msg)
      ? 'HTTP 429 (quota 200/mois)'
      : (/403/.test(msg) ? 'HTTP 403 (non abonné)' : msg.slice(0, 32));
    console.warn(`[WARN] JSearch FR : ${reason} (cache conservé : ${preserved.length} offre(s))`);
    return { skipped: false, items: Array.from(merged.values()), error: reason };
  }
}

// ---------------------------------------------------------------------------
// 5. ORCHESTRATION, GÉOLOCALISATION FR, DÉDUPLICATION & EXPORT docs/jobs.json
// ---------------------------------------------------------------------------
const isFrLoc = (loc) => /\b(france|fr|paris|lyon|bordeaux|martillac|idf|nantes|strasbourg|entzheim|agen|dijon|annecy|marseille|toulouse|clermont|lille|mouvaux|rennes|nice|saint-maur|saint-mande|saint-romain-de-popey|charenton|nogent|valmondois|ecouen|villejuif|kremlin|creteil|clichy|colombes|boulogne|issy|gidy|castres|94\d{3}|92\d{3}|91\d{3}|95\d{3}|75\d{3}|69\d{3}|59\d{3}|67\d{3})\b/i.test(norm(loc || ''));

function extractExplicitCityMeta(title, desc) {
  const re = /(?:poste\s+(?:est\s+)?bas[eé][e]?|bas[eé][e]?|based\s+in)\s+(?:[aà]\s+)?([A-ZÀ-Ÿa-zà-ÿ][A-ZÀ-Ÿa-zà-ÿ'\s-]{2,26})(?=\s*[,;().\n]|$)/i;
  const stop = new Set(['france', 'europe', 'paris region', 'ile de france', 'idf', 'remote', 'full', 'part', 'the']);
  const pick = (text) => {
    const m = String(text || '').match(re);
    if (!m) return null;
    const rawDisplay = m[1].trim().replace(/\s+/g, ' ');
    const cityNorm = norm(rawDisplay).replace(/\b(le|la|les|sur|en|au|aux|de|du|des)\b/g, ' ').replace(/\s+/g, ' ').trim();
    if (cityNorm.length < 3 || stop.has(cityNorm)) return null;
    return { key: cityNorm.split(' ')[0], display: rawDisplay };
  };
  return pick(title) || pick(String(desc || '').slice(0, 600));
}

function enrichGenericFrenchLocation(company, location, description) {
  const loc = cleanInline(location);
  const locLow = norm(loc);
  if (locLow !== 'france' && locLow !== 'fr') return loc;

  const compLow = norm(company);
  const dSample = String(description || '').slice(0, 2600);
  const dNorm = norm(dSample);

  if (/\bseptodont\b/.test(compLow)) return 'Saint-Maur-des-Fossés (94), France';
  if (/\bprevor\b/.test(compLow)) return 'Valmondois (95), France';
  if (/\bcorwave\b/.test(compLow)) return 'Clichy (92), France';
  if (/\bexcelya\b/.test(compLow)) return 'Boulogne-Billancourt (92), France';
  if (/\brobeaute\b/.test(compLow)) return 'Paris, France';
  if (/\bdamae\s+medical\b/.test(compLow)) return 'Paris, France';
  if (/\bvygon\b/.test(compLow)) return 'Écouen (95), France';
  if (/\braffin\s+medical\b/.test(compLow) || /\braffin\s+medical\b/.test(dNorm)) {
    return 'Saint-Romain-de-Popey (69), France';
  }

  if (/\bile[\s-]*de[\s-]*france\s+ouest\s*\(\s*92\s*\)/.test(dNorm)) {
    return /\brennes\s*\(\s*35\s*\)/.test(dNorm) ? 'Île-de-France (92) / Rennes (35), FR' : 'Île-de-France (92), FR';
  }
  const deptMatch = dSample.match(/d[eé]partement\s+(?:des|du|de\s+la|de\s+l['’])\s*([A-ZÀ-Ÿ][A-Za-zÀ-ÿ\s-]{2,28})(?=\s*(?:pour|[,.;\n)]|$))/);
  if (deptMatch) return `${deptMatch[1].trim()}, France`;

  const baseMatch = dSample.match(/(?:poste\s+(?:est\s+)?bas[eé][e]?|bas[eé][e]?)\s+[aà]\s+([A-ZÀ-Ÿ][A-Za-zÀ-ÿ'\s-]{2,26})(?=\s*(?:intramuros|pour|avec|[,.;\n()]|$))/i);
  const baseBad = /\b(france|europe|distance|etranger|domicile|teletravail)\b/i;
  if (baseMatch && !baseBad.test(norm(baseMatch[1]))) return `${baseMatch[1].trim()}, France`;

  return loc;
}

async function main() {
  const raw = [];
  const sourceHealth = {};

  const safeRun = async (label, fn) => {
    try {
      const res = await fn();
      if (res && !Array.isArray(res) && res.skipped) {
        sourceHealth[label] = { status: 'skipped', count: 0 };
        return;
      }
      const items = Array.isArray(res) ? res : (res?.items || []);
      const validCount = items.filter((j) => j && !isBlacklistedUrl(j.url) && isValidQara(j.title, j.description, Boolean(j.isPureHealth))).length;
      if (res && !Array.isArray(res) && res.error) {
        sourceHealth[label] = { status: 'error', count: validCount, reason: String(res.error).slice(0, 40) };
      } else {
        sourceHealth[label] = { status: 'ok', count: validCount };
      }
      if (items.length) raw.push(...items);
    } catch (e) {
      sourceHealth[label] = { status: 'error', count: 0, reason: String(e.message || 'err').slice(0, 32) };
      console.warn(`[WARN] ${label}: ${e.message}`);
    }
  };

  await safeRun('Adzuna FR', fetchAdzunaOptional);
  await safeRun('JSearch FR', fetchJSearchOptional);
  await safeRun('The Muse', fetchTheMuse);
  await safeRun('Arbeitnow', fetchArbeitnow);
  await safeRun('Remotive', fetchRemotive);
  await safeRun('Jobicy', fetchJobicy);
  await safeRun('Himalayas', fetchHimalayas);

  for (const s of SMARTRECRUITERS) await safeRun(`SR:${s}`, () => fetchSmartRecruiters(s));
  for (const s of ASHBY) await safeRun(`Ashby:${s}`, () => fetchAshby(s));
  for (const s of GREENHOUSE) await safeRun(`GH:${s}`, () => fetchGreenhouse(s));
  for (const s of RECRUITEE) await safeRun(`Rec:${s}`, () => fetchRecruitee(s));
  for (const s of WORKABLE) await safeRun(`Wk:${s}`, () => fetchWorkable(s));
  for (const t of TEAMTAILOR_RSS) await safeRun(`TT:${t.company}`, () => fetchTeamtailor(t));
  for (const ts of TALENTSOFT_RSS) await safeRun(`TS:${ts.company}`, () => fetchTalentSoftRss(ts));
  for (const s of BREEZY) await safeRun(`Br:${s}`, () => fetchBreezy(s));
  for (const s of PERSONIO) await safeRun(`Pe:${s}`, () => fetchPersonio(s));
  for (const s of PINPOINT) await safeRun(`Pi:${s}`, () => fetchPinpoint(s));

  const valid = raw
    .filter((j) => j && !isBlacklistedUrl(j.url) && isValidQara(j.title, j.description, Boolean(j.isPureHealth)))
    .map((j) => {
      const cleanedDesc = stripHtml(j.description || '').slice(0, MAX_DESC);
      const cleanedComp = cleanInline(j.company);
      return {
        ...j,
        title: cleanTitle(j.title),
        company: cleanedComp,
        location: enrichGenericFrenchLocation(cleanedComp, j.location, cleanedDesc),
        description: cleanedDesc
      };
    });

  const byUrl = new Map();
  const byPair = new Map();

  const pickWinner = (a, b) => {
    const pA = SOURCE_PRIORITY[a.sourceLabel] ?? 50;
    const pB = SOURCE_PRIORITY[b.sourceLabel] ?? 50;
    if (pB !== pA) return pB > pA ? b : a;
    const meta = extractExplicitCityMeta(a.title, a.description) || extractExplicitCityMeta(b.title, b.description);
    if (meta) {
      const aHit = norm(a.location).includes(meta.key);
      const bHit = norm(b.location).includes(meta.key);
      if (aHit !== bHit) return bHit ? b : a;
    }
    if (isFrLoc(b.location) !== isFrLoc(a.location)) return isFrLoc(b.location) ? b : a;
    return (b.description?.length || 0) > (a.description?.length || 0) ? b : a;
  };

  for (const job of valid) {
    const u = normUrl(job.url);
    if (byUrl.has(u)) {
      byUrl.set(u, pickWinner(byUrl.get(u), job));
      continue;
    }
    const pair = `${canonicalCompanyKey(job.company)}::${normTitlePair(job.title)}`;
    if (byPair.has(pair)) {
      const prev = byPair.get(pair);
      const winner = pickWinner(prev, job);
      const loser = winner === prev ? job : prev;
      const cities = new Set(prev._cities || []);
      const loserCity = String(loser.location || '').replace(/\(\+\d+\s+ville[s]?\)/i, '').split(',')[0].trim();
      if (loserCity && !norm(winner.location).includes(norm(loserCity))) cities.add(loserCity);
      winner._cities = Array.from(cities).filter((c) => !norm(winner.location).includes(norm(c)));
      if (winner !== prev) {
        byUrl.delete(normUrl(prev.url));
        byUrl.set(u, winner);
        byPair.set(pair, winner);
      }
      continue;
    }
    job._cities = [];
    byUrl.set(u, job);
    byPair.set(pair, job);
  }

  const jobs = Array.from(byUrl.values())
    .map((j) => {
      const extra = j._cities || [];
      const out = { ...j };
      delete out._cities;

      const titleCity = extractExplicitCityMeta(out.title, '');
      if (titleCity && !norm(out.location).includes(titleCity.key)) {
        const dNorm = norm(String(out.description || '').slice(0, 1200));
        const suffix = (isFrLoc(out.location) || /poste\s+bas[eé]/i.test(out.title)) ? ', France' : '';
        out.location = (titleCity.key === 'bordeaux' && dNorm.includes('martillac'))
          ? 'Bordeaux (Martillac), France'
          : `${titleCity.display}${suffix}`;
      }

      const cleanExtra = extra.filter((c) => !norm(out.location).includes(norm(c)));
      if (cleanExtra.length > 0 && !/\(\+\d+\s+ville/i.test(out.location)) {
        out.location = `${out.location} (+${cleanExtra.length} ville${cleanExtra.length > 1 ? 's' : ''})`;
      }
      return out;
    })
    .sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));

  const stats = jobs.reduce((acc, j) => {
    acc[j.sourceLabel] = (acc[j.sourceLabel] || 0) + 1;
    return acc;
  }, {});

  await mkdir('docs', { recursive: true });
  const payload = {
    generatedAt: new Date().toISOString(),
    count: jobs.length,
    stats,
    sourceHealth,
    jobs
  };
  await writeFile(join('docs', 'jobs.json'), JSON.stringify(payload, null, 2), 'utf8');
  console.log(`✅ docs/jobs.json généré : ${jobs.length} offres QARA propres`, stats);
}

main().catch((err) => { console.error(err); process.exit(1); });
