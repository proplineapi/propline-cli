# propline-cli

Terminal interface for the [PropLine](https://prop-line.com/?ref=cli) [player props betting odds API](https://prop-line.com/player-props-api?ref=cli). Wraps the [`propline`](https://www.npmjs.com/package/propline) Node SDK with pretty-printed tables and a `--json` opt-out.

```bash
npx propline-cli live
# or, for repeated use:
npm install -g propline-cli
propline live
```

## Auth

Set your API key once:

```bash
export PROPLINE_API_KEY=your_key_here
```

Paid plans: Hobby $9/mo (5,000 req/day, full analytics), Pro $19/mo (25,000/day + CSV exports), Streaming Lite $39/mo (250,000/day + webhooks/websocket), Streaming $79/mo (1,000,000/day), Enterprise (unlimited).

Or pass `--api-key` per-invocation. Get a free key at <https://prop-line.com/?ref=cli>.

## Quick examples

```bash
# Every game in progress, across every sport
propline live

# Today's MLB slate
propline events baseball_mlb

# Cross-book odds for one event
propline odds baseball_mlb 12345 --markets h2h,spreads,totals,player_points

# First-quarter NBA totals only (game-period filter on every odds command)
propline odds basketball_nba 12345 --markets totals --period q1

# Only DraftKings + FanDuel lines (bookmaker filter on every odds command)
propline odds baseball_mlb 12345 --markets pitcher_strikeouts --bookmakers draftkings,fanduel

# Only each book's main line (no alt lines or N+ rungs)
propline odds football_nfl 32663 --markets totals --main-only

# Add per-book event-page URLs (click out to the book) — also on best-line
propline best-line baseball_mlb 12345 --links

# Scores from the last 3 days
propline scores basketball_nba

# Game context — probable pitchers, umpire, first-pitch weather (free)
propline context baseball_mlb 12345

# Cross-book +EV plays (Pro tier)
propline ev baseball_mlb 12345 --plus

# ...priced only at the books you hold accounts at. This narrows the
# prices, never the fair-line anchor — DK is still measured against
# Pinnacle.
propline ev baseball_mlb 12345 --plus --bookmakers draftkings,fanduel

# ...with Shin's de-vig instead of multiplicative (corrects the
# favourite-longshot bias on longshot props like anytime TD)
propline ev baseball_mlb 12345 --plus --devig shin

# ...anchored on Polymarket, falling back to Pinnacle
propline ev baseball_mlb 12345 --plus --fair-source polymarket,pinnacle

# Find a player's stable player_id (free)
propline players baseball_mlb judge

# Player prop history (Pro tier) — by name or player_id; --main-line-only drops alt rungs
propline player-history baseball_mlb "Aaron Judge" --market batter_home_runs
propline player-history baseball_mlb mlb:592450 --market batter_total_bases --main-line-only

# Aggregated hit-rate trends per market (Pro tier)
propline player-trends baseball_mlb "Aaron Judge"
propline player-trends baseball_mlb "Aaron Judge" --market batter_total_bases
# Scope the trend to a PrizePicks flavor's line (standard | goblin | demon)
propline player-trends baseball_mlb "Aaron Judge" --dfs-odds-type goblin

# Bulk CSV export of resolved props (Pro tier)
propline export-resolved-props --sport baseball_mlb --since 2026-04-01T00:00:00Z --out mlb-resolved.csv

# Track bets: we settle them when the games grade (Hobby+)
propline bets track bets.json          # JSON array, same fields as /v1/bets/settle
propline bets list --status settled
propline bets get 9012
propline bets untrack 9012

# Verified records: a public pick history at prop-line.com/record/<handle>
propline record show sharp_guy                 # anyone can read a record
propline record create --handle sharp_guy --name "Sharp Guy"
propline record pick picks.json                # before the game, at a real book price

# Manage webhook subscriptions (Streaming tier)
propline webhooks list
propline webhooks create --url https://example.com/hook --events line_movement,resolution --sport baseball_mlb
# Hear when 3+ books pull the same player pregame (a late scratch); drop --min-books-agreeing for every drop
propline webhooks create --url https://example.com/hook --events market_suspended --sport baseball_mlb --min-books-agreeing 3
propline webhooks deliveries 42
propline webhooks deliveries 42 --limit 200 --before-id 123456  # page backwards

# Catch up after an outage: replay from the last X-PropLine-Sequence you
# processed. Oldest-first, and it warns on stderr if anything after your
# cursor has already aged out of retention.
propline webhooks replay 42 --since-seq 4180
propline webhooks replay 42 --since-seq 4180 --all --json

# Or stream it live over a websocket instead of receiving POSTs.
# Line-delimited JSON on stdout with --json, so it pipes into jq.
# Reconnects and resumes from the last seq automatically.
propline stream 42 --since-seq 4180
propline stream 42 --json | jq -r '.data.player_name'

# NOTE: global flags (--json, --api-key, --base-url, --timeout) were silently
# ignored by every `webhooks <sub>` command before v0.31.1.
```

### Player game log / head-to-head

```bash
# Every raw box-score stat, per game — build L5/L10/L20 from these.
propline player-games baseball_mlb "Aaron Judge" --limit 10

# Last 5 MEETINGS with Boston (not the Boston games among his last 5).
propline player-games baseball_mlb "Aaron Judge" --limit 5 --opponent BOS \
  --stat-type hits,home_runs,rbis
```

## Commands

| Command | Description |
| --- | --- |
| `propline sports` | List available sports |
| `propline events <sport>` | List upcoming events for a sport |
| `propline odds <sport> [event_id]` | Bulk odds (no event_id) or per-event (with). `--period q1` (or `h1`/`p1`/`f5`/…) filters to game-period markets; `--bookmakers draftkings,fanduel` filters to specific books; `--links` adds each book's public event-page URL (Bovada/DK/FanDuel/BetMGM/Kalshi/Polymarket/Smarkets/ProphetX/Novig — also on `best-line`); `--volume` adds how much has traded on Kalshi, Polymarket and Novig. The per-event table has a TYPE column (`main` / `alt` / `N+` milestone rung); `--main-only` leaves out alternate lines and milestones, for a sport or one game. |
| `propline history <sport> <event_id>` | Historical line movement; supports `--from`/`--to`, `--relative-from`/`--relative-to`, `--interval`, `--changes-only`, `--period` (Hobby+) |
| `propline closing <sport> <event_id>` | Opening **and** closing line per (book, market, outcome) — CLV helper. Table shows OPEN / OPEN PRICE beside LINE / PRICE. `--period` accepted (Hobby+) |
| `propline clv <file>` | Grade **placed** bets against their closing lines. Takes a JSON array of bets (or `-` for stdin) and prints TOOK / CLOSE / CLV / VS DEVIG / ANCHOR / RESULT per bet plus a portfolio summary (Hobby+) |
| `propline settle <file>` | Settle **placed** bets, singles or parlays (`legs`): prints RESULT (won / lost / push / void / half_won / half_lost / pending / unmatched), ACTUAL and PROFIT per bet plus a summary. Settles at books and lines PropLine never stored (Hobby+) |
| `propline parlay <file>` | Fair price of a parlay across games (JSON array of legs), each leg's best price and book, and with `--price` the EV% of your offer (Hobby+) |
| `propline parlay-quote <file>` | A book's **own** price for one whole ticket, same-game groups plus picks from other games (JSON array of legs, each with `sport_key` and `event_id`). `--bookmaker` fanduel, novig or all (Hobby+) |
| `propline ids-lookup` | Find events with their score from `--book pinnacle --book-event-id ...`, `--espn` or `--mlb-game-pk` (free) |
| `propline sgp <sport> <event_id> <file>` | Price a same-game parlay at the **book's own** correlated odds (FanDuel, DraftKings, BetOnline, LowVig — `--bookmaker all` prints every book side by side). Takes a JSON array of legs named as `/odds` names them (or `-` for stdin); prints the SGP price beside the independent product and the correlation factor, then one row per leg with its stored / live price and the book's accept/refuse status. `--bookmaker` (Hobby+) |
| `propline sgp-quick <sport> <event_id>` | DraftKings' own ready-made same-game parlays for a game, with its real prices (pregame; prices Hobby+) |
| `propline scores <sport>` | Recent scores + status (soccer: stage, leg, extra time, penalties) |
| `propline futures <sport>` | Season-long futures — championship/division/conference winners, MVP + awards, season win totals across Bovada/FanDuel/DraftKings/BetMGM/Pinnacle/Kalshi (free) |
| `propline context <sport> <event_id>` | Game conditions a prop settles under — probable pitchers, lineup, home-plate umpire, first-pitch weather (free) |
| `propline movement <sport> <event_id>` | Line movement + steam detection across books — sharp-money signal (Hobby+) |
| `propline resolution-summary` | Graded-prop volume + per-sport breakdown (free) |
| `propline ids <sport> [--from YYYY-MM-DD --to YYYY-MM-DD]` | Event id crosswalk — ESPN, MLB gamePk and each book's own event id; --from/--to for past seasons (free) |
| `propline book-accuracy [--days N] [--sport KEY]` | How well each sportsbook prices player props vs the market (free) |
| `propline golf-leaderboard [player] [--tour pga]` | Live golf leaderboard; add a player for the score on every hole (free) |
| `propline golf-rounds <player> [--tour pga,liv] [--limit N]` | A golfer's completed rounds by tour + L5/L10/L20 averages (free) |
| `propline injuries <sport> [--team KC] [--status out,questionable]` | Current injury report for NFL, NCAAF, NBA, WNBA, NHL, MLB (free) |
| `propline lineups <sport> [--team BOS] [--event id]` | Lineups for NBA, NFL and NHL (`basketball_nba`, `football_nfl`, `hockey_nhl`) (free) |
| `propline lineups <sport> --date 2024-01-10` | Final rosters of a past game date (NBA from 2023-10-24) (free) |
| `propline lineups <sport> --history [--days 7] [--player name]` | Lineup changes over the last 1-90 days (free) |
| `propline plays <event_id> [--sport basketball_euroleague\|soccer_epl\|hockey_nhl\|baseball_mlb\|football_nfl\|football_ncaaf] [--period 4] [--types 2pt,3pt] [--player id]` | NBA, EuroLeague, NHL, MLB, NFL, college football play-by-play or soccer match events for one game (free) |
| `propline player-ids [sport] [--team BOS] [--search name]` | NBA player id crosswalk: our player_id, NBA personId, ESPN athlete id (free) |
| `propline injuries <sport> --history [--days 7] [--player name]` | Injury status changes over the last 1-90 days (free) |
| `propline splits <sport> [--event-id id] [--market spread]` | DraftKings betting splits: DraftKings customers' handle % and bets % per side (free) |
| `propline splits <sport> --history --event-id id` | DraftKings split changes for one game, oldest first (`--dk-event-id` also works) (free) |
| `propline referees <sport> [--search name] [--since YYYY-MM-DD]` | Referee card stats — cards per match, last and next match (32 soccer leagues, free) |
| `propline referees <sport> "<name>" [--limit N]` | One referee's matches with each team's cards (32 soccer leagues, free) |
| `propline coverage markets <sport> [--days N] [--periods]` | Markets each book prices on upcoming games, and on how many (free) |
| `propline coverage history <sport>` | When each book's odds history starts (free) |
| `propline live` | Every in-progress game across the major sports |
| `propline ev <sport> <event_id>` | Cross-book +EV vs no-vig fair line (Pro) |
| `propline projections <sport> <event_id>` | Market-implied consensus projection per (market, player) — the line where no-vig P(over) crosses 50%, median across books (Hobby+) |
| `propline win-probability <sport> [event_id]` | Each team's chance to win, from 3+ books' moneylines. `--history` for how it moved |
| `propline facts <sport> <event_id>` | Printable facts about a game's player props |
| `propline best-line <sport> <event_id>` | Cross-book line shopping — best price per (market, player, line) across all comparable books. `--markets` + `--bookmakers` filters (Hobby+) |
| `propline players <sport> <search>` | Search players by name fragment — stable `player_id` + every spelling the books use (free) |
| `propline player-history <sport> <player>` | Recent prop history for a player on a market. Accepts a name or `player_id`; `--main-line-only` drops alt-ladder rungs; the MAIN column marks the main line (M) and in-play line moves (*) |
| `propline player-games <sport> <player>` | Game log — a player's recent games with every raw box-score stat per game, one call instead of one per event. `--opponent BOS` for head-to-head (the limit applies after the filter, so it's the last N *meetings*); `--stat-type` to narrow. Raw-stat archive, so it includes games no book priced; accepts a `player_id` in place of the name (free) |
| `propline player-trends <sport> <player>` | Aggregated hit-rate trends per market — L5/L10/L20/L50 over/under splits + current streak. `--market <key>` to filter, `--dfs-odds-type <flavor>` to scope to a PrizePicks flavor (Pro full, Free redacted) |
| `propline export-resolved-props --sport <key>` | Bulk CSV export of resolved props (Pro) |
| `propline webhooks list / create / delete / test / deliveries` | Webhook management (Streaming) |

