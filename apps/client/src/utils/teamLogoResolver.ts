/**
 * Client-side team logo resolver.
 * Maps team names from the API to logo files in /public/team-logos/
 */

interface LogoEntry {
  code: string;
  teamName: string;
  normalizedName: string;
  path: string; // public URL path
}

function normalize(str: string): string {
  return (str || "")
    .toLowerCase()
    .replace(/[-_]/g, " ")
    .replace(/[^a-z0-9\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// Pre-built index of all logos per league folder
// Format: [code, teamName, filename]
const logoData: Record<string, [string, string, string][]> = {
  ligaMX: [
    ["AME", "America", "AME-America.png"],
    ["ASL", "Atletico San Luis", "ASL-Atletico San Luis.png"],
    ["ATS", "Atlas", "ATS-Atlas.png"],
    ["CAZ", "Cruz Azul", "CAZ-Cruz Azul.png"],
    ["GDL", "Guadalajara", "GDL-Guadalajara.png"],
    ["JUA", "Juarez", "JUA-Juarez.png"],
    ["LEO", "Leon", "LEO-Leon.png"],
    ["MFC", "Mazatlan", "MFC-Mazatlan.png"],
    ["MTY", "Monterrey", "MTY-Monterrey.png"],
    ["NEC", "Necaxa", "NEC-Necaxa.png"],
    ["PAC", "Pachuca", "PAC-Pachuca.png"],
    ["PUE", "Puebla", "PUE-Puebla.png"],
    ["QRO", "Queretaro", "QRO-Queretaro.png"],
    ["SAN", "Santos Laguna", "SAN-Santos Laguna.png"],
    ["TIG", "Tigres UANL", "UANL-Tigres.png"],
    ["TIJ", "Tijuana", "TIJ-Tijuana.png"],
    ["TOL", "Toluca", "TOL-Toluca.png"],
    ["PUM", "Pumas UNAM", "UNAM-Pumas.png"],
  ],
  premierLeague: [
    ["ARS", "Arsenal", "ARS-ARSENAL.png"],
    ["AST", "Aston Villa", "AST-ASTON VILLA.png"],
    ["BHA", "Brighton", "BHA-BRIGHTON & HOVE ALBION.png"],
    ["BOU", "Bournemouth", "BOU-BOURNEMOUTH.png"],
    ["BRN", "Brentford", "BRN-BRENTFORD.png"],
    ["BUR", "Burnley", "BRN-BURNLEY.png"],
    ["CHL", "Chelsea", "CHL-CHELSEA.png"],
    ["CRY", "Crystal Palace", "CRY-CRYSTAL PALACE.png"],
    ["EVE", "Everton", "EVE-EVERTON FC.png"],
    ["FOR", "Nottingham Forest", "FOR-NOTTINGHAM FOREST.png"],
    ["FUL", "Fulham", "FUL-FULHAM.png"],
    ["LEE", "Leeds United", "LEE-LEEDS UNITED.png"],
    ["LIV", "Liverpool", "LIV-LIVERPOOL-red.png"],
    ["MCI", "Manchester City", "MCI-MANCHESTER CITY.png"],
    ["MUN", "Manchester United", "MUN-MANCHESTER UNITED.png"],
    ["NEW", "Newcastle", "NEW-NEWCASTLE.png"],
    ["SUN", "Sunderland", "SUN-SUNDERLAND.png"],
    ["TOT", "Tottenham", "TOT-TOTTENHAM.png"],
    ["WHU", "West Ham", "WHU-WEST HAM UNITED.png"],
    ["WOL", "Wolverhampton", "WOL-WOLVERHAMPTON WANDERERS.png"],
  ],
  laLiga: [
    ["ATM", "Atletico Madrid", "ATM-ATLETICO MADRID.png"],
    ["FCB", "Barcelona", "FCB-BARCELONA.png"],
    ["RMA", "Real Madrid", "RMA-REAL MADRID.png"],
    ["SEV", "Sevilla", "SEV-SEVILLA.png"],
    ["RSO", "Real Sociedad", "RSO-REAL SOCIEDAD.png"],
    ["VIL", "Villarreal", "VIL-VILLARREAL.png"],
    ["ATH", "Athletic Bilbao", "ATH-ATLETICO BILBAO.png"],
    ["BET", "Betis", "BET-BETIS.png"],
    ["CEL", "Celta", "CEL-CELTA DE VIGO.png"],
    ["ESP", "Espanyol", "ESP-ESPANYOL.png"],
    ["GET", "Getafe", "GET-GETAFE.png"],
    ["GIR", "Girona", "GIR-GIRONA.png"],
    ["MAL", "Mallorca", "MAL-MALLORCA.png"],
    ["OSA", "Osasuna", "OSA-OSASUNA.png"],
    ["RAY", "Rayo Vallecano", "RAY-RAYO VALLECANO.png"],
    ["VAL", "Valencia", "VAL-VALENCIA.png"],
    ["ALA", "Alaves", "ALA-ALAVES.png"],
    ["OVI", "Oviedo", "OVI-OVIEDO.png"],
    ["LEV", "Levante", "LEV-LEVANTE.png"],
    ["ELC", "Elche", "ELC-ELCHE.png"],
  ],
  serieA: [
    ["ACM", "AC Milan", "ACM-AC MILAN.png"],
    ["ATL", "Atalanta", "ATL-ATALANTA.png"],
    ["BOL", "Bologna", "BOL-BOLOGNA.png"],
    ["CAG", "Cagliari", "CAG-CAGLIARI.png"],
    ["COM", "Como", "COMO.png"],
    ["CRE", "Cremonese", "CRE-CREMONESE.png"],
    ["FIO", "Fiorentina", "FIO-FIORENTINA.png"],
    ["GEN", "Genoa", "GEN-GENOA.png"],
    ["HEL", "Verona", "HEL-VERONA FC.png"],
    ["INT", "Inter", "INT-INTER.png"],
    ["JUV", "Juventus", "JUV-JUVENTUS.png"],
    ["LAZ", "Lazio", "LAZ-LAZIO.png"],
    ["LEC", "Lecce", "LEC-LECCE.png"],
    ["NAP", "Napoli", "NAP-NAPOLI.png"],
    ["PAR", "Parma", "PAR-PARMA FC.png"],
    ["PIS", "Pisa", "PIS-PISA.png"],
    ["ROM", "Roma", "ROM-FC ROMA.png"],
    ["SAS", "Sassuolo", "SAS-SASSUOLO.png"],
    ["TOR", "Torino", "TOR-TORINO FC.png"],
    ["UDI", "Udinese", "UDI-UDINESE FC.png"],
  ],
  champions: [
    ["AJA", "Ajax", "AJA-AJAX.png"],
    ["ARS", "Arsenal", "ARS-ARSENAL.png"],
    ["ATH", "Athletic Bilbao", "ATH-ATLETICO BILBAO.png"],
    ["ATL", "Atalanta", "ATL-ATALANTA.png"],
    ["ATM", "Atletico Madrid", "ATM-ATLETICO MADRID.png"],
    ["BAY", "Bayern Munich", "BAY-BAYERN MUNCHEN.png"],
    ["BEN", "Benfica", "BEN-BENFICA.png"],
    ["BLE", "Bayer Leverkusen", "BLE-BAYERN LEVERKUSEN.png"],
    ["BODO", "Bodo Glimt", "BODO-BODO GLIMT.png"],
    ["BVB", "Borussia Dortmund", "BVB-DORTMUND.png"],
    ["CHL", "Chelsea", "CHL-CHELSEA.png"],
    ["CLUB", "Club Brujas", "CLUB-CLUB BRUJAS.png"],
    ["CPH", "Copenhagen", "CPH-COPENHAGEN.png"],
    ["EIN", "Eintracht Frankfurt", "EIN-EINTRACHT FRANKFURT.png"],
    ["FCB", "Barcelona", "FCB-BARCELONA.png"],
    ["GAL", "Galatasaray", "GAL-GALATASARAY.png"],
    ["INT", "Inter", "INT-INTER.png"],
    ["JUV", "Juventus", "JUV-JUVENTUS.png"],
    ["KAI", "Kairat", "KAI-KAIRAT.png"],
    ["LIV", "Liverpool", "LIV-LIVERPOOL.png"],
    ["MAR", "Marseille", "MAR-MARSELLA.png"],
    ["MCI", "Manchester City", "MCI-MANCHESTER CITY.png"],
    ["MON", "Monaco", "MON-MONACO.png"],
    ["NAP", "Napoli", "NAP-NAPOLI.png"],
    ["NEW", "Newcastle", "NEW-NEWCASTLE.png"],
    ["OLY", "Olympiacos", "OLY-OLYMPIACOS.png"],
    ["PAF", "Pafos", "PAF-PAFOS.png"],
    ["PSG", "Paris Saint Germain", "PSG-PARIS SAINT GERMAIN.png"],
    ["PSV", "PSV Eindhoven", "PSV-PSV EINDHOVEN.png"],
    ["QAR", "Qarabag", "QAR-FK QARABAG.png"],
    ["RMA", "Real Madrid", "RMA-REAL MADRID.png"],
    ["SLP", "Slavia Prague", "SLP-SLAVIA.png"],
    ["SPO", "Sporting CP", "SPO-SPORTING CP.png"],
    ["STG", "Union Saint Gilloise", "STG-UNION SAINT GILLOISE.png"],
    ["TOT", "Tottenham", "TOT-TOTTENHAM.png"],
    ["VIL", "Villarreal", "VIL-VILLAREAL.png"],
  ],
  nba: [
    ["ATL", "Atlanta Hawks", "ATL-ATLANTA.png"],
    ["BOS", "Boston Celtics", "BOS-BOSTON.png"],
    ["BKN", "Brooklyn Nets", "BKN-BROOKLYN N_.png"],
    ["CHA", "Charlotte Hornets", "CHA-CHARLOTTE.png"],
    ["CHI", "Chicago Bulls", "CHI-CHICAGO.png"],
    ["CLE", "Cleveland Cavaliers", "CLE-CLEVELAND.png"],
    ["DAL", "Dallas Mavericks", "DAL-DALLAS.png"],
    ["DEN", "Denver Nuggets", "DEN-DENVER.png"],
    ["DET", "Detroit Pistons", "DET-DETROIT.png"],
    ["GSW", "Golden State Warriors", "GSW-GOLDEN STATE W_.png"],
    ["HOU", "Houston Rockets", "HOU-HOUSTON.png"],
    ["IND", "Indiana Pacers", "IND-INDIANA.png"],
    ["LAC", "LA Clippers", "LAC-LOS ANGELES C_.png"],
    ["LAL", "LA Lakers", "LAL-LOAS ANGELES L_.png"],
    ["MEM", "Memphis Grizzlies", "MEM-MEMPHIS.png"],
    ["MIA", "Miami Heat", "MIA-MIAMI.png"],
    ["MIL", "Milwaukee Bucks", "MIL-MILWAUKEE.png"],
    ["MIN", "Minnesota Timberwolves", "MIN-MINNESOTA.png"],
    ["NOP", "New Orleans Pelicans", "NOP-NEW ORLEANS P_.png"],
    ["NYK", "New York Knicks", "NYK-NEW YORK K_.png"],
    ["OKC", "Oklahoma City Thunder", "OKC-OKLAHOMA.png"],
    ["ORL", "Orlando Magic", "ORL-ORLANDO.png"],
    ["PHI", "Philadelphia 76ers", "PHI-PHILADELPHIA.png"],
    ["PHX", "Phoenix Suns", "PHX-PHOENIX.png"],
    ["POR", "Portland Trail Blazers", "POR-PORTLAND.png"],
    ["SAC", "Sacramento Kings", "SAC-SACRAMENTO.png"],
    ["SAS", "San Antonio Spurs", "SAS-SAN ANTONIO S_.png"],
    ["TOR", "Toronto Raptors", "TOR-TORONTO.png"],
    ["UTA", "Utah Jazz", "UTA-UTAH.png"],
    ["WAS", "Washington Wizards", "WAS-WASHINGTON.png"],
  ],
  mlb: [
    ["ARI", "Arizona Diamondbacks", "ARI-ARIZONA-Diamondbacks.png"],
    ["ATL", "Atlanta Braves", "ATL-ATLANTA-Braves.png"],
    ["BAL", "Baltimore Orioles", "BAL-BALTIMORE-Orioles.png"],
    ["BOS", "Boston Red Sox", "BOS-BOSTON-Red Sox.png"],
    ["CHC", "Chicago Cubs", "CHC-CHICAGO- Cubs.png"],
    ["CWS", "Chicago White Sox", "CWS-CHICAGO-White Socks.png"],
    ["CIN", "Cincinnati Reds", "CIN-CINCINNATI-Reds.png"],
    ["CLE", "Cleveland Guardians", "CLE-CLEVELAND-Guardians.png"],
    ["COL", "Colorado Rockies", "COL-COLORADO-Rockies.png"],
    ["DET", "Detroit Tigers", "DET-DETROIT- Tigers.png"],
    ["HOU", "Houston Astros", "HOU-HOUSTON-Astros.png"],
    ["KC", "Kansas City Royals", "KC-KANSAS CITY-Royals.png"],
    ["LAA", "Los Angeles Angels", "LAA-LOS ANGELES -Angels.png"],
    ["LAD", "Los Angeles Dodgers", "LAD-LOS ANGELES- Dodgers.png"],
    ["MIA", "Miami Marlins", "MIA-MIAMI-Marlins.png"],
    ["MIL", "Milwaukee Brewers", "MIL-MILWAUKEE-Brewers.png"],
    ["MIN", "Minnesota Twins", "MIN-MINNESOTA-Twins.png"],
    ["NYM", "New York Mets", "NYM-NEW YORK-Mets.png"],
    ["NYY", "New York Yankees", "NYY-NEW YORK-Yankees.png"],
    ["ATH", "Oakland Athletics", "ATH-OAKLAND -Athletics.png"],
    ["PHI", "Philadelphia Phillies", "PHI-PHILADELPHIA-Phillies.png"],
    ["PIT", "Pittsburgh Pirates", "PIT-PITTSBURGH-Pirates.png"],
    ["SD", "San Diego Padres", "SD-SAN DIEGO-Padres.png"],
    ["SF", "San Francisco Giants", "SF-SAN FRANCISCO-Giants.png"],
    ["SEA", "Seattle Mariners", "SEA-SEATTLE-Mariners.png"],
    ["STL", "St Louis Cardinals", "STL-ST.LOUIS-Cardinals.png"],
    ["TB", "Tampa Bay Rays", "TB-TAMPA BAY-Rays.png"],
    ["TEX", "Texas Rangers", "TEX-TEXAS-Rangers.png"],
    ["TOR", "Toronto Blue Jays", "TOR-TORONTO-Blue Jays.png"],
    ["WAS", "Washington Nationals", "WAS-WASHINGTON-Nationals.png"],
  ],
  nfl: [
    ["ARI", "Arizona Cardinals", "ARI-ARIZONA-HOME.png"],
    ["ATL", "Atlanta Falcons", "ATL-ATLANTA-HOME.png"],
    ["BAL", "Baltimore Ravens", "BAL-BALTIMORE-HOME.png"],
    ["BUF", "Buffalo Bills", "BUF-BUFFALO-HOME.png"],
    ["CAR", "Carolina Panthers", "CAR-CAROLINA-HOME.png"],
    ["CHI", "Chicago Bears", "CHI-CHICAGO-HOME.png"],
    ["CIN", "Cincinnati Bengals", "CIN-CINCINNATI-HOME.png"],
    ["CLE", "Cleveland Browns", "CLE-CLEVELAND-HOME.png"],
    ["DAL", "Dallas Cowboys", "DAL-DALLAS-HOME.png"],
    ["DEN", "Denver Broncos", "DEN-DENVER-HOME.png"],
    ["DET", "Detroit Lions", "DET-DETROIT-LIONS-HOME.png"],
    ["GB", "Green Bay Packers", "GB-GREEN BAY-PACKERS-HOME.png"],
    ["HOU", "Houston Texans", "HOU-HOUSTON-TEXANS-HOME.png"],
    ["IND", "Indianapolis Colts", "IND-INDIANAPOLIS-COLTS-HOME.png"],
    ["JAX", "Jacksonville Jaguars", "JAX-JACKSONVILLE-JAGUARS-HOME.png"],
    ["KC", "Kansas City Chiefs", "KC-KANSAS CITY-CHIEFS-HOME.png"],
    ["LAC", "Los Angeles Chargers", "LAC-LOS ANGELES-CHARGERS-HOME.png"],
    ["LAR", "Los Angeles Rams", "LAR-LOS ANGELES-RAMS-HOME.png"],
    ["LV", "Las Vegas Raiders", "LV-LAS VEGAS-RAIDERS-HOME.png"],
    ["MIA", "Miami Dolphins", "MIA-MIAMI-DOLPHINS-HOME.png"],
    ["MIN", "Minnesota Vikings", "MIN-MINNESOTA-VIKINGS-HOME.png"],
    ["NO", "New Orleans Saints", "NO-NEW ORLEANS-SAINTS-HOME.png"],
    ["NYG", "New York Giants", "NYG-NEW YORK-GIANTS-HOME.png"],
    ["NYJ", "New York Jets", "NYJ-NEW YORK-JETS-HOME.png"],
    ["PHI", "Philadelphia Eagles", "PHI-PHILADEPHIA-EAGLES-HOME.png"],
    ["PIT", "Pittsburgh Steelers", "PIT-PITTSBURGH-STEELERS-HOME.png"],
    ["SEA", "Seattle Seahawks", "SEA-SEATTLE-SEAHAWKS-HOME.png"],
    ["SF", "San Francisco 49ers", "SF-SAN FRANCISCO-49S-HOME.png"],
    ["TB", "Tampa Bay Buccaneers", "TB-TAMPA BAY-BUCCANEERS-HOME.png"],
    ["TEN", "Tennessee Titans", "TEN-TENNESSEE-TITANS-HOME.png"],
    ["WAS", "Washington Commanders", "WAS-WASHINGTON-COMMANDERS-HOME.png"],
  ],
};

// Build flat index
const allLogos: LogoEntry[] = [];
for (const [league, entries] of Object.entries(logoData)) {
  for (const [code, teamName, filename] of entries) {
    allLogos.push({
      code: code.toUpperCase(),
      teamName,
      normalizedName: normalize(teamName),
      path: `/team-logos/${league}/${encodeURIComponent(filename)}`,
    });
  }
}

// Map league names (from API) to logo folder keys
const leagueToFolder: Record<string, string[]> = {
  "liga mx": ["ligaMX"],
  "mexico - liga mx": ["ligaMX"],
  "premier league": ["premierLeague"],
  "la liga": ["laLiga"],
  "serie a": ["serieA"],
  "champions league": ["champions"],
  "uefa champions league": ["champions"],
  "nba": ["nba"],
  "mlb": ["mlb"],
  "mlb - world series": ["mlb"],
  "nfl": ["nfl"],
};

/**
 * Find the best matching team logo URL for a given team name.
 * Requires league context to avoid false positives (e.g. person named "Leon" matching Leon FC).
 * @param teamName - Team name from the API
 * @param league - League name from the API (e.g. "Mexico - Liga MX")
 * @returns URL path like "/team-logos/ligaMX/NEC-Necaxa.png" or null
 */
export function getTeamLogo(teamName: string, league?: string): string | null {
  if (!teamName) return null;

  // Determine which logo folders to search based on league
  let searchLogos = allLogos;
  if (league) {
    const normalizedLeague = normalize(league);
    const folders: string[] = [];
    for (const [key, folderNames] of Object.entries(leagueToFolder)) {
      const normalizedKey = normalize(key);
      if (normalizedLeague.includes(normalizedKey) || normalizedKey.includes(normalizedLeague)) {
        folders.push(...folderNames);
      }
    }
    if (folders.length > 0) {
      searchLogos = allLogos.filter((l) => folders.some((f) => l.path.includes(`/team-logos/${f}/`)));
    } else {
      // Unknown league — don't guess, no logos
      return null;
    }
  }

  const input = normalize(teamName);

  // Only match if input has at least 2 words or is a known exact match
  // This prevents single-word names like "Leon" (a person) from matching
  const exact = searchLogos.find((l) => l.normalizedName === input);
  if (exact) return exact.path;

  // Strategy 2: Input contains logo name or vice versa (require longer match)
  const contains = searchLogos.find(
    (l) =>
      l.normalizedName.length >= 4 &&
      (input.includes(l.normalizedName) || l.normalizedName.includes(input))
  );
  if (contains) return contains.path;

  // Strategy 3: Significant word overlap (strict — require 2+ matching words)
  const inputWords = input.split(" ");
  const commonWords = new Set(["fc", "cf", "sc", "de", "the", "united", "city", "real", "club", "deportivo"]);
  const significantWords = inputWords.filter((w) => w.length > 2 && !commonWords.has(w));

  // Skip fuzzy matching for very short names (likely individual sports)
  if (significantWords.length < 2) return null;

  let bestScore = 0;
  let bestMatch: LogoEntry | null = null;

  for (const logo of searchLogos) {
    const logoWords = logo.normalizedName.split(" ").filter((w) => w.length > 2 && !commonWords.has(w));
    let score = 0;

    for (const iw of significantWords) {
      for (const lw of logoWords) {
        if (iw === lw) score += 3;
        else if (lw.includes(iw) || iw.includes(lw)) score += 2;
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestMatch = logo;
    }
  }

  if (bestScore >= 3 && bestMatch) return bestMatch.path;

  return null;
}
