import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const TIMEOUT_MS = 15000;
const MAX_DESC = 6000;

// ---------------------------------------------------------------------------
// LISTE DES ENTREPRISES & ATS
// ---------------------------------------------------------------------------
const SMARTRECRUITERS = [
  'Eurofins', 'Nemera', 'AdvancedMedicalSolutions1', 'URGO1',
  'Santen', 'Ergomed', 'EVERSANA1', 'Lonza', 'FusionConsulting',
  'PhoenixOCP', 'Vetoquinol', 'AbbVie', 'ABL2',
  'GroupeHospitalierParisSaintJoseph', 'ALTEN', 'SGS'
];

const ASHBY = [
  'Resilience Care', 'scarlet', 'flinn', 'rematiq-gmbh',
  'tandem-health', 'neko-health', 'doctolib',
  'lifen', 'nabla', 'sunday-natural', 'cognito-therapeutics'
];

const GREENHOUSE_US = [
  'ketryx', 'heartflowinc', 'pulsebiosciences', 'natera',
  'iovancebiotherapeutics', 'veracyte', 'telixus',
  'inspiremedicalsystemsinc', 'lightforceorthodontics', 'personalisinc',
  'mirumpharmaceuticals', 'alnylampharmaceuticals', 'anteristech', 'kailera'
];

const GREENHOUSE_EU = ['ogt', 'aoporphanpharmaceuticalsgmbh', 'clinchoice', 'syntetica'];
const RECRUITEE = ['juvisepharmaceuticals', 'mediantechnologies', 'rhpartners'];

// ATS bloqués par CORS côté navigateur (débloqués par GitHub Actions !)
const WORKABLE = ['withings'];
const TEAMTAILOR_RSS = [
  { company: 'Ividata Life Sciences', url: 'https://ividata.teamtailor.com/jobs.rss' },
  { company: 'Implicity', url: 'https://implicity.teamtailor.com/jobs.rss' },
  { company: 'PolyPeptide', url: 'https://careers.polypeptide.com/jobs.rss' }
];
const BREEZY = ['upsa'];
const PERSONIO = ['floy', 'vivira'];
const PINPOINT = ['advitaortho'];

// Rotation JSearch : 1 seule requête par run (6 runs/jour = max 186 req/mois < 200)
const JSEARCH_QUERIES = [
  'affaires reglementaires dispositifs medicaux France',
  'QARA ISO 13485 qualite France',
  'ingenieur qualite sante materiovigilance France'
];
const JSEARCH_CACHE_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

const GENERALIST_SLUGS = new Set([
  'alten', 'sgs', 'rhpartners', 'fusionconsulting', 'doctolib', 'sunday-natural'
]);

const SOURCE_PRIORITY = {
  SmartRecruiters: 100, Ashby: 100, Greenhouse: 100, 'Greenhouse EU': 100,
  Recruitee: 100, Workable: 95, Teamtailor: 95, 'Breezy HR': 95,
  Personio: 95, Pinpoint: 95, 'France Travail': 88, APEC: 80,
  LinkedIn: 76, WTTJ: 76, Hellowork: 72, Kelly: 70, Indeed: 68,
  'Adzuna FR': 62, JSearch: 60, 'The Muse': 45, Arbeitnow: 45,
  Remotive: 40, Jobicy: 38, Himalayas: 35
};

