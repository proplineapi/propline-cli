// PropLine CLI — terminal interface to the PropLine player props API.
// Wraps the `propline` Node SDK; no API surface of its own. Add new
// commands by importing a handler from ./commands.ts and registering
// it on the matching `program.command(...)` below.

import { Command, Option } from "commander";
import {
  cmdSports,
  cmdEvents,
  cmdOdds,
  cmdScores,
  cmdFutures,
  cmdContext,
  cmdMovement,
  cmdGrandSalami,
  cmdDailyGoalsTotal,
  cmdDfsPayouts,
  cmdResolutionSummary,
  cmdBookAccuracy,
  cmdGolfLeaderboard,
  cmdGolfRounds,
  cmdInjuries,
  cmdLineups,
  cmdPlays,
  cmdPlayerIds,
  cmdTeams,
  cmdStandings,
  cmdSeasonStats,
  cmdSplits,
  cmdReferees,
  cmdCoverageMarkets,
  cmdCoverageHistory,
  cmdIds,
  cmdLive,
  cmdEv,
  cmdProjections,
  cmdWinProbability,
  cmdFacts,
  cmdBestLine,
  cmdBetLink,
  cmdPlayers,
  cmdPlayerHistory,
  cmdPlayerGames,
  cmdPlayerTrends,
  cmdExportResolvedProps,
  cmdExportOddsHistory,
  cmdHistory,
  cmdDepthHistory,
  cmdClosing,
  cmdClv,
  cmdSettle,
  cmdIdsLookup,
  cmdParlay,
  cmdParlayQuote,
  cmdSgp,
  cmdSgpQuick,
  cmdWebhooksList,
  cmdBetsTrack,
  cmdBetsList,
  cmdBetsGet,
  cmdBetsUntrack,
  cmdRecordShow,
  cmdSlipShare,
  cmdSlipShow,
  cmdSlipList,
  cmdSlipDelete,
  cmdRecordCreate,
  cmdRecordMe,
  cmdRecordPick,
  cmdWebhooksCreate,
  cmdWebhooksDelete,
  cmdWebhooksTest,
  cmdWebhooksDeliveries,
  cmdWebhooksReplay,
  cmdStream,
} from "./commands.js";

export const VERSION = "0.77.0";

const program = new Command();

program
  .name("propline")
  .description(
    "PropLine CLI — query live odds, scores, +EV plays, prop resolution, and webhooks from the terminal.",
  )
  .version(VERSION)
  // Global flags. Each command resolves these via its own options object
  // (commander merges parent options into action callbacks for us via
  // .opts({ from: 'parent' }), but easier to just pull from this.parent
  // explicitly to stay strict-typed-friendly).
  .addOption(
    new Option("--api-key <key>", "PropLine API key").env("PROPLINE_API_KEY"),
  )
  .addOption(
    new Option(
      "--base-url <url>",
      "API base URL (default https://api.prop-line.com/v1)",
    ),
  )
  .addOption(
    new Option(
      "--timeout <seconds>",
      "Request timeout in seconds (default 15)",
    ).argParser((v) => parseInt(v, 10)),
  )
  .addOption(new Option("--json", "Emit raw JSON instead of a table"))
  .showHelpAfterError();

// Helper to merge global + command-local options into the flat shape
// the handlers expect. Keeps each command call site terse.
function gather(cmd: Command): Record<string, unknown> {
  // Walk the WHOLE ancestor chain, not just one level. The global flags
  // (--api-key, --base-url, --timeout, --json) live on `program`, so a
  // one-level lookup only reaches them for top-level commands. Every
  // `webhooks <sub>` command is two levels deep and silently dropped all
  // four: `propline webhooks deliveries 42 --json` printed a table, and
  // `--api-key` on the command line was ignored in favour of the env var.
  // Nothing errored — the flags just did nothing, which is why it survived
  // (found 2026-08-31 while smoke-testing `webhooks replay`).
  //
  // Nearest ancestor wins, so a command-local option can still shadow a
  // global of the same name.
  const chain: Record<string, unknown>[] = [];
  for (let c: Command | null = cmd; c; c = c.parent) {
    chain.unshift(c.opts());
  }
  return Object.assign({}, ...chain) as Record<string, unknown>;
}

/* ── sports ─────────────────────────────────────────────────────────── */

program
  .command("sports")
  .description("List available sports")
  .action(function (this: Command) {
    return cmdSports(gather(this));
  });

/* ── events ─────────────────────────────────────────────────────────── */

program
  .command("events")
  .argument("<sport>", "sport key (e.g. baseball_mlb)")
  .description("List upcoming events for a sport")
  .action(function (this: Command, sport: string) {
    return cmdEvents(sport, gather(this));
  });

/* ── ids ────────────────────────────────────────────────────────────── */

program
  .command("ids")
  .argument("<sport>", "sport key (e.g. baseball_mlb)")
  .description("Event id crosswalk: ESPN, MLB gamePk and each book's own event id (free)")
  .option("--from <date>", "start date YYYY-MM-DD (UTC); with --to lists past events (up to 400 days)")
  .option("--to <date>", "end date YYYY-MM-DD (UTC)")
  .action(function (this: Command, sport: string) {
    return cmdIds(sport, gather(this) as never);
  });

