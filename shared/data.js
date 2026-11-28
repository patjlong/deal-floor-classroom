// THE DEAL FLOOR: all facts and game content. FROZEN.
// Builders: READ ONLY. Do not add, edit or invent any fact, number, date or source here.
// Every chip with a number has a source URL. "(reported)" means a media figure, not a filing.
// Verified 2026-11-25 (adversarial fact-check record: vault my-work/mini-lesson-11-30-ma/research-verified.json).

export const TIERS = ['startup', 'mid', 'large', 'giant']; // MERGE allowed only if tier index differs by <= 1

// Fit tags. A company "offers" some and "needs" some. Fit = matches both ways.
export const TAGS = {
  distribution: 'Distribution',
  cash: 'Cash to invest',
  brand: 'Famous brand',
  fans: 'Young fan base',
  innovation: 'New products / tech',
  stores: 'Physical stores',
  users: 'Huge user base',
  content: 'Content',
  tech: 'Self-driving tech',
};

// The video's words. Used as labels everywhere (M&A video 6:11-7:46, Alliance video 3:34).
export const TERMS = {
  culture: 'Cultural clash',
  diligence: 'Poor due diligence',
  overpay: 'Overpayment',
  integration: 'Integration challenges',
  misalign: 'Strategic misalignment',
  regulatory: 'Regulatory issues',
  learning: 'Learning race',
};

// Deal kinds. Labels are what students see.
export const KINDS = {
  buy:      { label: 'BUY',            group: 'acquire', line: 'You own them. Pay a premium.' },
  merge:    { label: 'MERGE',          group: 'merge',   line: 'Equals combine into one company.' },
  contract: { label: 'TEAM UP: Contract',      group: 'ally', line: 'Sign a deal. Easy in, easy out.' },
  stake:    { label: 'TEAM UP: Buy a stake',   group: 'ally', line: 'Own a slice of them. Stronger tie.' },
  jv:       { label: 'TEAM UP: Joint venture', group: 'ally', line: 'Build a new company together.' },
};