// ---------------------------------------------------------------------------
// UTILITAIRES
// ---------------------------------------------------------------------------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const stripHtml = (h) => String(h || '')
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1')
  .replace(/<br\s*\/?>/gi, '\n')
  .replace(/<\/(p|li|div)>/gi, '\n')
  .replace(/<[^>]*>/g, ' ')
  .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&')
  .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"')
  .replace(/&#39;/gi, "'")
  .replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();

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
      headers: { 'User-Agent': 'QARAJob-Radar/1.2', ...(opts.headers || {}) }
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

async function getText(url, opts = {}) {
  const res = await fetchWithTimeout(url, opts);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await res.text();
}

// ---------------------------------------------------------------------------
// FILTRE MÉTIER QARA (SYNCHRONISÉ À 100 % AVEC qarajob-live.html)
// ---------------------------------------------------------------------------
function isValidQara(title, desc, isPureHealth = false) {
  const tNorm = norm(title);
  const fullNorm = `${tNorm} ${norm((desc || '').slice(0, 3800))}`;

  const healthRe = /\b(iso[\s-]*13485|iso[\s-]*14971|iso[\s-]*15223|iso[\s-]*10993|iso[\s\/a-z-]*17025|2017\/745|2017\/746|eu[\s-]*mdr|ivdr|dispositifs?\s+medicau[x]?|medical\s+devices?|medtech|marquage\s+ce|ce\s+mark|organisme\s+notifie|notified\s+body|gmed|ennov|samd|iec[\s-]*62304|materiovigilance|pharmacovigilance|pmcf|psur|dhf|dmr|dhr|eudamed|prrc|pcvr|fda\b|510\s*\(?k\)?|21\s*cfr|qara|ra\/qa|qa\/ra|gmp\b|bpf\b|bpl\b|bpd\b|gxp\b|glp\b|gcp\b|pharma(?:ceutique|ceutical)?|biotech|sante|healthcare|life\s+sciences?|sciences?\s+de\s+la\s+vie|hopital|hospital|clinique|clinical|laboratoire|diagnostic|biomedical|sterilisation|biocompatibilite|ansm\b|has\b|ema\b)\b/i;
  const hasHealth = healthRe.test(fullNorm);

  const hardExclude = /\b(java|javascript|typescript|python|golang|rust|c\+\+|c#|dotnet|\.net|ruby|php|swift|kotlin|scala|react|angular|vue|node\.?js|frontend|front[\s-]*end|backend|back[\s-]*end|full[\s-]*stack|fullstack|software\s+(?:engineer|developer|architect|dev)|developpeur|developer|devops|sre|site\s+reliability|cloud\s+(?:engineer|architect)|data\s+engineer|data\s+scientist|machine\s+learning|ml\s+engineer|ai\s+engineer|qa\s+automation|test\s+automation|automation\s+qa|sdet|mobile\s+(?:engineer|developer)|ios|android|embedded\s+software|firmware|cybersecurity|soc\s+analyst|threat\s+detection|managed\s+detection|sales|account\s+executive|business\s+development|bdr|sdr|marketing|recruiter|talent\s+acquisition|human\s+resources|\brh\b|comptable|accountant|controller|finance|financial|legal\s+counsel|juriste|paralegal|customer\s+success|customer\s+support|call\s+center|product\s+designer|ux|ui\s+designer|graphic\s+designer|chef\s+de\s+projet\s+it|scrum\s+master|product\s+owner|it\s+support|helpdesk|sysadmin|network\s+engineer|chantier|batiment|genie\s+civil|ferroviaire|aeronautique|automobile|nucleaire|soudage|chaudronnerie|agroalimentaire|food\s+safety|haccp|linguistic|localization|translation|traducteur|game\s+qa|assurance\s+credit|aml\b|kyc\b|tax\s+compliance|anti[\s-]*fraud|privacy\s+counsel|dpo\b)\b/i;
  if (hardExclude.test(tNorm)) return false;

  const softHybrid = /\b(qhse|qse|hse|ehs|hygiene\s+securite|environnement|securite\s+incendie|data\s+analyst)\b/i;
  if (softHybrid.test(tNorm) && !hasHealth) return false;

  const qaraTitle = /\b(qara|ra\/qa|qa\/ra|qualite|quality|reglementaire|regulatory|metrologie|metrology|smq|qms|iso[\s-]*13485|iso[\s-]*9001|iso[\s-]*14971|iso[\s-]*15223|iso[\s-]*10993|iso[\s-]*17025|mdr|ivdr|materiovigilance|pharmacovigilance|vigilance|post[\s-]*market|\bpms\b|pmcf|marquage\s+ce|ce\s+mark|affaires?\s+cliniques?|clinical\s+affairs?|affaires?\s+pharmaceutiques?|clinical\s+evaluation|evaluation\s+clinique|\bcer\b|medical\s+writer|redacteur\s+medical|documentation\s+technique|technical\s+documentation|technical\s+file|dossier\s+technique|gestion\s+des\s+risques?|risk\s+management|etiquetage|labelling|labeling|\budi\b|eudamed|\bprrc\b|\bpcvr\b|\bcmc\b|samd|iec[\s-]*62304|validation\s+(?:engineer|specialist|ingenieur|de\s+procedes?)|qualification|audit(?:eur|or)?|compliance|conformite|\bcapa\b|non[\s-]*conformite|dispositifs?\s+medicau[x]?|medical\s+device|biomedical|biocompatibilite|sterilisation|sterilization|gxp|gmp|bpf|bpl|bpd|glp|gcp|batch\s+release|liberation\s+de\s+lots?|document\s+control|controle\s+documentaire|controle\s+qualite|quality\s+control)\b/i;
  if (!qaraTitle.test(tNorm)) return false;

  const nonHealthSector = /\b(managed\s+detection|threat\s+hunting|siem|edr|xdr|ransomware|aml\b|kyc\b|anti[\s-]*money\s+laundering|mifid|basel\s+iii|sox\s+compliance|gdpr\s+dpo|tax\s+compliance|financial\s+audit|fintech|crypto|blockchain|banking|banque|insurance\s+underwriting|batiment|btp|genie\s+civil|construction\s+site|chantier|ferroviaire|railway|aeronautique|aerospace|aviation|automobile|automotive|iatf[\s-]*16949|en[\s-]*9100|as[\s-]*9100|nucleaire|nuclear|oil\s*&\s*gas|petrole|agroalimentaire|food\s+industry|haccp|ifs\s+food|brcgs|iso[\s-]*22000|iso[\s-]*14001|iso[\s-]*45001|soudage|welding|chaudronnerie|linguistic\s+qa|localization\s+qa|call\s+center|customer\s+service\s+qa)\b/i;
  if (nonHealthSector.test(fullNorm) && !hasHealth) return false;

  const isGenericQa = /\b(quality\s+assurance|qa\s+engineer|qa\s+specialist|qa\s+lead|qa\s+analyst|test\s+engineer|quality\s+engineer)\b/i.test(tNorm);
  const swQa = /\b(selenium|cypress|playwright|appium|junit|testng|postman|rest\s+api|graphql|ci\/cd|jenkins|github\s+actions|sprint|jira|automated\s+tests|regression\s+testing|web\s+application|mobile\s+app|microservices|java\b|javascript|typescript)\b/i.test(fullNorm);
  if (isGenericQa && swQa && !hasHealth) return false;

  const explicitDm = /\b(qara|ra\/qa|qa\/ra|dispositifs?\s+medicau[x]?|medical\s+device|iso[\s-]*13485|iso[\s-]*14971|mdr|ivdr|materiovigilance|pharmacovigilance|affaires?\s+reglementaires?|regulatory\s+affairs?|marquage\s+ce|affaires?\s+pharmaceutiques?|eudamed|\bprrc\b|\bpcvr\b|samd|iec[\s-]*62304)\b/i.test(tNorm);
  if (!isPureHealth && !explicitDm && !hasHealth) return false;
  return true;
}

// ---------------------------------------------------------------------------
// 1. FRANCE TRAVAIL OFFRES D'EMPLOI v2 (OAuth2 + pagination)
// ---------------------------------------------------------------------------
async function fetchFranceTravail() {
  const clientId = process.env.FRANCE_TRAVAIL_CLIENT_ID;
  const clientSecret = process.env.FRANCE_TRAVAIL_CLIENT_SECRET;
  if (!clientId || !clientSecret) return { skipped: true, items: [] };

  const tokenRes = await fetchWithTimeout(
    'https://entreprise.francetravail.fr/connexion/oauth2/access_token?realm=/partenaire',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: clientId,
        client_secret: clientSecret,
        scope: 'api_offresdemploi v2 o2dsoffre'.replace(' v2', 'v2')
      })
    }
  );
  if (!tokenRes.ok) throw new Error(`FT Auth HTTP ${tokenRes.status}`);
  const { access_token: token } = await tokenRes.json();

  const keywords = [
    'affaires reglementaires',
    'dispositifs medicaux qualite',
    'ISO 13485',
    'QARA',
    'materiovigilance',
    'qualite sante',
    'metrologie laboratoire'
  ];
  const contracts = ['CDI', 'CDD', 'MIS']; // MIS = Intérim
  const out = [];
  const seen = new Set();

  for (const kw of keywords) {
    for (const tc of contracts) {
      for (const range of ['0-149', '150-299']) {
        const url = `https://api.francetravail.io/partenaire/offresdemploi/v2/offres/search?motsCles=${encodeURIComponent(kw)}&typeContrat=${tc}&range=${range}`;
        try {
          const res = await fetchWithTimeout(url, {
            headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
          });
          if (res.status === 204) break;
          if (!res.ok && res.status !== 206) break;
          const data = await res.json();
          const list = data.resultats || [];
          for (const o of list) {
            if (seen.has(o.id) || o.alternance) continue;
            seen.add(o.id);
            const urlOffre = o.origineOffre?.urlOrigine || `https://candidat.francetravail.fr/offres/recherche/detail/${o.id}`;
            const partName = o.origineOffre?.partenaires?.[0]?.nom || '';
            const sourceLabel = /apec/i.test(partName) ? 'APEC' : 'France Travail';
            out.push({
              sourceLabel,
              isPureHealth: false,
              title: o.intitule,
              company: o.entreprise?.nom || 'Entreprise confidentielle',
              url: urlOffre,
              location: o.lieuTravail?.libelle || 'France',
              date: o.dateCreation || o.dateActualisation,
              updatedAt: o.dateActualisation || null,
              description: `${o.description || ''}\n${o.experienceLibelle || ''}`,
              salary: o.salaire?.libelle || '',
              explicitContract: tc === 'MIS' ? 'interim' : tc
            });
          }
          if (list.length < 150) break;
        } catch (e) {
          console.warn(`[FT] ${kw}/${tc}/${range}:`, e.message);
          break;
        }
        await sleep(200);
      }
      await sleep(160);
    }
  }
  return { skipped: false, items: out };
}