program
  .command("ids-lookup")
  .option("--book <key>", "book whose event id you hold, e.g. pinnacle")
  .option("--book-event-id <ids>", "that book's event id(s), comma-separated")
  .option("--espn <ids>", "ESPN event id(s), comma-separated")
  .option("--mlb-game-pk <ids>", "MLB gamePk(s), comma-separated")
  .description("Find events (with score) from a book, ESPN or MLB id (free)")
  .action(function (this: Command) {
    return cmdIdsLookup(gather(this) as never);
  });

/* ── odds ───────────────────────────────────────────────────────────── */

program
  .command("odds")
  .argument("<sport>", "sport key (e.g. baseball_mlb)")
  .argument("[event_id]", "specific event id (omit for bulk odds)")
  .option(
    "-m, --markets <list>",
    "comma-separated market keys (e.g. h2h,spreads,totals or player_points)",
  )
  .option(
    "-b, --bookmakers <list>",
    "comma-separated bookmaker keys (e.g. draftkings,fanduel). Omit for all books",
  )
  .option(
    "-p, --period <codes>",
    "game-period filter: q1..q4, h1/h2, p1..p3, i1..i9, f3/f5/f7 (comma-separated, or 'all'). Omit for full-game only",
  )
  .option(
    "--links",
    "include each book's public event-page URL (Bovada/DK/FanDuel/BetMGM/Kalshi/Polymarket/Smarkets/ProphetX/Novig)",
  )
  .option(
    "--book-ids",
    "include each book's own ids (book_event_id per book, book_outcome_id per outcome) for joining onto a book's native feed — Kalshi ships its event + per-contract tickers. Best with --json",
  )
  .option(
    "--fees",
    "add price_after_fees (price after the venue's published fee) on exchanges and prediction markets. Best with --json",
  )
  .option(
    "--volume",
    "add traded_volume (how much has traded so far) on Kalshi, Polymarket and Novig. Best with --json",
  )
  .option(
    "--main-only",
    "only each book's main line, for a sport or one game (leaves out alternate lines and N+ milestone rungs)",
  )
  .description("Get current odds across all books")
  .action(function (this: Command, sport: string, eventId: string | undefined) {
    return cmdOdds(sport, eventId, gather(this));
  });

/* ── scores ─────────────────────────────────────────────────────────── */

program
  .command("scores")
  .argument("<sport>", "sport key")
  .option(
    "-d, --days-from <n>",
    "days back to include (default 3, max 30)",
    (v) => parseInt(v, 10),
  )
  .option("--date-from <day>", "first day YYYY-MM-DD for older games (31 days max per call)")
  .option("--date-to <day>", "last day YYYY-MM-DD, inclusive")
  .description("Get game scores and status")
  .action(function (this: Command, sport: string) {
    return cmdScores(sport, gather(this));
  });

/* ── futures ─────────────────────────────────────────────────────────── */

program
  .command("futures")
  .argument("<sport>", "sport key")
  .description(
    "Season-long futures — championship/division/conference winners, MVP + awards, season win totals across books (free)",
  )
  .action(function (this: Command, sport: string) {
    return cmdFutures(sport, gather(this));
  });

/* ── context ─────────────────────────────────────────────────────────── */

program
  .command("context")
  .argument("<sport>", "sport key")
  .argument("<event_id>", "event id")
  .description(
    "Game context an event plays under — probable pitchers, lineup, umpire, weather (free)",
  )
  .action(function (this: Command, sport: string, eventId: string) {
    return cmdContext(sport, eventId, gather(this));
  });

/* ── movement ────────────────────────────────────────────────────────── */

program
  .command("movement")
  .argument("<sport>", "sport key")
  .argument("<event_id>", "event id")
  .option("-m, --markets <list>", "comma-separated market keys (default h2h,spreads,totals)")
  .option(
    "-b, --bookmakers <list>",
    "comma-separated bookmaker keys (e.g. draftkings,fanduel). Omit for all books",
  )
  .option(
    "-p, --period <codes>",
    "game-period filter: q1..q4, h1/h2, p1..p3, i1..i9, f3/f5/f7 (comma-separated, or 'all'). Omit for full-game only",
  )
  .description("Line movement + steam detection across books (Hobby+)")
  .action(function (this: Command, sport: string, eventId: string) {
    return cmdMovement(sport, eventId, gather(this));
  });

/* ── grand-salami ────────────────────────────────────────────────────── */

program
  .command("grand-salami")
  .option(
    "--date <YYYY-MM-DD>",
    "UTC date (defaults to today)",
  )
  .description("MLB synthetic Grand Salami — total runs + per-book line")
  .action(function (this: Command) {
    return cmdGrandSalami(gather(this));
  });

/* ── daily-goals-total ───────────────────────────────────────────────── */

program
  .command("daily-goals-total")
  .option(
    "--date <YYYY-MM-DD>",
    "UTC date (defaults to today)",
  )
  .description("NHL synthetic Daily Goals Total — total goals + per-book line")
  .action(function (this: Command) {
    return cmdDailyGoalsTotal(gather(this));
  });

/* ── resolution-summary ──────────────────────────────────────────────── */

program
  .command("resolution-summary")
  .option(
    "-d, --days <n>",
    "look-back window, 1-90 (default 30)",
    (v) => parseInt(v, 10),
  )
  .description("Graded-prop volume + per-sport breakdown (free)")
  .action(function (this: Command) {
    return cmdResolutionSummary(gather(this));
  });