export const COMPANIES = [
  { id: 'pepsico', name: 'PepsiCo', tier: 'giant', industry: ['drinks'], color: '#004B93',
    offers: ['distribution', 'cash', 'brand'], needs: ['fans', 'innovation'], audience: 'everyone',
    strengths: [
      { text: 'Distribution system that moves other brands', src: 'https://www.fooddive.com/news/pepsico-ups-stake-in-energy-drink-company-celsius-with-585m-deal/758933/' },
      { text: 'Bought Siete Foods for $1.2B (2025)', src: 'https://www.pepsico.com/newsroom/press-releases/2025/pepsico-completes-acquisition-of-siete-foods' },
      { text: 'Snacks and soda under one roof', src: null },
    ],
    weakness: { text: 'Activist Elliott took a ~$4B stake (Sept 2025)', src: 'https://fooddive.com/news/activist-takes-4b-stake-in-pepsico-amid-push-to-turnaround-cpg-giant/759023' },
    risk: { term: 'misalign', text: 'An activist investor wants a simpler PepsiCo, not a bigger one', penalty: 8, triggers: ['buy', 'merge', 'jv'] } },

  { id: 'poppi', name: 'Poppi', tier: 'startup', industry: ['drinks'], color: '#E8336D',
    offers: ['fans', 'innovation', 'brand'], needs: ['distribution', 'cash'], audience: 'genz',
    strengths: [
      { text: 'Prebiotic soda, founded 2018', src: 'https://www.pepsico.com/newsroom/press-releases/2025/pepsico-completes-acquisition-of-poppi-accelerating-strategic-portfolio-transformation' },
      { text: 'Gen Z favorite, built online', src: null },
      { text: 'Rides the better-for-you soda trend', src: null },
    ],
    weakness: { text: 'Small: needs a big partner to scale', src: null },
    risk: { term: 'diligence', text: '$8.9M "gut healthy" class action settlement (2025)', penalty: 10, triggers: ['buy', 'merge', 'stake', 'jv'],
      src: 'https://www.bevnet.com/news/2025/poppi-close-to-8-9m-settlement-over-gut-health-claims' } },

  { id: 'coca-cola', name: 'Coca-Cola', tier: 'giant', industry: ['drinks'], color: '#E4002B',
    offers: ['distribution', 'cash', 'brand'], needs: ['fans', 'innovation'], audience: 'everyone',
    strengths: [
      { text: 'Bottlers handle the distribution', src: 'https://fooddive.com/news/activist-takes-4b-stake-in-pepsico-amid-push-to-turnaround-cpg-giant/759023' },
      { text: "Won KFC's U.S. drinks from Pepsi (Oct 2026)", src: 'https://www.coca-colacompany.com/media-center/coca-cola-kfc-us-beverage-partnership' },
      { text: 'Built its own prebiotic soda: Simply Pop', src: null },
    ],
    weakness: { text: 'Costa Coffee sale stalled (reported, Jan 2026)', src: 'https://www.ajc.com/business/2026/01/coca-cola-reportedly-halting-sale-of-costa-coffee' },
    risk: { term: 'overpay', text: 'Paid ~$5B for Costa Coffee in 2018 (reported) and now wants out', penalty: 10, triggers: ['buy'],
      src: 'https://www.ajc.com/business/2026/01/coca-cola-reportedly-halting-sale-of-costa-coffee' } },

  { id: 'olipop', name: 'Olipop', tier: 'startup', industry: ['drinks'], color: '#2E9C8F',
    offers: ['fans', 'innovation', 'brand'], needs: ['distribution', 'cash'], audience: 'genz',
    strengths: [
      { text: 'Valued at $1.85B (Feb 2025)', src: 'https://www.nbcnews.com/business/business-news/prebiotic-soda-brand-olipop-valued-1point85-billion-latest-funding-rcna191894' },
      { text: 'Sales passed $400M in 2025 (reported)', src: null },
      { text: 'Fast-growing prebiotic soda', src: null },
    ],
    weakness: { text: "No giant's distribution network", src: 'https://foodbusinessnews.net/articles/27693-olipop-valued-at-185-billion-following-latest-funding-round' },
    risk: { term: 'culture', text: 'Independent founders vs a corporate parent', penalty: 8, triggers: ['buy', 'merge', 'jv'] } },

  { id: 'celsius', name: 'Celsius', tier: 'mid', industry: ['drinks'], color: '#111111',
    offers: ['brand', 'fans', 'innovation'], needs: ['distribution'], audience: 'fitness',
    strengths: [
      { text: '2025 revenue up 85% to $2.52B', src: 'https://www.businesswire.com/news/home/20260226726066/en/Celsius-Holdings-Reports-Full-Year-2025-and-Fourth-Quarter-Financial-Results' },
      { text: 'Bought Alani Nu for $1.8B (2025)', src: 'https://ir.celsiusholdingsinc.com/news/news-details/2025/Celsius-Holdings-Completes-Acquisition-of-Alani-Nu/' },
      { text: 'Zero-sugar energy drinks', src: null },
    ],
    weakness: { text: 'Core Celsius brand fell ~8% in Q4 2025', src: 'https://www.businesswire.com/news/home/20260226726066/en/Celsius-Holdings-Reports-Full-Year-2025-and-Fourth-Quarter-Financial-Results' },
    risk: { term: 'integration', text: '$327M in distributor termination costs (2025)', penalty: 10, triggers: ['buy', 'merge', 'jv'],
      src: 'https://www.businesswire.com/news/home/20260226726066/en/Celsius-Holdings-Reports-Full-Year-2025-and-Fourth-Quarter-Financial-Results' } },

  { id: 'liquid-death', name: 'Liquid Death', tier: 'startup', industry: ['drinks'], color: '#3A3A3A',
    offers: ['brand', 'fans'], needs: ['distribution', 'cash'], audience: 'genz',
    strengths: [
      { text: 'Valued at $1.4B (March 2024)', src: 'https://www.bloomberg.com/news/articles/2024-03-11/liquid-death-is-valued-at-1-4-billion-in-new-financing-round' },
      { text: 'Super Bowl ad for its new energy drink (Feb 2026)', src: 'https://www.bevnet.com/news/2025/wake-the-dead-liquid-death-taking-on-caffeine-crazy-energy-drinks-in-2026' },
      { text: 'Co-branded drink with MrBeast Feastables (2026)', src: null },
    ],
    weakness: { text: 'Revenue numbers are private and conflicting', src: null },
    risk: { term: 'diligence', text: 'Revenue estimates range from $240M to $333M', penalty: 8, triggers: ['buy', 'merge', 'stake', 'jv'] } },

  { id: 'dutch-bros', name: 'Dutch Bros', tier: 'mid', industry: ['coffee'], color: '#1D4F91',
    offers: ['stores', 'fans', 'brand'], needs: ['cash', 'innovation'], audience: 'genz',
    strengths: [
      { text: '2025 revenue up 28% to ~$1.64B', src: 'https://www.foodbusinessnews.net/articles/29821-dutch-bros-delivers-record-breaking-year' },
      { text: '1,136 shops in 25 states', src: 'https://www.foodbusinessnews.net/articles/29821-dutch-bros-delivers-record-breaking-year' },
      { text: 'Opened 154 new shops in 2025', src: 'https://www.foodbusinessnews.net/articles/29821-dutch-bros-delivers-record-breaking-year' },
    ],
    weakness: { text: 'Higher coffee costs in 2026', src: 'https://chainstoreage.com/dutch-bros-open-least-180-sites-2026-heels-record-breaking-year' },
    risk: { term: 'integration', text: 'Already opening 180+ shops a year: little room to absorb a partner', penalty: 6, triggers: ['buy', 'merge'] } },

  { id: 'nike', name: 'Nike', tier: 'giant', industry: ['apparel'], color: '#F26722',
    offers: ['brand', 'innovation', 'stores', 'cash'], needs: ['fans'], audience: 'fitness',
    strengths: [
      { text: 'Global brand and athlete roster', src: 'https://about.nike.com/en/newsroom/releases/nikeskims-official-announcement' },
      { text: 'Sport science and product innovation', src: null },
      { text: 'Still earned $3.2B in a down year (FY2025)', src: 'https://www.retail-insight-network.com/news/nike-q4-2025/' },
    ],
    weakness: { text: 'FY2025 revenue -10%, net income -44%', src: 'https://www.retail-insight-network.com/news/nike-q4-2025/' },
    risk: { term: 'overpay', text: 'Expecting ~$1B in tariff costs: no room to overpay', penalty: 10, triggers: ['buy'],
      src: 'https://www.adweek.com/brand-marketing/nike-readies-sport-offense-as-q4-revenue-falls-12/' } },

  { id: 'skims', name: 'Skims', tier: 'mid', industry: ['apparel'], color: '#B08D74',
    offers: ['fans', 'brand'], needs: ['innovation', 'stores'], audience: 'genz',
    strengths: [
      { text: 'Valued at $5B (Nov 2025)', src: 'https://www.bloomberg.com/news/articles/2025-11-12/kim-kardashian-s-skims-valued-at-5-billion-in-new-funding-round' },
      { text: '$1B+ in sales in 2025 (reported)', src: 'https://fortune.com/2025/11/12/kim-kardashian-skims-valuation-5-billion-fundraising-expansion-partnerships-worth/' },
      { text: 'Huge celebrity social reach', src: null },
    ],
    weakness: { text: 'Only 18 owned U.S. stores (Nov 2025)', src: 'https://fortune.com/2025/11/12/kim-kardashian-skims-valuation-5-billion-fundraising-expansion-partnerships-worth/' },
    risk: { term: 'culture', text: 'Founder-led brand vs a corporate giant', penalty: 8, triggers: ['buy', 'merge', 'jv'] } },

  { id: 'spotify', name: 'Spotify', tier: 'giant', industry: ['audio'], color: '#1DB954',
    offers: ['users', 'content', 'fans'], needs: ['content'], audience: 'genz',
    strengths: [
      { text: '788M monthly users (Q3 2026)', src: 'https://www.hypebot.com/spotify-q3-2026-788m-users-and-306m-subscribers/' },
      { text: '306M paying subscribers', src: 'https://www.hypebot.com/spotify-q3-2026-788m-users-and-306m-subscribers/' },
      { text: 'Owns podcast studios (The Ringer)', src: 'https://newsroom.spotify.com/2025-10-14/netflix-partnership-the-ringer-spotify-studios-video-podcasts/' },
    ],
    weakness: { text: "Doesn't own most of the music it streams", src: null },
    risk: { term: 'integration', text: 'Music label contracts make combining hard', penalty: 8, triggers: ['buy', 'merge'] } },

  { id: 'netflix', name: 'Netflix', tier: 'giant', industry: ['video'], color: '#B20710',
    offers: ['content', 'users', 'cash'], needs: ['content', 'fans'], audience: 'everyone',
    strengths: [
      { text: 'Q3 2026 revenue $12.87B, 34.6% margin', src: 'https://www.advanced-television.com/2026/10/20/netflix-q3-revenue-up-12-yoy/' },
      { text: 'Bid $82.7B for Warner Bros. studios + HBO Max (Dec 2025)', src: 'https://www.npr.org/2025/12/05/g-s1-100873/netflix-buys-warner-bros-discovery-studio-streaming' },
      { text: 'Global content engine', src: null },
    ],
    weakness: { text: 'Lost Warner Bros. to Paramount (Feb 2026)', src: 'https://www.npr.org/2026/02/26/nx-s1-5727894/warner-bros-discovery-paramount-netflix' },
    risk: { term: 'overpay', text: 'Bidding wars push prices up fast', penalty: 10, triggers: ['buy'] } },

  { id: 'uber', name: 'Uber', tier: 'giant', industry: ['rides', 'delivery'], color: '#000000',
    offers: ['users', 'distribution', 'cash'], needs: ['tech'], audience: 'everyone',
    strengths: [
      { text: '215M monthly users (Q3 2026)', src: 'https://www.sec.gov/Archives/edgar/data/0001543151/000154315126000041/uber-20260930.htm' },
      { text: '$59.8B in bookings in one quarter', src: 'https://www.sec.gov/Archives/edgar/data/0001543151/000154315126000041/uber-20260930.htm' },
      { text: 'Partners with many robotaxi makers', src: 'https://qz.com/uber-acquisition-delivery-hero-14-billion-071626' },
    ],
    weakness: { text: "Doesn't build its own self-driving cars", src: null },
    risk: { term: 'regulatory', text: 'Taiwan blocked its $950M Foodpanda deal (2025)', penalty: 10, triggers: ['buy', 'merge'],
      src: 'https://techcrunch.com/2025/03/11/uber-terminates-foodpanda-taiwan-acquisition-citing-regulatory-hurdles/' } },

  { id: 'waymo', name: 'Waymo', tier: 'large', industry: ['rides'], color: '#5BC0BE',
    offers: ['tech', 'innovation'], needs: ['users', 'distribution'], audience: 'everyone',
    strengths: [
      { text: 'Self-driving tech: 15M rides in 2025', src: 'https://amp.claimsjournal.com/news/national/2026/02/12/335668.htm' },
      { text: 'Valued at $126B (Feb 2026)', src: 'https://fortune.com/2026/02/03/google-raises-another-16-billion-for-self-driving-taxi-unit-waymo/' },
      { text: '400K+ paid rides a week (Feb 2026)', src: 'https://amp.claimsjournal.com/news/national/2026/02/12/335668.htm' },
    ],
    weakness: { text: 'Needs riders in every new city', src: null },
    risk: { term: 'learning', text: 'Has its own app and can walk away (left Uber in Phoenix, May 2026)', penalty: 8, triggers: ['contract', 'stake'] } },

  { id: 'doordash', name: 'DoorDash', tier: 'giant', industry: ['delivery'], color: '#FF3008',
    offers: ['distribution', 'users', 'cash'], needs: ['stores', 'fans'], audience: 'everyone',
    strengths: [
      { text: '993M orders in one quarter (Q3 2026)', src: 'https://www.sec.gov/Archives/edgar/data/0001792789/000179278926000062/proddashex991-pressrelease.htm' },
      { text: 'Bought Deliveroo (closed Oct 2025)', src: 'https://secure.businesswire.com/news/home/20251002060133/en/DoorDash-Completes-Acquisition-of-Deliveroo' },
      { text: 'DashPass membership program', src: null },
    ],
    weakness: { text: 'Growth is bought: orders +17% without Deliveroo', src: 'https://www.sec.gov/Archives/edgar/data/0001792789/000179278926000062/proddashex991-pressrelease.htm' },
    risk: { term: 'integration', text: 'Still absorbing Deliveroo', penalty: 8, triggers: ['buy', 'merge', 'jv'] } },
];