// ---------------------------------------------------------------------------
// 2. ATS BLOQUÉS PAR CORS (Workable, Teamtailor, Breezy, Personio, Pinpoint)
// ---------------------------------------------------------------------------
function parseRssItems(xml) {
  const items = [];
  const itemRe = /<item>([\s\S]*?)<\/item>/gi;
  let m;
  while ((m = itemRe.exec(xml)) !== null) {
    const block = m[1];
    const get = (tag) => {
      const r = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
      return r ? stripHtml(r[1]) : '';
    };
    items.push({ title: get('title'), link: get('link'), pubDate: get('pubDate'), description: get('description') });
  }
  return items;
}

async function fetchWorkable(slug) {
  const d = await getJson(`https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(slug)}`);
  return (d.jobs || []).map((j) => ({
    sourceLabel: 'Workable', isPureHealth: true,
    title: j.title, company: d.name || cap(slug), url: j.url,
    location: [j.city, j.country].filter(Boolean).join(', ') || (j.telecommuting ? 'Remote' : ''),
    date: j.published_on, description: `${j.title} ${j.department || ''}`,
    explicitWorkMode: j.telecommuting ? 'remote' : ''
  }));
}

async function fetchTeamtailor({ company, url }) {
  const xml = await getText(url);
  return parseRssItems(xml).map((it) => ({
    sourceLabel: 'Teamtailor', isPureHealth: true,
    title: it.title, company, url: it.link, location: 'France / Europe',
    date: it.pubDate, description: it.description
  }));
}

