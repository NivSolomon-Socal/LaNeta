/**
 * Utility function to get league image path based on league name
 * Maps league names to their corresponding image files in the public folder
 */
export const getLeagueImage = (leagueName: string): string | null => {
  if (!leagueName) return null;

  const normalizedName = leagueName.toLowerCase().trim();

  // Map league names to image paths
  const leagueImageMap: Record<string, string> = {
    // Liga MX variations
    'liga mx': '/ligaMx.png',
    'mexico - liga mx': '/ligaMx.png',
    'mexico liga mx': '/ligaMx.png',
    
    // Premier League variations
    'premier league': '/premierLeauge.png',
    'premier': '/premierLeauge.png',
    
    // La Liga variations
    'la liga': '/laLiga.webp',
    'laliga': '/laLiga.webp',
    
    // Serie A variations
    'serie a': '/seriea.png',
    
    // NBA
    'nba': '/nba.png',
    
    // MLB
    'mlb': '/mlb.png',
    'major league baseball': '/mlb.png',
    'major league': '/mlb.png',
    
    // MLS
    'mls': '/mls.png',
    'major league soccer': '/mls.png',
    
    // NFL
    'nfl': '/nfl.png',
    'national football league': '/nfl.png',
    
    // Champions League
    'uefa champions league': '/champions.png',
    'champions league': '/champions.png',
    'champions': '/champions.png',
    
    // UFC
    'ufc': '/ufc.png',

    //tennis
    "atp":'/atp.png',
    "wta":'/wta.png',

  };

  // Direct match
  if (leagueImageMap[normalizedName]) {
    return leagueImageMap[normalizedName];
  }

  // Partial match - check if league name contains any key
  for (const [key, imagePath] of Object.entries(leagueImageMap)) {
    if (normalizedName.includes(key) || key.includes(normalizedName)) {
      return imagePath;
    }
  }

  return null;
};