// What really happened between companies in the room. Order of a/b does not matter.
// kind null = they talked or could have, but did NOT do a deal.
export const REAL_PAIRS = [
  { a: 'pepsico', b: 'poppi', kind: 'buy', text: 'PepsiCo bought Poppi for $1.95B (closed May 2025).',
    src: 'https://www.pepsico.com/newsroom/press-releases/2025/pepsico-completes-acquisition-of-poppi-accelerating-strategic-portfolio-transformation' },
  { a: 'pepsico', b: 'celsius', kind: 'stake', text: 'PepsiCo bought a stake in Celsius: $550M (2022), then $585M more (Aug 2025). About 11%.',
    src: 'https://www.mccarthy.ca/en/experience/pepsico-completes-us-585m-agreement-with-celsius-holdings-inc' },
  { a: 'coca-cola', b: 'olipop', kind: null, text: 'Sale talks reportedly stalled. Olipop stayed independent (2026).',
    src: null },
  { a: 'nike', b: 'skims', kind: 'contract', text: 'Nike and Skims launched NikeSKIMS together (Feb 2025). No ownership changed hands.',
    src: 'https://about.nike.com/en/newsroom/releases/nikeskims-official-announcement' },
  { a: 'uber', b: 'waymo', kind: 'contract', text: 'Waymo robotaxis on the Uber app in Austin and Atlanta (2025). The Phoenix piece ended May 2026.',
    src: 'https://techcrunch.com/2025/06/24/uber-and-waymos-commercial-robotaxi-service-is-open-for-business-in-atlanta' },
  { a: 'netflix', b: 'spotify', kind: 'contract', text: 'Spotify video podcasts on Netflix (announced Oct 2025, live Jan 2026).',
    src: 'https://newsroom.spotify.com/2025-10-14/netflix-partnership-the-ringer-spotify-studios-video-podcasts/' },
];

