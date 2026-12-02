// Feed responses used by the tests: samples from Caliente's "Odds XML Feed"
// document (Geneity v1.0) and a trimmed real get_sports response.

const wrap = (request: string, body: string) =>
  `<?xml version="1.0" encoding="UTF-8"?>
<ContentAPI xmlns="http://www.geneity.co.uk/genbet/ContentAPI" status="OK" timezone="UTC" version="1.0" request="${request}">
${body}
</ContentAPI>`;

export const SPORTS = wrap(
  "get_sports",
  `  <Sport sport_code="FOOT" name="Fútbol" has_events="Y" disporder="1"/>
  <Sport sport_code="BASK" name="Baloncesto" has_events="Y" disporder="3"/>`,
);

export const MKT_SORTS = wrap(
  "get_active_mkt_sorts_for_sport",
  `  <MktSort mkt_sort="MRES" mkt_sort_name="Matches" ev_sort="MT"/>
  <MktSort mkt_sort="HCTG" mkt_sort_name="Total Goals Over/Under" ev_sort="MT"/>`,
);

// Two classes; the first has one league with events out of order, the second
// a single league with a single event.
export const EVENTS_FOR_SPORT = wrap(
  "get_events_for_sport",
  `  <Sport sport_code="FOOT" name="Football">
    <SBClass sb_class_id="516993" name="Mexico">
      <SBType sb_type_id="2434894" name="Liga MX">
        <Ev ev_id="3" name="Late game" start_time="2026-12-05T02:00:00" status="A"/>
        <Ev ev_id="1" name="Early game" start_time="2026-12-03T02:00:00" status="A"/>
        <Ev ev_id="2" name="Middle game" start_time="2026-12-04T02:00:00" status="A"/>
      </SBType>
    </SBClass>
    <SBClass sb_class_id="12430" name="United Kingdom">
      <SBType sb_type_id="19157" name="Barclays Premier League">
        <Ev ev_id="26301" name="Aston Villa v Norwich City" start_time="2012-10-27T11:45:00" status="A"/>
      </SBType>
    </SBClass>
  </Sport>`,
);

// One class with one league (objects, not arrays) whose events are out of order.
export const EVENTS_SINGLE_LEAGUE = wrap(
  "get_events_for_type",
  `  <Sport sport_code="FOOT" name="Football">
    <SBClass sb_class_id="516993" name="Mexico">
      <SBType sb_type_id="2434894" name="Liga MX">
        <Ev ev_id="2" name="Second" start_time="2026-12-04T02:00:00"/>
        <Ev ev_id="1" name="First" start_time="2026-12-03T02:00:00"/>
      </SBType>
    </SBClass>
  </Sport>`,
);

export const ALL_MARKETS = wrap(
  "get_all_markets_for_event",
  `  <Sport sport_code="FOOT" name="Football">
    <SBClass sb_class_id="12430" name="United Kingdom">
      <SBType sb_type_id="19157" name="Barclays Premier League">
        <Ev ev_id="26301" name="Aston Villa v Norwich City" start_time="2012-10-27T11:45:00" status="A" mkt_count="3">
          <Mkt mkt_id="1234462" name="Match Result (90 Mins)" mkt_sort="MRES" status="A">
            <Seln seln_id="4430719" seln_sort="H" name="Aston Villa" status="A">
              <Price prc_type="LP" dec_prc="1.95" frac_prc="19/20" us_prc="-107.0" bet_ref="NDQzMDcxOToxOS8yMDo6MA"/>
            </Seln>
            <Seln seln_id="4430722" seln_sort="D" name="Draw" status="A">
              <Price prc_type="LP" dec_prc="3.40" frac_prc="12/5" us_prc="+240.0" bet_ref="NDQzMDcyMjoxMi81Ojow"/>
            </Seln>
          </Mkt>
          <Mkt mkt_id="1235808" name="Draw No Bet" mkt_sort="DNOB" status="A"/>
          <Mkt mkt_id="1235988" name="Under/Over Total Goals +0.5" mkt_sort="HCTG" status="A"/>
        </Ev>
      </SBType>
    </SBClass>
  </Sport>`,
);

export const NOT_OK = `<ContentAPI status="ERROR" message="Invalid ev_id" version="1.0" request="get_all_markets_for_event"/>`;

export const OK_WITHOUT_SPORT = wrap("get_sports", "");