/* ── book-accuracy ───────────────────────────────────────────────────── */

program
  .command("book-accuracy")
  .option(
    "-d, --days <n>",
    "look-back window, 7-120 (default 30)",
    (v) => parseInt(v, 10),
  )
  .option("-s, --sport <key>", "limit to one sport key, e.g. baseball_mlb")
  .option("--game-lines", "score moneylines, spreads and totals instead of props")
  .description("How well each sportsbook prices player props vs the market (free)")
  .action(function (this: Command) {
    return cmdBookAccuracy(gather(this));
  });

/* ── golf-leaderboard ────────────────────────────────────────────────── */

program
  .command("golf-leaderboard [player]")
  .option("-t, --tour <tour>", "pga (default), dp_world, liv, lpga, korn_ferry or champions")
  .option("-e, --event <id>", "ESPN event id of a past tournament")
  .option("-n, --limit <n>", "players to show (default 30)", (v) => parseInt(v, 10))
  .description("Live golf leaderboard; add a player for the score on every hole (free)")
  .action(function (this: Command, player: string | undefined) {
    return cmdGolfLeaderboard(player, gather(this));
  });

/* ── golf-rounds ─────────────────────────────────────────────────────── */

program
  .command("golf-rounds <player>")
  .option("-t, --tour <tours>", "comma-separated: pga, dp_world, liv, lpga, korn_ferry, champions")
  .option("-n, --limit <n>", "rounds to show, 1-200 (default 20)", (v) => parseInt(v, 10))
  .option("--since <date>", "only rounds on or after YYYY-MM-DD")
  .description("A golfer's completed rounds by tour + L5/L10/L20 averages (free)")
  .action(function (this: Command, player: string) {
    return cmdGolfRounds(player, gather(this));
  });

/* ── injuries ────────────────────────────────────────────────────────── */

program
  .command("injuries <sport>")
  .option("-t, --team <team>", "team name or abbreviation, e.g. KC")
  .option(
    "-s, --status <codes>",
    "comma-separated: out, doubtful, questionable, probable, day_to_day, injured_list, suspended, other",
  )
  .option("--history", "show status changes instead of the current report")
  .option("-d, --days <n>", "with --history: 1-90 days (default 7)", (v) => parseInt(v, 10))
  .option("-p, --player <name>", "with --history: filter by player name")
  .description("Injury report for NFL, NCAAF, NBA, WNBA, NHL, MLB (free)")
  .action(function (this: Command, sport: string) {
    return cmdInjuries(sport, gather(this));
  });

/* ── splits ──────────────────────────────────────────────────────────── */

program
  .command("splits <sport>")
  .option("--event-id <id>", "only this PropLine event id", (v) => parseInt(v, 10))
  .option("--dk-event-id <id>", "with --history: DraftKings event id")
  .option("-m, --market <market>", "moneyline, spread or total")
  .option("--history", "show split changes for one game (needs --event-id or --dk-event-id)")
  .description("DraftKings betting splits: DraftKings customers' handle % and bets % per side (free)")
  .action(function (this: Command, sport: string) {
    return cmdSplits(sport, gather(this));
  });

/* ── plays ──────────────────────────────────────────────────────────── */

program
  .command("plays <event_id>")
  .option("-s, --sport <sport>", "basketball_nba (default), basketball_euroleague, basketball_eurocup, hockey_nhl, baseball_mlb, football_nfl, football_ncaaf or a soccer league")
  .option("-q, --period <n>", "only this period (5+ = overtime; the inning on MLB)", (v) => parseInt(v, 10))
  .option("--types <list>", "comma-separated play types, e.g. 2pt,3pt,freethrow")
  .option("-p, --player <id>", "only plays involving this player id (nba:… or nhl:…)")
  .description("NBA, EuroLeague, NHL, MLB, NFL, college football play-by-play or soccer match events (free)")
  .action(function (this: Command, eventId: string) {
    return cmdPlays(eventId, gather(this));
  });

/* ── lineups ─────────────────────────────────────────────────────────── */

program
  .command("lineups <sport>")
  .option("-t, --team <team>", "team name or abbreviation, e.g. BOS")
  .option("-e, --event <id>", "only this PropLine event id", (v) => parseInt(v, 10))
  .option("--date <date>", "a past game date, YYYY-MM-DD (NBA from 2023-10-24)")
  .option("--history", "show lineup changes instead of the current lineups")
  .option("-d, --days <n>", "with --history: 1-90 days (default 7)", (v) => parseInt(v, 10))
  .option("-p, --player <name>", "with --history: filter by player name")
  .description("Lineups for NBA, NFL and NHL: starters, inactives, scratches (free)")
  .action(function (this: Command, sport: string) {
    return cmdLineups(sport, gather(this));
  });

/* ── player ids ───────────────────────────────────────────────────────── */

program
  .command("player-ids [sport]")
  .option("-t, --team <team>", "team name or abbreviation, e.g. BOS")
  .option("-s, --search <name>", "filter by player name")
  .description("NBA / NFL player id crosswalk: player_id, ESPN athlete id, jersey, position (free)")
  .action(function (this: Command, sport: string | undefined) {
    return cmdPlayerIds(sport ?? "basketball_nba", gather(this));
  });

/* ── teams ────────────────────────────────────────────────────────────── */