// Shown for a company that ends the round with no deal.
export const SOLO_FACTS = {
  'dutch-bros': 'Real life: Dutch Bros grew on its own, opening 154 shops in 2025.',
  'olipop': 'Real life: Olipop stayed independent after talks with Coca-Cola stalled (reported).',
};

export const MIRRORS = [
  { id: 'M1', title: 'Crocs bought HEYDUDE (2022)',
    lines: ['2025: a $737M write-down on HEYDUDE.', 'HEYDUDE sales fell 13.3% to $715M.'],
    terms: ['overpay', 'integration'], ask: 'Which failure reason fits best?' },
  { id: 'M2', title: 'Netflix walked away from Warner Bros.',
    lines: ['Dec 2025: Netflix signs for WB studios + HBO Max.', 'Paramount bids $31 a share. Netflix will not match (Feb 26, 2026).',
            'Paramount covers the $2.8B fee owed to Netflix. Paramount closes Oct 6, 2026.'],
    terms: [], ask: 'Was walking away a smart strategy?' },
];

// The drill uses the acquisition announcement as a case for comparing structures.
export const DRILL = {
  title: 'DoorDash + Instacart',
  facts: ['Announced Oct 29, 2026: $65 a share, about $17B, a 26% premium.',
          'Still needs shareholder and antitrust approval. Expected close late 2027 to early 2028.'],
  src: 'https://ir.doordash.com/news/news-details/2026/DoorDash-to-Acquire-Instacart-to-Help-Local-Stores-Win/default.aspx',
  answer: {
    final: 'acquire',
    summary: 'DoorDash announced a proposed acquisition at $65 a share, a 26% premium.',
    examples: {
      acquire: 'Gain control of the combined grocery operation. Take on the premium and integration risk.',
      merge: 'Pool technology and scale. Agree on who leads and how the two companies combine.',
      ally: 'Test the partnership with less commitment. Capture fewer benefits and share less control.',
    },
  },
  options: {
    acquire: { label: 'ACQUIRE',
      pros: ['Full control of grocery delivery', 'Combine driver networks (synergies)', 'Instant market expansion into groceries', 'Can keep the Instacart brand and app'],
      cons: ['$17B at a 26% premium (overpayment?)', 'Antitrust could block it (regulatory)', 'Two cultures to integrate', 'Earliest close: late 2027'] },
    merge: { label: 'MERGE',
      pros: ['Can avoid a buyout premium', 'Both leadership teams could stay', 'Bigger together vs Uber', 'Pool tech and data'],
      cons: ['Not equals: DoorDash is much bigger', 'Who leads? (cultural clash)', 'Same antitrust review', 'Slower decisions'] },
    ally: { label: 'ALLY',
      pros: ['Cheap and fast to start', 'Easy to exit (contract)', 'Less regulatory friction', 'Test the fit, buy later (stepping stone)'],
      cons: ['Only part of the synergies', 'Instacart could team up with someone else', 'Weak ties, low trust', 'Learning race: partner learns and leaves'] },
  },
};

export const SOURCES_NOTE = 'Game scoring is a teaching model, not a prediction. Company facts are real and sourced.';