async function fetchBreezy(slug) {
  const list = await getJson(`https://${encodeURIComponent(slug)}.breezy.hr/json`);
  return (Array.isArray(list) ? list : []).map((j) => ({
    sourceLabel: 'Breezy HR', isPureHealth: true,
    title: j.name, company: j.company?.name || cap(slug), url: j.url,
    location: j.location?.name || 'France', date: j.published_date,
    description: `${j.name} ${j.department || ''} ${j.description || ''}`,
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
    const get = (t) => (b.match(new RegExp(`<${t}>([\\s\\S]*?)<\\/${t}>`, 'i'))?.[1] || '')
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim();
    const id = get('id');
    jobs.push({
      sourceLabel: 'Personio', isPureHealth: true,
      title: get('name'), company: cap(slug),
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
    title: j.title, company: cap(slug), url: j.url,
    location: j.location?.name || (j.workplace_type === 'remote' ? 'Remote' : 'Europe'),
    date: j.deadline_at || j.created_at,
    description: stripHtml(j.description || ''),
    explicitWorkMode: j.workplace_type || ''
  }));
}

// ---------------------------------------------------------------------------
// 3. ATS DIRECTS (SmartRecruiters + Détail complet, Ashby, Greenhouse, Recruitee)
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
      title: j.name, company: j.company?.name || cap(slug),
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
    title: j.title, company: cap(slug), url: j.jobUrl,
    location: j.location || (j.isRemote ? 'Full Remote' : ''),
    date: j.publishedAt, description: stripHtml(j.descriptionPlain || j.descriptionHtml || ''),
    salary: j.compensation?.compensationTierSummary || '',
    explicitWorkMode: j.workplaceType || (j.isRemote ? 'remote' : ''),
    explicitContract: j.employmentType || ''
  }));
}