program
  .command("teams <sport>")
  .option("-s, --search <name>", "filter by team name or key")
  .description("Team list: team_key, name, team_id, logo URL (free)")
  .action(function (this: Command, sport: string) {
    return cmdTeams(sport, gather(this));
  });

/* ── standings + season stats ─────────────────────────────────────────── */

program
  .command("standings <sport>")
  .option("--season <season>", "e.g. 2026 or 2026-27 (default: current)")
  .description("League standings: record, home / road, streak (free)")
  .action(function (this: Command, sport: string) {
    return cmdStandings(sport, gather(this));
  });

program
  .command("season-stats <sport> <player>")
  .option("--season <season>", "e.g. 2026 or 2026-27 (default: latest played)")
  .option("--season-type <type>", "regular (default), preseason, play_in, postseason")
  .option("--opponent <team>", "only games against this team")
  .option("--last <n>", "only the most recent N games (max 100)", (v) => parseInt(v, 10))
  .description("A player's season averages, totals and rates (free)")
  .action(function (this: Command, sport: string, player: string) {
    return cmdSeasonStats(sport, player, gather(this));
  });

/* ── referees ─────────────────────────────────────────────────────────── */

program
  .command("referees <sport> [name]")
  .option("--search <text>", "without a name: filter referees by name substring")
  .option("--since <date>", "only matches on or after YYYY-MM-DD")
  .option("--until <date>", "only matches before YYYY-MM-DD")
  .option("-l, --limit <n>", "with a name: max matches, 1-500 (default 100)", (v) => parseInt(v, 10))
  .description("Referee card stats, or one referee's matches (32 soccer leagues, free)")
  .action(function (this: Command, sport: string, name: string | undefined) {
    return cmdReferees(sport, name, gather(this));
  });

/* ── coverage ─────────────────────────────────────────────────────────── */

const coverage = program.command("coverage").description("Which markets each book prices, and when its history starts (free)");

coverage
  .command("markets <sport>")
  .option("-d, --days <n>", "games starting in the next N days, 1-7 (default 3)", (v) => parseInt(v, 10))
  .option("--periods", "include quarter / half / inning markets")
  .description("Per book: markets priced on upcoming games, and on how many")
  .action(function (this: Command, sport: string) {
    return cmdCoverageMarkets(sport, gather(this));
  });

coverage
  .command("history <sport>")
  .description("Per book: when its odds history starts for a sport")
  .action(function (this: Command, sport: string) {
    return cmdCoverageHistory(sport, gather(this));
  });

/* ── dfs-payouts ─────────────────────────────────────────────────────── */

program
  .command("dfs-payouts")
  .option(
    "--leg-win-prob <p>",
    "assumed per-leg win prob 0-1 (adds expected return + +EV flag)",
    (v) => parseFloat(v),
  )
  .description("PrizePicks Power/Flex payout schedule + per-leg breakeven (free)")
  .action(function (this: Command) {
    return cmdDfsPayouts(gather(this));
  });

/* ── live ───────────────────────────────────────────────────────────── */

program
  .command("live")
  .description(
    "Show every in-progress game across the major sports (score + period)",
  )
  .action(function (this: Command) {
    return cmdLive(gather(this));
  });

/* ── ev ─────────────────────────────────────────────────────────────── */

program
  .command("ev")
  .argument("<sport>", "sport key")
  .argument("<event_id>", "event id")
  .option("-m, --markets <list>", "comma-separated market keys")
  .option(
    "-b, --bookmakers <list>",
    "comma-separated bookmaker keys (e.g. draftkings,fanduel) — price only your books; never changes the fair-line anchor",
  )
  .option(
    "--plus",
    "show only +EV outcomes (filter rows where ev_pct > 0)",
    false,
  )
  .option(
    "--devig <method>",
    "de-vig method for the fair line: multiplicative (default) or shin (corrects the favourite-longshot bias on longshot props)",
  )
  .option(
    "--fair-source <list>",
    "anchor book(s), tried in order per line: pinnacle, polymarket, kalshi, bovada, smarkets (default order when omitted); or 'consensus' alone for the median no-vig line across 3+ fresh books (opt-in, not a proven better anchor)",
  )
  .option(
    "--max-age <seconds>",
    "drop quoted prices the book has not delivered within this many seconds (the fair line is unaffected)",
  )
  .description("Cross-book +EV against a sharp no-vig fair line (Pro tier)")
  .action(function (this: Command, sport: string, eventId: string) {
    return cmdEv(sport, eventId, gather(this));
  });

/* ── win-probability + facts ────────────────────────────────────────── */

program
  .command("win-probability")
  .argument("<sport>", "sport key")
  .argument("[event_id]", "event id (omit for every listed game)")
  .option("--history", "how it moved over time (needs an event id)")
  .option("--interval <step>", "history step: 30s, 1m, 5m, 15m, 30m, 1h")
  .description(
    "Each team's chance to win, from the median of 3+ books' moneylines (Hobby+)",
  )
  .action(function (this: Command, sport: string, eventId?: string) {
    return cmdWinProbability(sport, eventId, gather(this));
  });