Run `propline <cmd> --help` for the full flag set on any command.

## Global flags

- `--api-key <key>` — overrides `PROPLINE_API_KEY`
- `--base-url <url>` — point at a self-hosted / staging deployment (default `https://api.prop-line.com/v1`)
- `--timeout <seconds>` — request timeout (default 15)
- `--json` — emit raw JSON instead of a table; pipe-friendly with `jq`

## Links

- **Website**: [prop-line.com](https://prop-line.com/?ref=cli)
- **Player props API** (markets, books, sports covered): [prop-line.com/player-props-api](https://prop-line.com/player-props-api?ref=cli)
- **API Docs**: [prop-line.com/docs](https://prop-line.com/docs?ref=cli)
- **Recipes** (code for common jobs): [prop-line.com/recipes](https://prop-line.com/recipes?ref=cli)
- **Odds API by sport and market** (live line, books, graded hit rate): [prop-line.com/odds-api](https://prop-line.com/odds-api?ref=cli)
- **Prop resolution** (every prop graded against the box score): [prop-line.com/prop-resolution-api](https://prop-line.com/prop-resolution-api?ref=cli)
- **Cross-book +EV**: [prop-line.com/ev](https://prop-line.com/ev?ref=cli)
- **Pricing**: [prop-line.com/pricing](https://prop-line.com/pricing?ref=cli)
- **Dashboard**: [prop-line.com/dashboard](https://prop-line.com/dashboard)
- **OpenAPI reference**: [api.prop-line.com/docs](https://api.prop-line.com/docs)
- **Node SDK** (what this wraps): [`npm install propline`](https://www.npmjs.com/package/propline)
- **Python SDK**: [`pip install propline`](https://pypi.org/project/propline/)

## License

MIT

### Grade your bets against the close

```bash
cat > bets.json <<'JSON'
[
  {"ref": "b1", "sport_key": "baseball_mlb", "event_id": 150791,
   "market": "batter_hits_runs_rbis", "bookmaker": "lowvig",
   "selection": "Drake Baldwin", "side": "Under", "point": 0.5,
   "price": 145, "stake": 1}
]
JSON

propline clv bets.json
```

```
1/1 matched
avg CLV +6.52% · vs de-vigged close +0.08% · beat the close 100% · -1u

REF  SELECTION            TOOK  CLOSE   CLV     VS DEVIG  ANCHOR    RESULT
b1   Drake Baldwin Under 0.5  +145   +130  +6.52%    +0.08%  pinnacle  lost
```

**Read the VS DEVIG column, not CLV.** `CLV` is price-vs-price — familiar,
but vig-blind, so it flatters a bet taken on the juicy side of a wide
market. `VS DEVIG` scores your price against the de-vigged close and is the
honest number; above they differ by 6.4 points on the same bet.

`ANCHOR` is the book whose closing pair the de-vig came from — the sharpest
book quoting that line, **not** the book you bet at. It reads `pending` when
the event has not started, in which case the "closing" price is just the
latest price and that row is excluded from the summary averages.

Unmatched bets show the reason in the CLOSE column rather than being
dropped — matching is fail-closed, so a bet that cannot be pinned to exactly
one stored outcome is refused instead of guessed at.

JSON in, JSON out: pipe with `-` and pass `--json` to keep it machine-readable.
CSV is deliberately not parsed — a naive split mangles quoted names like
`"Tatis Jr., Fernando"`, and grading the wrong bet is the failure this
endpoint exists to avoid. Convert with `jq`/`csvkit` first.