async function fetchGreenhouse(slug, eu = false) {
  const host = eu ? 'boards-api.eu.greenhouse.io' : 'boards-api.greenhouse.io';
  const d = await getJson(`https://${host}/v1/boards/${encodeURIComponent(slug)}/jobs?content=true`);
  return (d.jobs || []).map((j) => ({
    sourceLabel: eu ? 'Greenhouse EU' : 'Greenhouse', isPureHealth: true,
    title: j.title, company: cap(slug), url: j.absolute_url,
    location: j.location?.name || '', date: j.first_published || j.updated_at,
    updatedAt: j.updated_at || null, description: stripHtml(j.content || '')
  }));
}

async function fetchRecruitee(slug) {
  const isPureHealth = !GENERALIST_SLUGS.has(slug.toLowerCase());
  const d = await getJson(`https://${encodeURIComponent(slug)}.recruitee.com/api/offers/`);
  return (d.offers || []).map((j) => ({
    sourceLabel: 'Recruitee', isPureHealth,
    title: j.title, company: j.company_name || cap(slug), url: j.careers_url,
    location: j.location || (j.remote ? 'Full Remote' : ''),
    date: j.published_at || j.created_at,
    description: stripHtml(`${j.description || ''} ${j.requirements || ''}`),
    explicitWorkMode: j.remote ? 'remote' : (j.hybrid ? 'hybrid' : '')
  }));
}

// ---------------------------------------------------------------------------
// 4. APIS PUBLIQUES + ADZUNA / JSEARCH OPTIONNELS (QUOTA-SAFE)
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
          title: j.name, company: j.company?.name || 'Entreprise',
          url: j.refs?.landing_page, location: loc || 'Remote',
          date: j.publication_date, description: stripHtml(j.contents || ''),
          explicitWorkMode: /remote|flexible/i.test(loc) ? 'remote' : ''
        });
      }
      await sleep(160);
    } catch {}
  }
  return out;
}