program
  .command("facts")
  .argument("<sport>", "sport key")
  .argument("<event_id>", "event id")
  .option("-m, --markets <list>", "comma-separated market keys")
  .option("-p, --player <name>", "one player's name or player_id")
  .description("Printable facts about a game's player props (Hobby+)")
  .action(function (this: Command, sport: string, eventId: string) {
    return cmdFacts(sport, eventId, gather(this));
  });

/* ── projections ────────────────────────────────────────────────────── */

program
  .command("projections")
  .argument("<sport>", "sport key")
  .argument("<event_id>", "event id")
  .option("-m, --markets <list>", "comma-separated market keys")
  .description(
    "Market-implied consensus projection per (market, player) — the line where the no-vig P(over) crosses 50%, median across books (Hobby+)",
  )
  .action(function (this: Command, sport: string, eventId: string) {
    return cmdProjections(sport, eventId, gather(this));
  });

/* ── best-line ──────────────────────────────────────────────────────── */

program
  .command("best-line")
  .argument("<sport>", "sport key")
  .argument("<event_id>", "event id")
  .option("-m, --markets <list>", "comma-separated market keys")
  .option(
    "-b, --bookmakers <list>",
    "comma-separated bookmaker keys (e.g. draftkings,fanduel) — shop only your books",
  )
  .option(
    "--links",
    "include each book's public event-page URL per price row (click out to the book)",
  )
  .description(
    "Cross-book line shopping: best price per (market, player, line) across all comparable books (Hobby+)",
  )
  .action(function (this: Command, sport: string, eventId: string) {
    return cmdBestLine(sport, eventId, gather(this) as never);
  });

program
  .command("bet-link")
  .argument("<outcome_ids>", "comma-separated PropLine outcome ids, all at one book")
  .description(
    "One bet-slip link with several legs (DraftKings, FanDuel or Fanatics). The book may still refuse the combination",
  )
  .action(function (this: Command, outcomeIds: string) {
    return cmdBetLink(outcomeIds, gather(this));
  });

/* ── history ────────────────────────────────────────────────────────── */

program
  .command("history")
  .argument("<sport>", "sport key")
  .argument("<event_id>", "event id")
  .option("-m, --markets <list>", "comma-separated market keys (default h2h,spreads,totals)")
  .option("--from <iso>", "ISO timestamp; only include snapshots at or after")
  .option("--to <iso>", "ISO timestamp; only include snapshots at or before")
  .option(
    "--relative-from <offset>",
    "offset relative to commence_time, e.g. -3h, -30m, -90s",
  )
  .option(
    "--relative-to <offset>",
    "offset relative to commence_time, e.g. -1m, 0",
  )
  .option(
    "--interval <bucket>",
    "downsample to one snapshot per bucket: 30s|1m|5m|15m|30m|1h",
  )
  .option("--changes-only", "drop snapshots whose (price, point) match the previous one", false)
  .option(
    "-b, --bookmakers <list>",
    "comma-separated bookmaker keys (e.g. draftkings,fanduel). Omit for all books",
  )
  .option(
    "-p, --period <codes>",
    "game-period filter: q1..q4, h1/h2, p1..p3, i1..i9, f3/f5/f7 (comma-separated, or 'all'). Omit for full-game only",
  )
  .description("Historical line movement for an event with period filters (Hobby+)")
  .action(function (this: Command, sport: string, eventId: string) {
    return cmdHistory(sport, eventId, gather(this) as never);
  });

/* ── depth-history ──────────────────────────────────────────────────── */

program
  .command("depth-history")
  .argument("<sport>", "sport key")
  .argument("<event_id>", "event id")
  .option("-m, --markets <list>", "comma-separated market keys (default h2h,spreads,totals)")
  .option("-b, --bookmakers <list>", "kalshi,polymarket,polymarket_us,prophetx (default all four)")
  .option("--from <iso>", "ISO timestamp; states at or after (use the printed --from to page)")
  .option("--to <iso>", "ISO timestamp; states at or before")
  .option("--interval <bucket>", "last state per bucket: 30s|1m|5m|15m|30m|1h")
  .option("-p, --period <codes>", "game-period filter, or 'all'")
  .option("-l, --limit <n>", "states per page (default 5000, max 20000)", (v) => parseInt(v, 10))
  .description("Order-book depth history on the exchanges: price, size and levels over time (Hobby+)")
  .action(function (this: Command, sport: string, eventId: string) {
    return cmdDepthHistory(sport, eventId, gather(this) as never);
  });

/* ── closing ────────────────────────────────────────────────────────── */

program
  .command("clv")
  .argument("<file>", 'JSON file of placed bets, or "-" for stdin')
  .description("Grade placed bets against their closing lines — CLV (Hobby+)")
  .action(function (this: Command, file: string) {
    return cmdClv(file, gather(this) as never);
  });

/* ── settle ─────────────────────────────────────────────────────────── */

program
  .command("settle")
  .argument("<file>", 'JSON file of placed bets (singles or parlays with "legs"), or "-" for stdin')
  .description("Settle placed bets: won / lost / push / void / half results, with payout (Hobby+)")
  .action(function (this: Command, file: string) {
    return cmdSettle(file, gather(this) as never);
  });

/* ── parlay ─────────────────────────────────────────────────────────── */

program
  .command("parlay")
  .argument("<file>", 'JSON array of legs, or "-" for stdin')
  .option("--price <american>", "parlay price you were offered, for its EV%")
  .description("Fair price of a parlay across games and each book's price (Hobby+)")
  .action(function (this: Command, file: string) {
    return cmdParlay(file, gather(this) as never);
  });

program
  .command("parlay-quote")
  .argument(
    "<file>",
    'JSON array of legs (sport_key, event_id, market, name, description, point, period, team, or book_outcome_id), or "-" for stdin',
  )
  .option("-B, --bookmaker <key>", "fanduel, novig, or all for both", "fanduel")
  .description("A book's own price for a whole ticket: same-game groups plus other games (Hobby+)")
  .action(function (this: Command, file: string) {
    return cmdParlayQuote(file, gather(this) as never);
  });

/* ── sgp ────────────────────────────────────────────────────────────── */

program
  .command("sgp")
  .argument("<sport>", "sport key")
  .argument("<event_id>", "event id")
  .argument(
    "<file>",
    'JSON file of legs (market, name, description, point, period, team for a team total, or book_outcome_id), or "-" for stdin',
  )
  .option("-B, --bookmaker <key>", "book to price at: fanduel, draftkings, betonlineag, lowvig — or all (every book side by side)", "fanduel")
  .description("Price a same-game parlay at the book's own correlated odds (Hobby+)")
  .action(function (this: Command, sport: string, eventId: string, file: string) {
    return cmdSgp(sport, eventId, file, gather(this) as never);
  });

program
  .command("sgp-quick")
  .argument("<sport>", "sport key")
  .argument("<event_id>", "event id")
  .description("DraftKings' own ready-made same-game parlays with its real prices (pregame; prices Hobby+)")
  .action(function (this: Command, sport: string, eventId: string) {
    return cmdSgpQuick(sport, eventId, gather(this) as never);
  });

/* ── closing ────────────────────────────────────────────────────────── */

program
  .command("closing")
  .argument("<sport>", "sport key")
  .argument("<event_id>", "event id")
  .option("-m, --markets <list>", "comma-separated market keys (default h2h,spreads,totals)")
  .option(
    "-b, --bookmakers <list>",
    "comma-separated bookmaker keys (e.g. draftkings,fanduel). Omit for all books",
  )
  .option(
    "-p, --period <codes>",
    "game-period filter: q1..q4, h1/h2, p1..p3, i1..i9, f3/f5/f7 (comma-separated, or 'all'). Omit for full-game only",
  )
  .description("Closing line per (book, market, outcome) — CLV helper (Hobby+)")
  .action(function (this: Command, sport: string, eventId: string) {
    return cmdClosing(sport, eventId, gather(this) as never);
  });

/* ── players (search) ───────────────────────────────────────────────── */

program
  .command("players")
  .argument("<sport>", "sport key")
  .argument("<search>", 'name fragment (e.g. "judge")')
  .option("-l, --limit <n>", "max players (1-100, default 25)", (v) =>
    parseInt(v, 10),
  )
  .description(
    "Search players by name — stable player_id + every spelling the books use (free)",
  )
  .action(function (this: Command, sport: string, search: string) {
    return cmdPlayers(sport, search, gather(this) as never);
  });

/* ── player-history ─────────────────────────────────────────────────── */

program
  .command("player-history")
  .argument("<sport>", "sport key")
  .argument("<player>", 'player name or player_id (quote if it contains spaces — e.g. "Aaron Judge" or mlb:592450)')
  .requiredOption(
    "-m, --market <key>",
    "market key (required — e.g. pitcher_strikeouts)",
  )
  .option("-b, --bookmaker <key>", "filter to a single book (e.g. draftkings)")
  .option("-l, --limit <n>", "max entries (1-100, default 20)", (v) =>
    parseInt(v, 10),
  )
  .option(
    "--main-line-only",
    "only each book's main line (drops alt-ladder rungs)",
  )
  .description("Recent prop history for a player on a market (Pro full, Free redacted)")
  .action(function (this: Command, sport: string, player: string) {
    return cmdPlayerHistory(sport, player, gather(this) as never);
  });

/* ── player-games ───────────────────────────────────────────────────── */

program
  .command("player-games")
  .argument("<sport>", "sport key")
  .argument("<player>", 'player name (quote if it contains spaces — e.g. "Aaron Judge") or a player_id (e.g. mlb:592450)')
  .option("-l, --limit <n>", "games to return (1-100, default 20)", (v) =>
    parseInt(v, 10),
  )
  .option(
    "-o, --opponent <team>",
    'head-to-head filter — name, nickname or abbreviation ("BOS"); the limit applies after it, so this is the last N MEETINGS',
  )
  .option(
    "--stat-type <names>",
    "comma-separated stat names to return (default: all)",
  )
  .description(
    "Player game log — recent games with every raw box-score stat per game (free)",
  )
  .action(function (this: Command, sport: string, player: string) {
    return cmdPlayerGames(sport, player, gather(this) as never);
  });

/* ── player-trends ──────────────────────────────────────────────────── */

program
  .command("player-trends")
  .argument("<sport>", "sport key")
  .argument("<player>", 'player name or player_id (quote if it contains spaces — e.g. "Aaron Judge" or mlb:592450)')
  .option(
    "-m, --market <key>",
    "filter to a single market key (e.g. batter_total_bases)",
  )
  .option(
    "--dfs-odds-type <flavor>",
    "PrizePicks flavor to compute trends against (standard | goblin | demon)",
  )
  .description(
    "Aggregated hit-rate trends per market — L5/L10/L20/L50 over/under splits + current streak (Pro full, Free redacted)",
  )
  .action(function (this: Command, sport: string, player: string) {
    return cmdPlayerTrends(sport, player, gather(this) as never);
  });