async function fetchArbeitnow() {
  const out = [];
  for (const p of [1, 2, 3]) {
    try {
      const d = await getJson(`https://www.arbeitnow.com/api/job-board-api?page=${p}`);
      for (const j of d.data || []) {
        out.push({
          sourceLabel: 'Arbeitnow', isPureHealth: false,
          title: j.title, company: j.company_name, url: j.url,
          location: j.location || (j.remote ? 'Remote Europe' : 'Europe'),
          date: j.created_at ? new Date(j.created_at * 1000).toISOString() : null,
          description: stripHtml(`${j.description || ''} ${(j.tags || []).join(' ')}`),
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
    title: j.title, company: j.company_name, url: j.url,
    location: j.candidate_required_location || 'Remote',
    date: j.publication_date, description: stripHtml(j.description || ''),
    salary: j.salary || '', explicitWorkMode: 'remote'
  }));
}

async function fetchJobicy() {
  const d = await getJson('https://jobicy.com/api/v2/remote-jobs?count=50&tag=quality');
  return (d.jobs || []).map((j) => ({
    sourceLabel: 'Jobicy', isPureHealth: false,
    title: j.jobTitle, company: j.companyName, url: j.url,
    location: j.jobGeo || 'Remote', date: j.pubDate,
    description: stripHtml(j.jobExcerpt || ''),
    salary: (j.annualSalaryMin || j.annualSalaryMax) ? `${j.annualSalaryMin || ''}-${j.annualSalaryMax || ''} ${j.salaryCurrency || ''}`.trim() : '',
    explicitWorkMode: 'remote'
  }));
}

async function fetchHimalayas() {
  const d = await getJson('https://himalayas.app/jobs/api/search?q=regulatory%20affairs&sort=recent');
  return (d.jobs || []).map((j) => ({
    sourceLabel: 'Himalayas', isPureHealth: false,
    title: j.title, company: j.companyName, url: j.applicationLink || j.guid,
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
          title: j.title, company: j.company?.display_name || 'Entreprise FR',
          url: j.redirect_url, location: j.location?.display_name || 'France',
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
      if (!j || !j.fromJSearch || !j.url) return false;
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

  // Conserve les offres JSearch des rotations précédentes (< 14 jours)
  const preserved = await loadPreviousJSearchJobs();

  // 1 seule requête par run (num_pages=1 -> 1 crédit RapidAPI)
  // Avec un cron 6×/jour (06,09,12,15,18,21 UTC), chaque requête tourne 2×/jour
  // et le total reste <= 186 req/mois (< plafond gratuit 200 req/mois).
  const utcHour = new Date().getUTCHours();
  const queryIndex = Math.floor(utcHour / 3) % JSEARCH_QUERIES.length;
  const query = JSEARCH_QUERIES[queryIndex];
  console.log(`[JSearch] Requête ${queryIndex + 1}/${JSEARCH_QUERIES.length} : ${query}`);

  const merged = new Map();
  for (const prev of preserved) merged.set(normUrl(prev.url), prev);

  try {
    // Attention : laisser num_pages=1 (num_pages=2 consomme 2 crédits par appel)
    const d = await getJson(
      `https://jsearch.p.rapidapi.com/search?query=${encodeURIComponent(query)}&page=1&num_pages=1&country=fr&date_posted=week`,
      { headers: { 'x-rapidapi-key': key, 'x-rapidapi-host': 'jsearch.p.rapidapi.com' } }
    );
    const nowIso = new Date().toISOString();

    for (const j of d.data || []) {
      const jobUrl = j.job_apply_link || j.job_google_link;
      if (!jobUrl) continue;
      const pub = j.job_publisher || 'JSearch';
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
        title: j.job_title,
        company: j.employer_name || 'Entreprise',
        url: jobUrl,
        location: [j.job_city, j.job_state, j.job_country].filter(Boolean).join(', ') || 'France',
        date: j.job_posted_at_datetime_utc || nowIso,
        description: stripHtml(j.job_description || ''),
        salary: (j.job_min_salary || j.job_max_salary)
          ? `${j.job_min_salary || ''}-${j.job_max_salary || ''} ${j.job_salary_currency || 'EUR'}`.trim()
          : '',
        explicitWorkMode: j.job_is_remote ? 'remote' : '',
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
// 5. ORCHESTRATION, RAPPORT sourceHealth, DÉDUPLICATION & EXPORT docs/jobs.json
// ---------------------------------------------------------------------------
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
      const validCount = items.filter((j) => j && j.url && isValidQara(j.title, j.description, Boolean(j.isPureHealth))).length;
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

  await safeRun('France Travail v2', fetchFranceTravail);
  await safeRun('Adzuna FR', fetchAdzunaOptional);
  await safeRun('JSearch FR', fetchJSearchOptional);
  await safeRun('The Muse', fetchTheMuse);
  await safeRun('Arbeitnow', fetchArbeitnow);
  await safeRun('Remotive', fetchRemotive);
  await safeRun('Jobicy', fetchJobicy);
  await safeRun('Himalayas', fetchHimalayas);

  for (const s of SMARTRECRUITERS) await safeRun(`SR:${s}`, () => fetchSmartRecruiters(s));
  for (const s of ASHBY) await safeRun(`Ashby:${s}`, () => fetchAshby(s));
  for (const s of GREENHOUSE_US) await safeRun(`GH:${s}`, () => fetchGreenhouse(s, false));
  for (const s of GREENHOUSE_EU) await safeRun(`GH-EU:${s}`, () => fetchGreenhouse(s, true));
  for (const s of RECRUITEE) await safeRun(`Rec:${s}`, () => fetchRecruitee(s));
  for (const s of WORKABLE) await safeRun(`Wk:${s}`, () => fetchWorkable(s));
  for (const t of TEAMTAILOR_RSS) await safeRun(`TT:${t.company}`, () => fetchTeamtailor(t));
  for (const s of BREEZY) await safeRun(`Br:${s}`, () => fetchBreezy(s));
  for (const s of PERSONIO) await safeRun(`Pe:${s}`, () => fetchPersonio(s));
  for (const s of PINPOINT) await safeRun(`Pi:${s}`, () => fetchPinpoint(s));

  const valid = raw
    .filter((j) => j && j.url && /^https?:\/\//i.test(j.url) && isValidQara(j.title, j.description, Boolean(j.isPureHealth)))
    .map((j) => ({ ...j, description: (j.description || '').slice(0, MAX_DESC) }));

  // Déduplication priorisant l'ATS direct et France Travail
  const byUrl = new Map();
  const byPair = new Map();
  const pick = (a, b) => {
    const pA = SOURCE_PRIORITY[a.sourceLabel] ?? 50;
    const pB = SOURCE_PRIORITY[b.sourceLabel] ?? 50;
    if (pB !== pA) return pB > pA ? b : a;
    return (b.description?.length || 0) > (a.description?.length || 0) ? b : a;
  };

  for (const job of valid) {
    const u = normUrl(job.url);
    if (byUrl.has(u)) {
      byUrl.set(u, pick(byUrl.get(u), job));
      continue;
    }
    const pair = `${norm(job.company).trim()}::${norm(job.title).trim()}`;
    if (byPair.has(pair) && byPair.get(pair).sourceLabel !== job.sourceLabel) {
      const winner = pick(byPair.get(pair), job);
      if (winner === job) {
        byUrl.delete(normUrl(byPair.get(pair).url));
        byUrl.set(u, job);
        byPair.set(pair, job);
      }
      continue;
    }
    byUrl.set(u, job);
    if (!byPair.has(pair)) byPair.set(pair, job);
  }

  const jobs = Array.from(byUrl.values()).sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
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
  console.log(`✅ docs/jobs.json généré : ${jobs.length} offres QARA`, stats);
}

main().catch((err) => { console.error(err); process.exit(1); });