/* ── export-resolved-props ──────────────────────────────────────────── */

program
  .command("export-resolved-props")
  .requiredOption("--sport <key>", "sport key (required)")
  .option("--market <key>", "filter by market key")
  .option("--bookmaker <key>", "filter by bookmaker key")
  .option("--since <iso>", "ISO datetime lower bound on resolved_at")
  .option("--until <iso>", "ISO datetime upper bound on resolved_at")
  .option(
    "--out <path>",
    "write CSV to this path (default: stream CSV to stdout)",
  )
  .description("Bulk CSV export of resolved props (Pro tier)")
  .action(function (this: Command) {
    return cmdExportResolvedProps(gather(this) as never);
  });

/* ── export-odds-history ────────────────────────────────────────────── */

program
  .command("export-odds-history")
  .requiredOption("--sport <key>", "sport key (required)")
  .option("--market <key>", "filter by market key")
  .option("--bookmaker <key>", "filter by bookmaker key")
  .option("--since <iso>", "ISO datetime lower bound on recorded_at")
  .option("--until <iso>", "ISO datetime upper bound on recorded_at")
  .option(
    "--out <path>",
    "write CSV to this path (default: stream CSV to stdout)",
  )
  .description(
    "Bulk CSV export of the full line-movement tick history (Backfill pass / Enterprise). Large — page month-by-month with --since/--until.",
  )
  .action(function (this: Command) {
    return cmdExportOddsHistory(gather(this) as never);
  });

/* ── bets (tracking) ────────────────────────────────────────────────── */

const bets = program
  .command("bets")
  .description("Track bets: PropLine settles them when the games grade (Hobby+)");

bets
  .command("track")
  .argument("<file>", "JSON file holding an array of bets ('-' for stdin)")
  .description("Register bets to be settled (and pushed as bet_settled webhooks)")
  .action(function (this: Command, file: string) {
    return cmdBetsTrack(file, gather(this));
  });

bets
  .command("list")
  .option("--status <status>", "open | settled | expired")
  .option("--since <iso>", "only bets settled or regraded at or after this time")
  .option("-l, --limit <n>", "max bets (default 100, max 500)", (v) => parseInt(v, 10))
  .option("--before-id <id>", "page backwards from this bet id", (v) => parseInt(v, 10))
  .description("List tracked bets, newest first")
  .action(function (this: Command) {
    return cmdBetsList(gather(this) as never);
  });

bets
  .command("get")
  .argument("<id>", "bet id")
  .description("Show one tracked bet")
  .action(function (this: Command, id: string) {
    return cmdBetsGet(id, gather(this));
  });

bets
  .command("untrack")
  .argument("<id>", "bet id")
  .description("Stop tracking a bet")
  .action(function (this: Command, id: string) {
    return cmdBetsUntrack(id, gather(this));
  });

// bet slips

const slip = program
  .command("slip")
  .description("Share tracked bets with one public link (live score, stat vs line, result)");

slip
  .command("share")
  .option("--bets <ids>", "comma-separated bet ids (default: your open bets)")
  .option("--title <text>", "heading shown on the slip")
  .description("Make a share link (Hobby+)")
  .action(function (this: Command) {
    return cmdSlipShare(gather(this) as never);
  });

slip
  .command("show")
  .argument("<id>", "slip id")
  .description("Show a shared slip with live status (no key needed)")
  .action(function (this: Command, id: string) {
    return cmdSlipShow(id, gather(this));
  });

slip
  .command("list")
  .description("Your slips")
  .action(function (this: Command) {
    return cmdSlipList(gather(this));
  });

slip
  .command("delete")
  .argument("<id>", "slip id")
  .description("Take a share link down")
  .action(function (this: Command, id: string) {
    return cmdSlipDelete(id, gather(this));
  });

/* ── verified records ───────────────────────────────────────────────── */

const record = program
  .command("record")
  .description("Verified records: a public, graded pick history");

record
  .command("show")
  .argument("<handle>", "the record's handle")
  .option("-l, --limit <n>", "picks to show (default 100, max 200)", (v) => parseInt(v, 10))
  .description("Show a tipster's public verified record")
  .action(function (this: Command, handle: string) {
    return cmdRecordShow(handle, gather(this) as never);
  });

record
  .command("create")
  .option("--handle <handle>", "3-30 chars, a-z 0-9 _ - (required the first time, then fixed)")
  .option("--name <name>", "display name")
  .option("--bio <text>", "one line, up to 160 characters")
  .description("Create your record, or edit its name / bio (Hobby+)")
  .action(function (this: Command) {
    return cmdRecordCreate(gather(this) as never);
  });

record
  .command("me")
  .description("Show your record profile and link")
  .action(function (this: Command) {
    return cmdRecordMe(gather(this));
  });

record
  .command("pick")
  .argument("<file>", "JSON file holding an array of picks ('-' for stdin)")
  .description("Add verified picks to your record (cannot be undone)")
  .action(function (this: Command, file: string) {
    return cmdRecordPick(file, gather(this));
  });

/* ── webhooks ───────────────────────────────────────────────────────── */

const webhooks = program.command("webhooks").description("Manage webhook subscriptions (Streaming tier)");

webhooks
  .command("list")
  .description("List your webhook subscriptions")
  .action(function (this: Command) {
    return cmdWebhooksList(gather(this));
  });

webhooks
  .command("create")
  .requiredOption("--url <url>", "HTTPS endpoint that will receive POSTs")
  .option(
    "--events <list>",
    "comma-separated event types: line_movement,resolution,steam,market_suspended,market_reopened,ev,line_added,line_pulled,availability,stat_update,play (default: all except line_added/line_pulled, which are opt-in; play = live NBA play-by-play)",
  )
  .option("--sport <key>", "filter to a single sport")
  .option("--market <key>", "filter to a single market key")
  .option("--player <name>", "filter to a player name (case-insensitive substring)")
  .option(
    "--bookmakers <list>",
    "filter to comma-separated book keys, same vocabulary as ?bookmakers= (e.g. draftkings,fanduel); steam events are cross-book and unaffected",
  )
  .option(
    "--event-id <id>",
    "filter to one event id (numeric)",
    (v) => parseInt(v, 10),
  )
  .option(
    "--min-price-change-pct <n>",
    "minimum % change in American odds to fire a line_movement",
    (v) => parseFloat(v),
  )
  .option(
    "--min-steam-score <n>",
    "minimum 0-100 steam score to fire a steam event",
    (v) => parseFloat(v),
  )
  .option(
    "--pregame-only",
    "stop price events once the game has started (graded results still arrive)",
  )
  .option(
    "--min-books-agreeing <n>",
    "market_suspended only: books that must have pulled the same player/market before you hear it (unset = every drop, 3 = late scratches)",
    (v) => parseInt(v, 10),
  )
  .option(
    "--min-ev-pct <n>",
    "ev events only: minimum EV% (0-100) against the fair line to deliver (default 1)",
    (v) => parseFloat(v),
  )
  .option(
    "--max-ev-pct <n>",
    "ev events only: maximum EV% to deliver, drops implausibly large edges (default: no cap)",
    (v) => parseFloat(v),
  )
  .option(
    "--ev-fair-source <value>",
    "ev events only: fair-line anchor, 'consensus' or comma list of pinnacle,polymarket,kalshi,bovada,smarkets (default: the /ev order)",
  )
  .option(
    "--batch-max <n>",
    "batched delivery: up to N events per POST as a signed envelope (1-500; recommended for high-volume subscriptions; 0 = per-event)",
    (v) => parseInt(v, 10),
  )
  .description("Register a webhook subscription (returns the signing secret ONCE)")
  .action(function (this: Command) {
    return cmdWebhooksCreate(gather(this) as never);
  });

webhooks
  .command("delete")
  .argument("<id>", "webhook id")
  .description("Delete a webhook (cascades its delivery history)")
  .action(function (this: Command, id: string) {
    return cmdWebhooksDelete(id, gather(this));
  });

webhooks
  .command("test")
  .argument("<id>", "webhook id")
  .description("Queue a sample test payload to the webhook URL")
  .action(function (this: Command, id: string) {
    return cmdWebhooksTest(id, gather(this));
  });

webhooks
  .command("deliveries")
  .argument("<id>", "webhook id")
  .option("-l, --limit <n>", "max deliveries (default 50, max 200)", (v) =>
    parseInt(v, 10),
  )
  .option(
    "--before-id <id>",
    "page backwards: smallest id from the previous page",
    (v) => parseInt(v, 10),
  )
  .description("Show recent delivery attempts for a webhook (newest first)")
  .action(function (this: Command, id: string) {
    return cmdWebhooksDeliveries(id, gather(this) as never);
  });

webhooks
  .command("replay")
  .argument("<id>", "webhook id")
  .option(
    "--since-seq <n>",
    "read events after this X-PropLine-Sequence (default 0)",
    (v) => parseInt(v, 10),
  )
  .option("-l, --limit <n>", "max events per page (default 100, max 500)", (v) =>
    parseInt(v, 10),
  )
  .option("--all", "follow the cursor to the end of the retained window")
  .description("Re-read missed webhook events from a cursor (oldest first)")
  .action(function (this: Command, id: string) {
    return cmdWebhooksReplay(id, gather(this) as never);
  });

program
  .command("stream")
  .argument("<webhook-id>", "websocket subscription id (transport=websocket)")
  .option(
    "--since-seq <n>",
    "resume from this sequence (default 0 = oldest retained)",
    (v) => parseInt(v, 10),
  )
  .option("--once", "do not reconnect; exit when the socket closes")
  .description("Stream a websocket subscription to stdout (line-delimited JSON with --json)")
  .action(function (this: Command, id: string) {
    return cmdStream(id, gather(this) as never);
  });

program.parseAsync().catch((err) => {
  process.stderr.write(`error: ${err instanceof Error ? err.message : String(err)}\n`);
  // Structured API errors carry the exact URL that unlocks the feature
  // or lifts the cap — surface it instead of making the user hunt.
  const upgradeUrl = (err as { upgradeUrl?: unknown })?.upgradeUrl;
  if (typeof upgradeUrl === "string" && upgradeUrl) {
    process.stderr.write(`upgrade: ${upgradeUrl}\n`);
  }
  process.exit(1);
});
