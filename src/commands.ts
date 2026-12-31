// Per-command handlers. Each one builds a PropLine client, calls the
// SDK, and pretty-prints the result via format.ts (or dumps raw JSON
// when --json is passed). Commands stay independent — no shared
// per-call state — so future ones can be added without touching the
// existing surface.

import { readFile } from "node:fs/promises";
import type {
  PropLine,
  PlayerMarketTrend,
  HitRateSplit,
  SportWinProbabilityResponse,
  WinProbabilityRow,
} from "propline";
import { buildClient, runCommand, type ClientFlags } from "./client.js";
import {
  printJson,
  printTable,
  formatPrice,
  formatPoint,
  formatTime,
  truncate,
  type Column,
} from "./format.js";

interface CommonFlags extends ClientFlags {
  json?: boolean;
}

/* ── sports ─────────────────────────────────────────────────────────── */

export function cmdSports(flags: CommonFlags): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const sports = await client.getSports();
    if (flags.json) return printJson(sports);
    const cols: Column<(typeof sports)[number]>[] = [
      { label: "KEY", value: (r) => r.key },
      { label: "TITLE", value: (r) => r.title },
      { label: "ACTIVE", value: (r) => (r.active ? "yes" : "no") },
    ];
    printTable(sports, cols);
  });
}

/* ── events ─────────────────────────────────────────────────────────── */

export function cmdEvents(sport: string, flags: CommonFlags): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const events = await client.getEvents(sport);
    if (flags.json) return printJson(events);
    const cols: Column<(typeof events)[number]>[] = [
      { label: "ID", value: (r) => String(r.id) },
      { label: "AWAY", value: (r) => r.away_team },
      { label: "HOME", value: (r) => r.home_team },
      { label: "COMMENCES", value: (r) => formatTime(r.commence_time) },
    ];
    printTable(events, cols);
  });
}

/* ── ids (event id crosswalk) ────────────────────────────────────────── */

export function cmdIds(
  sport: string,
  flags: CommonFlags & { from?: string; to?: string },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const events = await client.getEventIds(sport, { from: flags.from, to: flags.to });
    if (flags.json) return printJson(events);
    const cols: Column<(typeof events)[number]>[] = [
      { label: "ID", value: (r) => String(r.id) },
      { label: "START", value: (r) => formatTime(r.commence_time) },
      { label: "MATCHUP", value: (r) => `${r.away_team} @ ${r.home_team}` },
      { label: "BOOKS", value: (r) => String(Object.keys(r.books ?? {}).length), numeric: true },
    ];
    printTable(events, cols);
  });
}

export function cmdBetLink(outcomeIds: string, flags: CommonFlags): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const res = await client.getParlayLink(outcomeIds);
    if (flags.json) return printJson(res);
    const cols: Column<(typeof res.legs)[number]>[] = [
      { label: "OUTCOME", value: (r) => r.outcome_id },
      { label: "MARKET", value: (r) => r.market_key },
      { label: "SIDE", value: (r) => `${r.description ? r.description + " " : ""}${r.name}${r.point != null ? " " + r.point : ""}` },
    ];
    printTable(res.legs, cols);
    console.log(`\n${res.book_title}: ${res.bet_link}`);
    console.log(res.note);
  });
}

/* ── odds (bulk and single-event) ───────────────────────────────────── */

export function cmdOdds(
  sport: string,
  eventId: string | undefined,
  flags: CommonFlags & {
    markets?: string;
    bookmakers?: string;
    period?: string;
    links?: boolean;
    bookIds?: boolean;
    fees?: boolean;
    volume?: boolean;
    mainOnly?: boolean;
  },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const markets = parseMarketsFlag(flags.markets);
    const period = flags.period;
    const bookmakers = flags.bookmakers;
    const includeLinks = flags.links;
    const includeBookIds = flags.bookIds;
    const includeFees = flags.fees;
    const includeVolume = flags.volume;
    const lineType = flags.mainOnly ? "main" : undefined;

    if (eventId) {
      const resp = await client.getOdds(sport, {
        eventId,
        markets,
        period,
        bookmakers,
        includeLinks,
        includeBookIds,
        includeFees,
        includeVolume,
        lineType,
      });
      if (flags.json) return printJson(resp);
      printOddsResponse(resp, flags.mainOnly === true);
      printEventLinks(resp.bookmakers);
      return;
    }

    const resp = await client.getOdds(sport, {
      markets,
      period,
      bookmakers,
      includeLinks,
      includeBookIds,
      includeFees,
      includeVolume,
      lineType,
    });
    if (flags.json) return printJson(resp);
    // Bulk: one row per (event, book, market, outcome) gets dense fast.
    // Collapse to a per-event summary row showing how many books / markets
    // each event has, so the user sees the slate at a glance.
    type Row = {
      id: string;
      teams: string;
      commence: string;
      books: number;
      markets: number;
    };
    const rows: Row[] = resp.map((ev) => {
      const books = ev.bookmakers ?? [];
      const markets = books.reduce((sum, b) => sum + (b.markets?.length ?? 0), 0);
      return {
        id: String(ev.id),
        teams: `${ev.away_team} @ ${ev.home_team}`,
        commence: formatTime(ev.commence_time),
        books: books.length,
        markets,
      };
    });
    const cols: Column<Row>[] = [
      { label: "ID", value: (r) => r.id },
      { label: "MATCHUP", value: (r) => r.teams },
      { label: "COMMENCES", value: (r) => r.commence },
      { label: "BOOKS", value: (r) => String(r.books), numeric: true },
      { label: "MARKETS", value: (r) => String(r.markets), numeric: true },
    ];
    printTable(rows, cols);
  });
}

interface OddsResponseLike {
  id: number | string;
  home_team: string;
  away_team: string;
  bookmakers?: Array<{
    key: string;
    title: string;
    /**
     * True when the event is LIVE and this book does not price it in
     * play — its prices are the last pregame quote and will not move
     * again this game.
     */
    pregame_only?: boolean;
    markets?: Array<{
      key: string;
      /** Canonical team name on a team total; null on a game market. */
      team?: string | null;
      /** "main" | "alternate" | "milestone". */
      line_type?: string | null;
      outcomes?: Array<{
        /** Per-outcome override (Kalshi / Polymarket US rows). */
        line_type?: string | null;
        name: string;
        description?: string | null;
        price: number;
        point?: number | null;
        payout_multiplier?: number | null;
      }>;
    }>;
  }>;
}

function printEventLinks(
  bookmakers: Array<{
    key: string;
    title: string;
    link?: string | null;
    app_link?: string | null;
  }>,
): void {
  const linked = bookmakers.filter((b) => b.link || b.app_link);
  if (!linked.length) return;
  process.stdout.write("\nEvent pages:\n");
  for (const b of linked) {
    if (b.link) process.stdout.write(`  ${b.title}: ${b.link}\n`);
    // Mobile app-open deep link (ProphetX only today) — shown when present.
    if (b.app_link) process.stdout.write(`  ${b.title} (app): ${b.app_link}\n`);
  }
}

const LINE_TYPE_LABEL: Record<string, string> = {
  main: "main",
  alternate: "alt",
  milestone: "N+",
};

function printOddsResponse(resp: OddsResponseLike, mainOnly = false): void {
  // Per-event detail view: one row per (book, market, outcome). Same
  // shape as `propline odds <sport> <event> --json` but flattened so the
  // table reads top-to-bottom by book → market → outcome.
  type Row = {
    book: string;
    market: string;
    player: string;
    side: string;
    point: string;
    price: string;
    mult: string;
    type: string;
  };
  const rows: Row[] = [];
  let anyType = false;
  let anyMult = false;
  let anyFrozen = false;
  for (const book of resp.bookmakers ?? []) {
    // The event is live and this book does not price it in play: its
    // prices are the last PREGAME quote and will not move again this
    // game. Marked rather than hidden — on the DFS books that frozen
    // line is the number the bet settles against — but showing it
    // unmarked next to books quoting seconds ago is the misleading part.
    const frozen = book.pregame_only === true;
    if (frozen) anyFrozen = true;
    for (const market of book.markets ?? []) {
      for (const o of market.outcomes ?? []) {
        // An outcome's own line_type overrides its market's on the books
        // that put every player on one row (Kalshi / Polymarket US).
        const lineType = o.line_type ?? market.line_type ?? null;
        if (mainOnly && lineType && lineType !== "main") continue;
        if (lineType) anyType = true;
        const m = o.payout_multiplier;
        if (m !== null && m !== undefined) anyMult = true;
        rows.push({
          book: frozen ? `${book.title} *` : book.title,
          // A team total and the game total both ride the `totals` key and
          // differ only by point, which reads as one market mispriced.
          // `team` is the API's own answer for which side it is scoped to
          // (null on a game market), so surface it in the label.
          market: market.team
            ? `${market.key} (${market.team})`
            : market.key,
          player: o.description ?? "",
          side: o.name,
          point: formatPoint(o.point ?? null),
          price: formatPrice(o.price),
          mult: m !== null && m !== undefined ? `${m}x` : "",
          type: lineType ? (LINE_TYPE_LABEL[lineType] ?? lineType) : "",
        });
      }
    }
  }
  if (rows.length === 0) {
    process.stdout.write(
      `(no markets returned — try --markets h2h,spreads,totals or the desired prop key)\n`,
    );
    return;
  }
  const header = `${resp.away_team} @ ${resp.home_team} (event ${resp.id})\n`;
  process.stdout.write(header);
  const cols: Column<Row>[] = [
    { label: "BOOK", value: (r) => r.book },
    { label: "MARKET", value: (r) => r.market },
    { label: "PLAYER", value: (r) => truncate(r.player, 28) },
    { label: "SIDE", value: (r) => r.side },
    { label: "LINE", value: (r) => r.point, numeric: true },
    { label: "PRICE", value: (r) => r.price, numeric: true },
  ];
  // main / alt / N+ (milestone rung) — from the API's line_type field.
  if (anyType) cols.push({ label: "TYPE", value: (r) => r.type });
  // DFS boost/discount column — only shown when a book (Underdog) actually
  // returns a multiplier, so standard sportsbook output stays unchanged.
  if (anyMult) {
    cols.push({ label: "MULT", value: (r) => r.mult, numeric: true });
  }
  printTable(rows, cols);
  if (anyFrozen) {
    process.stdout.write(
      `\n* pregame price — this game is live and these books do not price it\n` +
        `  in play, so these lines are frozen and will not move again.\n`,
    );
  }
}

/* ── scores ─────────────────────────────────────────────────────────── */

export function cmdScores(
  sport: string,
  flags: CommonFlags & { daysFrom?: number; dateFrom?: string; dateTo?: string },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const scores = await client.getScores(sport, {
      daysFrom: flags.daysFrom,
      dateFrom: flags.dateFrom,
      dateTo: flags.dateTo,
    });
    if (flags.json) return printJson(scores);
    const cols: Column<(typeof scores)[number]>[] = [
      { label: "ID", value: (r) => String(r.id) },
      { label: "STATUS", value: (r) => String(r.status) },
      { label: "AWAY", value: (r) => r.away_team },
      {
        label: "AS",
        value: (r) => (r.away_score === null ? "" : String(r.away_score)),
        numeric: true,
      },
      { label: "HOME", value: (r) => r.home_team },
      {
        label: "HS",
        value: (r) => (r.home_score === null ? "" : String(r.home_score)),
        numeric: true,
      },
      { label: "COMMENCED", value: (r) => formatTime(r.commence_time) },
    ];
    if (sport.startsWith("soccer")) {
      const yesNo = (v: unknown) => (v === true ? "yes" : v === false ? "no" : "");
      cols.push(
        {
          label: "STAGE",
          value: (r) => (r.stage ?? "") + (r.leg ? ` leg ${r.leg}/${r.legs_total}` : ""),
        },
        { label: "ET POSSIBLE", value: (r) => yesNo(r.extra_time_possible) },
        { label: "WENT TO ET", value: (r) => yesNo(r.went_to_extra_time) },
        { label: "PENS", value: (r) => yesNo(r.went_to_penalties) },
      );
    }
    printTable(scores, cols);
  });
}

/* ── futures ────────────────────────────────────────────────────────── */

export function cmdFutures(sport: string, flags: CommonFlags): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const futures = await client.getFutures(sport);
    if (flags.json) return printJson(futures);

    // One row per (futures market, book). The favorite is the
    // shortest-priced outcome (lowest American number = most favored).
    interface Row {
      title: string;
      market: string;
      book: string;
      outcomes: number;
      favorite: string;
    }
    const rows: Row[] = [];
    for (const ev of futures) {
      for (const m of ev.markets) {
        const priced = m.outcomes.filter((o) => o.price !== null);
        const fav = priced.reduce<(typeof priced)[number] | null>(
          (best, o) =>
            best === null || (o.price as number) < (best.price as number)
              ? o
              : best,
          null,
        );
        rows.push({
          title: ev.title,
          market: m.description,
          book: m.bookmaker_title || m.bookmaker,
          outcomes: m.outcomes.length,
          favorite: fav ? `${fav.name} ${formatPrice(fav.price)}` : "—",
        });
      }
    }
    const cols: Column<Row>[] = [
      { label: "FUTURE", value: (r) => truncate(r.title, 32) },
      { label: "MARKET", value: (r) => truncate(r.market, 30) },
      { label: "BOOK", value: (r) => r.book },
      { label: "N", value: (r) => String(r.outcomes), numeric: true },
      { label: "FAVORITE", value: (r) => r.favorite },
    ];
    printTable(rows, cols);
  });
}

/* ── context ─────────────────────────────────────────────────────────── */

/** "Paul Skenes (R)" — append the throwing hand when present. `hand` is typed
 *  loosely so this works whether or not the installed SDK models the field. */
function fmtPitcher(name: string | null, hand: unknown): string {
  if (!name) return "—";
  return typeof hand === "string" && hand ? `${name} (${hand})` : name;
}

export function cmdContext(
  sport: string,
  eventId: string,
  flags: CommonFlags,
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const ctx = await client.getContext(sport, eventId);
    if (flags.json) return printJson(ctx);

    const roof = ctx.roof_type ? ` (${ctx.roof_type})` : "";
    process.stdout.write(
      `${ctx.away_team} @ ${ctx.home_team}\n` +
        `${ctx.venue ?? "venue TBD"}${roof} · ${formatTime(ctx.commence_time)}\n\n` +
        `Probable pitchers : ${fmtPitcher(ctx.away_probable_pitcher, ctx.away_probable_pitcher_hand)} (away) vs ` +
        `${fmtPitcher(ctx.home_probable_pitcher, ctx.home_probable_pitcher_hand)} (home)\n` +
        `Lineup confirmed  : ${ctx.lineup_confirmed ? "yes" : "no"}\n` +
        `Home-plate umpire : ${ctx.home_plate_umpire ?? "—"}\n`,
    );
    const w = ctx.weather;
    if (ctx.is_indoor) {
      process.stdout.write(`Weather           : indoor / climate-controlled\n`);
    } else if (w) {
      const parts = [
        w.temperature_f === null ? null : `${w.temperature_f}°F`,
        w.wind_speed_mph === null
          ? null
          : `wind ${w.wind_speed_mph}mph ${w.wind_direction ?? ""}`.trim(),
        w.precip_probability_pct === null
          ? null
          : `precip ${w.precip_probability_pct}%`,
        w.conditions ?? null,
      ].filter(Boolean);
      process.stdout.write(`Weather           : ${parts.join(" · ")}\n`);
    } else {
      process.stdout.write(`Weather           : —\n`);
    }
  });
}

/* ── movement ────────────────────────────────────────────────────────── */

export function cmdMovement(
  sport: string,
  eventId: string,
  flags: CommonFlags & { markets?: string; bookmakers?: string; period?: string },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const mv = await client.getMovement(sport, eventId, {
      markets: flags.markets ? flags.markets.split(",") : undefined,
      bookmakers: flags.bookmakers,
      period: flags.period,
    });
    if (flags.json) return printJson(mv);

    process.stdout.write(
      `${mv.away_team} @ ${mv.home_team} — line movement & steam\n` +
        `${mv.bookmakers.length} books\n\n`,
    );
    if (!mv.steam.length) {
      process.stdout.write("No steam moves detected.\n");
      return;
    }
    const cols: Column<(typeof mv.steam)[number]>[] = [
      { label: "MARKET", value: (r) => r.market },
      {
        label: "OUTCOME",
        value: (r) => (r.description ? `${r.name} (${r.description})` : r.name),
      },
      { label: "DIR", value: (r) => r.consensus_direction },
      {
        label: "BOOKS",
        value: (r) => `${r.books_moved}/${r.books_quoting}`,
        numeric: true,
      },
      { label: "SCORE", value: (r) => r.steam_score.toFixed(1), numeric: true },
      {
        label: "PROBΔ",
        value: (r) => `${(r.avg_prob_shift * 100).toFixed(1)}%`,
        numeric: true,
      },
    ];
    printTable(mv.steam, cols);
  });
}

/* ── grand-salami ────────────────────────────────────────────────────── */

export function cmdGrandSalami(
  flags: CommonFlags & { date?: string },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const gs = await client.getMlbGrandSalami({ date: flags.date });
    if (flags.json) return printJson(gs);
    process.stdout.write(
      `MLB Grand Salami — ${gs.date} (US Eastern)\n` +
        `${gs.games_total} games · ${gs.games_completed} final · ` +
        `${gs.games_in_progress} live · ${gs.games_upcoming} upcoming\n` +
        (gs.actual_total_runs === null
          ? `Actual total: pending\n\n`
          : `Actual total: ${gs.actual_total_runs} runs\n\n`),
    );
    const cols: Column<(typeof gs.bookmakers)[number]>[] = [
      { label: "BOOK", value: (r) => r.title },
      { label: "GAMES", value: (r) => String(r.games_priced), numeric: true },
      { label: "LINE", value: (r) => r.line.toFixed(1), numeric: true },
      { label: "RESULT", value: (r) => r.result ?? "" },
    ];
    printTable(gs.bookmakers, cols);
  });
}

/* ── daily-goals-total ───────────────────────────────────────────────── */

export function cmdDailyGoalsTotal(
  flags: CommonFlags & { date?: string },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const dgt = await client.getNhlDailyGoalsTotal({ date: flags.date });
    if (flags.json) return printJson(dgt);
    process.stdout.write(
      `NHL Daily Goals Total — ${dgt.date} (US Eastern)\n` +
        `${dgt.games_total} games · ${dgt.games_completed} final · ` +
        `${dgt.games_in_progress} live · ${dgt.games_upcoming} upcoming\n` +
        (dgt.actual_total_goals === null
          ? `Actual total: pending\n\n`
          : `Actual total: ${dgt.actual_total_goals} goals\n\n`),
    );
    const cols: Column<(typeof dgt.bookmakers)[number]>[] = [
      { label: "BOOK", value: (r) => r.title },
      { label: "GAMES", value: (r) => String(r.games_priced), numeric: true },
      { label: "LINE", value: (r) => r.line.toFixed(1), numeric: true },
      { label: "RESULT", value: (r) => r.result ?? "" },
    ];
    printTable(dgt.bookmakers, cols);
  });
}

/* ── resolution-summary ──────────────────────────────────────────────── */

export function cmdResolutionSummary(
  flags: CommonFlags & { days?: number },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const s = await client.getResolutionSummary(flags.days ?? 30);
    if (flags.json) return printJson(s);
    process.stdout.write(
      `${s.total_graded.toLocaleString()} props graded ` +
        `(${s.total_settled.toLocaleString()} settled) across ` +
        `${s.sports_covered} sports / ${s.events_graded.toLocaleString()} ` +
        `games — last ${s.days}d\n\n`,
    );
    const cols: Column<(typeof s.by_sport)[number]>[] = [
      { label: "SPORT", value: (r) => r.title },
      { label: "KEY", value: (r) => r.sport_key },
      { label: "GRADED", value: (r) => r.graded.toLocaleString(), numeric: true },
      { label: "GAMES", value: (r) => String(r.events), numeric: true },
    ];
    printTable(s.by_sport, cols);
  });
}

/* ── book-accuracy ───────────────────────────────────────────────────── */

export function cmdBookAccuracy(
  flags: CommonFlags & { days?: number; sport?: string; gameLines?: boolean },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const q = { days: flags.days, sport: flags.sport };
    const r = flags.gameLines
      ? await client.getBookAccuracy({ ...q, type: "game_lines" })
      : await client.getBookAccuracy(q);
    if (flags.json) return printJson(r);
    process.stdout.write(
      `Sportsbook ${flags.gameLines ? "game-line" : "prop-pricing"} accuracy — ` +
        `${Number(flags.gameLines ? r.total_lines : r.total_props).toLocaleString()} ` +
        `${flags.gameLines ? "lines" : "props"}, ` +
        `last ${r.days}d${r.sport ? ` (${r.sport})` : ""}\n` +
        `skill_bp > 0 = closer to the result than the market average. ` +
        `A pricing report, not a betting edge.\n\n`,
    );
    const rows = [...r.books]
      .sort((a, b) => b.skill_bp - a.skill_bp)
      .map((b, i) => ({ ...b, rank: i + 1, n: Number("lines" in b ? b.lines : b.props) }));
    const cols: Column<(typeof rows)[number]>[] = [
      { label: "#", value: (b) => String(b.rank), numeric: true },
      { label: "BOOK", value: (b) => b.title },
      {
        label: "SKILL_BP",
        value: (b) => `${b.skill_bp > 0 ? "+" : ""}${b.skill_bp.toFixed(1)}`,
        numeric: true,
      },
      { label: "VERDICT", value: (b) => b.verdict },
      { label: "MARGIN%", value: (b) => b.margin_pct.toFixed(2), numeric: true },
      {
        label: flags.gameLines ? "LINES" : "PROPS",
        value: (b) => b.n.toLocaleString(),
        numeric: true,
      },
    ];
    printTable(rows, cols);
  });
}

/* ── golf-leaderboard ────────────────────────────────────────────────── */

export function cmdGolfLeaderboard(
  player: string | undefined,
  flags: CommonFlags & { tour?: string; event?: string; limit?: number },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const b = await client.getGolfLeaderboard({ tour: flags.tour, eventId: flags.event });
    if (flags.json) return printJson(b);
    const par = (v: number | null) => (v === null ? "-" : v > 0 ? `+${v}` : v === 0 ? "E" : String(v));
    process.stdout.write(`${b.tournament} — ${b.status}\n\n`);
    const want = player?.toLowerCase();
    const rows = b.players.filter((p) => !want || p.player_name.toLowerCase().includes(want));
    const cols: Column<(typeof rows)[number]>[] = [
      { label: "POS", value: (p) => p.position ?? "-" },
      { label: "PLAYER", value: (p) => p.player_name },
      { label: "TOTAL", value: (p) => par(p.total_to_par) },
      { label: "THRU", value: (p) => (p.thru === null ? "-" : String(p.thru)) },
      { label: "ROUNDS", value: (p) => p.rounds.map((r) => r.strokes ?? "-").join(" ") },
    ];
    printTable(want ? rows : rows.slice(0, flags.limit ?? 30), cols);
    if (!want) return;
    for (const p of rows.slice(0, 3)) {
      for (const r of p.rounds.filter((x) => x.holes.length)) {
        const holes = r.holes.map((h) => `${h.hole}:${h.strokes}(${par(h.to_par)})`).join(" ");
        process.stdout.write(`\n${p.player_name} R${r.round}  ${holes}\n`);
      }
    }
  });
}

/* ── golf-rounds ─────────────────────────────────────────────────────── */

export function cmdGolfRounds(
  player: string,
  flags: CommonFlags & { tour?: string; limit?: number; since?: string },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const r = await client.getGolfRounds(player, {
      tour: flags.tour,
      limit: flags.limit,
      since: flags.since,
    });
    if (flags.json) return printJson(r);
    const fmt = (v: number | null) => (v === null ? "-" : String(v));
    const s = r.summary;
    process.stdout.write(
      `${r.player_name} — ${r.tours.join(", ")}\n` +
        `L5 ${fmt(s.last_5.avg_strokes)} (${fmt(s.last_5.avg_to_par)})  ` +
        `L10 ${fmt(s.last_10.avg_strokes)} (${fmt(s.last_10.avg_to_par)})  ` +
        `L20 ${fmt(s.last_20.avg_strokes)} (${fmt(s.last_20.avg_to_par)})\n\n`,
    );
    const cols: Column<(typeof r.rounds)[number]>[] = [
      { label: "DATE", value: (x) => x.round_date },
      { label: "TOUR", value: (x) => x.tour },
      { label: "TOURNAMENT", value: (x) => x.tournament },
      { label: "RD", value: (x) => String(x.round), numeric: true },
      { label: "STROKES", value: (x) => String(x.strokes), numeric: true },
      { label: "TO_PAR", value: (x) => fmt(x.to_par), numeric: true },
      { label: "BIRDIES", value: (x) => fmt(x.birdies), numeric: true },
      { label: "BOGEYS", value: (x) => fmt(x.bogeys), numeric: true },
    ];
    printTable(r.rounds, cols);
  });
}

/* ── injuries ────────────────────────────────────────────────────────── */

export function cmdInjuries(
  sport: string,
  flags: CommonFlags & {
    team?: string;
    status?: string;
    history?: boolean;
    days?: number;
    player?: string;
  },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    if (flags.history) {
      const h = await client.getInjuryHistory(sport, {
        days: flags.days,
        player: flags.player,
      });
      if (flags.json) return printJson(h);
      process.stdout.write(
        `${h.sport} — ${h.count} status changes, last ${h.days} days` +
          (h.truncated ? " (truncated)" : "") +
          `\n\n`,
      );
      const cols: Column<(typeof h.changes)[number]>[] = [
        { label: "WHEN", value: (c) => formatTime(c.changed_at) },
        { label: "PLAYER", value: (c) => c.player_name },
        { label: "TEAM", value: (c) => c.team ?? "-" },
        { label: "FROM", value: (c) => c.old_status ?? "-" },
        { label: "TO", value: (c) => c.new_status ?? "off report" },
      ];
      printTable(h.changes, cols);
      return;
    }
    const r = await client.getInjuries(sport, { team: flags.team, status: flags.status });
    if (flags.json) return printJson(r);
    process.stdout.write(`${r.sport} — ${r.count} players on the injury report\n\n`);
    const cols: Column<(typeof r.players)[number]>[] = [
      { label: "TEAM", value: (p) => p.team_abbr ?? p.team ?? "-" },
      { label: "PLAYER", value: (p) => p.player_name },
      { label: "POS", value: (p) => p.position ?? "-" },
      { label: "STATUS", value: (p) => p.status },
      { label: "OFFICIAL", value: (p) => p.official_status ?? "-" },
      { label: "INJURY", value: (p) => [p.side, p.body_part, p.injury_type].filter(Boolean).join(" ") || "-" },
      { label: "RETURN", value: (p) => p.expected_return ?? "-" },
      { label: "SINCE", value: (p) => formatTime(p.status_since) },
    ];
    printTable(r.players, cols);
  });
}

/* ── splits ──────────────────────────────────────────────────────────── */

export function cmdSplits(
  sport: string,
  flags: CommonFlags & {
    eventId?: number;
    dkEventId?: string;
    market?: "moneyline" | "spread" | "total";
    history?: boolean;
  },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const pct = (v: number | null) => (v === null || v === undefined ? "-" : `${v}%`);
    const pt = (v: number | null) => (v === null || v === undefined ? "" : ` ${v > 0 ? "+" : ""}${v}`);
    const odds = (v: number | null) => (v === null || v === undefined ? "-" : v > 0 ? `+${v}` : String(v));
    if (flags.history) {
      if (flags.eventId === undefined && !flags.dkEventId) {
        throw new Error("--history needs --event-id or --dk-event-id");
      }
      const h = await client.getSplitHistory(sport, {
        eventId: flags.eventId,
        dkEventId: flags.dkEventId,
      });
      if (flags.json) return printJson(h);
      process.stdout.write(
        `${h.sport} — ${h.count} DraftKings split changes` +
          (h.truncated ? " (truncated)" : "") +
          `\n${h.note}\n\n`,
      );
      const cols: Column<(typeof h.changes)[number]>[] = [
        { label: "WHEN", value: (c) => formatTime(c.changed_at) },
        { label: "MARKET", value: (c) => c.market },
        { label: "SELECTION", value: (c) => `${c.selection}${pt(c.point)}` },
        { label: "PRICE", value: (c) => odds(c.price) },
        { label: "HANDLE", value: (c) => pct(c.handle_pct) },
        { label: "BETS", value: (c) => pct(c.bets_pct) },
      ];
      printTable(h.changes, cols);
      return;
    }
    const r = await client.getSplits(sport, { eventId: flags.eventId, market: flags.market });
    if (flags.json) return printJson(r);
    process.stdout.write(`${r.sport} — ${r.count} games, DraftKings splits\n${r.note}\n\n`);
    type Row = { game: string; market: string; s: import("propline").SplitSelection };
    const rows: Row[] = [];
    for (const g of r.games) {
      const game = `${g.away_team} @ ${g.home_team}`;
      for (const [market, sels] of Object.entries(g.markets)) {
        for (const s of sels ?? []) rows.push({ game, market, s });
      }
    }
    const cols: Column<Row>[] = [
      { label: "GAME", value: (x) => x.game },
      { label: "MARKET", value: (x) => x.market },
      { label: "SELECTION", value: (x) => `${x.s.selection}${pt(x.s.point)}` },
      { label: "PRICE", value: (x) => odds(x.s.price) },
      { label: "HANDLE", value: (x) => pct(x.s.handle_pct) },
      { label: "BETS", value: (x) => pct(x.s.bets_pct) },
    ];
    printTable(rows, cols);
  });
}

/* ── plays ──────────────────────────────────────────────────────────── */

export function cmdPlays(
  eventId: string,
  flags: CommonFlags & { period?: number; types?: string; player?: string; sport?: string },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const nhl = flags.sport === "hockey_nhl" || flags.sport === "nhl";
    const mlb = flags.sport === "baseball_mlb" || flags.sport === "mlb";
    const football =
      flags.sport === "football_nfl" || flags.sport === "nfl" ? "football_nfl"
      : flags.sport === "football_ncaaf" || flags.sport === "ncaaf" ? "football_ncaaf"
      : null;
    const euro =
      flags.sport === "basketball_eurocup" || flags.sport === "eurocup" ? "basketball_eurocup"
      : flags.sport === "basketball_euroleague" || flags.sport === "euroleague" ? "basketball_euroleague"
      : null;
    const soccer = flags.sport?.startsWith("soccer_") ? flags.sport : null;
    const g = euro
      ? await client.getEuroleaguePlays(eventId, euro)
      : soccer
      ? await client.getSoccerPlays(eventId, soccer)
      : nhl
      ? await client.getNhlPlays(eventId)
      : football
        ? await client.getFootballPlays(eventId, football)
        : mlb
        ? await client.getMlbPlays(eventId)
        : await client.getEventPlays(eventId);
    type AnyPlay = Record<string, unknown> & { period: number; type: string };
    const all = g.plays as unknown as AnyPlay[];
    const types = flags.types
      ? new Set(flags.types.split(",").map((t) => t.trim()).filter(Boolean))
      : null;
    const involves = (p: AnyPlay) =>
      Object.entries(p).some(([k, v]) => (k === "player_id" || k.endsWith("_id")) && v === flags.player) ||
      (Array.isArray(p.participants) &&
        (p.participants as Array<{ player_id?: string }>).some((x) => x.player_id === flags.player));
    const plays = all.filter(
      (p) =>
        (flags.period === undefined || p.period === flags.period) &&
        (!types || types.has(p.type)) &&
        (!flags.player || involves(p)),
    );
    if (flags.json) return printJson({ ...g, plays });
    const verified = football || mlb || soccer
      ? true
      : nhl
        ? (g as { on_ice_verified: boolean }).on_ice_verified
        : (g as { on_court_verified: boolean }).on_court_verified;
    process.stdout.write(
      `${g.away_team} @ ${g.home_team} — ${plays.length} of ${all.length} plays` +
        (verified ? "" : " (lineups not verified)") +
        `\n\n`,
    );
    const cols: Column<AnyPlay>[] = [
      { label: "ID", value: (p) => String(p.id ?? "") },
      { label: "P", value: (p) => String(p.period) },
      { label: "CLOCK", value: (p) => String(p.clock ?? p.half ?? "") },
      { label: "SCORE", value: (p) => `${p.score_away ?? ""}-${p.score_home ?? ""}` },
      { label: "TYPE", value: (p) => [p.type, p.sub_type].filter(Boolean).join(" ") },
      {
        label: "PLAY",
        value: (p) => String(p.description ?? [p.team, p.player_id].filter(Boolean).join(" ")),
      },
    ];
    printTable(plays, cols);
  });
}

/* ── lineups ─────────────────────────────────────────────────────────── */

export function cmdLineups(
  sport: string,
  flags: CommonFlags & {
    team?: string;
    event?: number;
    history?: boolean;
    days?: number;
    player?: string;
    date?: string;
  },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    if (flags.history) {
      const h = await client.getLineupHistory(sport, {
        days: flags.days,
        player: flags.player,
        eventId: flags.event,
      });
      if (flags.json) return printJson(h);
      process.stdout.write(
        `${h.sport} — ${h.count} lineup changes, last ${h.days} days` +
          (h.truncated ? " (truncated)" : "") +
          `\n\n`,
      );
      const label = (status: string | null, role: string | null) =>
        [status, role].filter(Boolean).join(" ");
      const cols: Column<(typeof h.changes)[number]>[] = [
        { label: "WHEN", value: (c) => formatTime(c.changed_at) },
        { label: "TEAM", value: (c) => c.team_abbr },
        { label: "PLAYER", value: (c) => c.player_name },
        { label: "FROM", value: (c) => label(c.old_status, c.old_role) || "not listed" },
        { label: "TO", value: (c) => label(c.new_status, c.new_role) || "dropped" },
      ];
      printTable(h.changes, cols);
      return;
    }
    const r = await client.getLineups(sport, {
      team: flags.team,
      eventId: flags.event,
      date: flags.date,
    });
    if (flags.json) return printJson(r);
    process.stdout.write(`${r.sport} — ${r.count} games\n\n`);
    const rows = r.games.flatMap((g) =>
      g.teams.flatMap((t) =>
        t.players.map((p) => ({ event_id: g.event_id, team: t.team_abbr, ...p })),
      ),
    );
    const cols: Column<(typeof rows)[number]>[] = [
      { label: "EVENT", value: (p) => (p.event_id === null ? "-" : String(p.event_id)) },
      { label: "TEAM", value: (p) => p.team },
      { label: "PLAYER", value: (p) => p.player_name },
      { label: "POS", value: (p) => p.position ?? "-" },
      { label: "ROLE", value: (p) => p.role },
      { label: "STATUS", value: (p) => p.status },
      { label: "SINCE", value: (p) => (p.since ? formatTime(p.since) : "-") },
    ];
    printTable(rows, cols);
  });
}

/* ── player ids ───────────────────────────────────────────────────────── */

export function cmdPlayerIds(
  sport: string,
  flags: CommonFlags & { team?: string; search?: string },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const r = await client.getPlayerIds(sport, { team: flags.team, search: flags.search });
    if (flags.json) return printJson(r);
    process.stdout.write(`${r.sport} — ${r.count} players, ${r.espn_matched} with an ESPN id\n\n`);
    const cols: Column<(typeof r.players)[number]>[] = [
      { label: "PLAYER", value: (p) => p.name },
      { label: "TEAM", value: (p) => p.team_abbr ?? "-" },
      { label: "PLAYER_ID", value: (p) => p.player_id },
      { label: "#", value: (p) => p.jersey ?? "-" },
      { label: "POS", value: (p) => p.position ?? "-" },
      { label: "NBA_ID", value: (p) => p.nba_person_id ?? "-" },
      { label: "ESPN_ID", value: (p) => p.espn_athlete_id ?? "-" },
    ];
    printTable(r.players, cols);
  });
}

/* ── teams ───────────────────────────────────────────────────────────── */

export function cmdTeams(
  sport: string,
  flags: CommonFlags & { search?: string },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const r = await client.getTeams(sport, { search: flags.search });
    if (flags.json) return printJson(r);
    process.stdout.write(`${r.sport} — ${r.count} teams\n\n`);
    const cols: Column<(typeof r.teams)[number]>[] = [
      { label: "TEAM", value: (t) => t.name },
      { label: "TEAM_KEY", value: (t) => t.team_key },
      { label: "TEAM_ID", value: (t) => t.team_id },
    ];
    printTable(r.teams, cols);
  });
}

/* ── standings + season stats ─────────────────────────────────────────── */

export function cmdStandings(
  sport: string,
  flags: CommonFlags & { season?: string },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const r = await client.getStandings(sport, { season: flags.season });
    if (flags.json) return printJson(r);
    process.stdout.write(`${r.sport} ${r.season ?? ""} standings\n\n`);
    const cols: Column<(typeof r.teams)[number]>[] = [
      { label: "GROUP", value: (t) => t.division ?? t.conference ?? "" },
      { label: "TEAM", value: (t) => t.team },
      {
        label: "RECORD",
        value: (t) =>
          [t.wins, t.losses, t.ties ?? t.overtime_losses].filter((v) => v !== null).join("-"),
      },
      { label: "HOME", value: (t) => t.home_record ?? "" },
      { label: "ROAD", value: (t) => t.road_record ?? "" },
      { label: "STREAK", value: (t) => t.streak ?? "" },
    ];
    printTable(r.teams, cols);
  });
}

export function cmdSeasonStats(
  sport: string,
  player: string,
  flags: CommonFlags & {
    season?: string;
    seasonType?: string;
    opponent?: string;
    last?: number;
  },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const r = await client.getPlayerSeasonStats(sport, player, {
      season: flags.season,
      seasonType: flags.seasonType as "regular" | undefined,
      opponent: flags.opponent,
      last: flags.last,
    });
    if (flags.json) return printJson(r);
    process.stdout.write(
      `${r.player_name} — ${r.season ?? "no season"} ${r.season_type}, ${r.games} games\n\n`,
    );
    const rates = Object.entries(r.rates).map(([k, v]) => `${k} ${v}`);
    if (rates.length) process.stdout.write(`${rates.join("  ")}\n\n`);
    const rows = Object.keys(r.totals).map((k) => ({ k, avg: r.averages[k], total: r.totals[k] }));
    const cols: Column<(typeof rows)[number]>[] = [
      { label: "STAT", value: (x) => x.k },
      { label: "PER GAME", value: (x) => (x.avg === undefined ? "" : String(x.avg)) },
      { label: "TOTAL", value: (x) => String(x.total) },
    ];
    printTable(rows, cols);
  });
}

/* ── referees ─────────────────────────────────────────────────────────── */

export function cmdReferees(
  sport: string,
  name: string | undefined,
  flags: CommonFlags & {
    search?: string;
    since?: string;
    until?: string;
    limit?: number;
  },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const perMatch = (v: number | null) => (v == null ? "-" : v.toFixed(2));
    if (name) {
      const r = await client.getRefereeMatches(sport, name, {
        since: flags.since,
        until: flags.until,
        limit: flags.limit,
      });
      if (flags.json) return printJson(r);
      process.stdout.write(
        `${r.referee} — ${r.matches.length} of ${r.match_count} matches, ` +
          `${perMatch(r.yellow_cards_per_match)} yellows / ${perMatch(r.red_cards_per_match)} reds per graded match\n\n`,
      );
      const cols: Column<(typeof r.matches)[number]>[] = [
        { label: "DATE", value: (m) => formatTime(m.commence_time) },
        { label: "MATCH", value: (m) => `${m.home_team} v ${m.away_team}` },
        {
          label: "SCORE",
          value: (m) => (m.home_score == null ? "-" : `${m.home_score}-${m.away_score}`),
        },
        { label: "Y (H-A)", value: (m) => (m.yellow_cards == null ? "-" : `${m.yellow_cards} (${m.home_yellow_cards ?? "-"}-${m.away_yellow_cards ?? "-"})`) },
        { label: "R (H-A)", value: (m) => (m.red_cards == null ? "-" : `${m.red_cards} (${m.home_red_cards ?? "-"}-${m.away_red_cards ?? "-"})`) },
      ];
      printTable(r.matches, cols);
      return;
    }
    const r = await client.getReferees(sport, {
      search: flags.search,
      since: flags.since,
      until: flags.until,
    });
    if (flags.json) return printJson(r);
    process.stdout.write(`${r.sport} — ${r.count} referees\n\n`);
    const cols: Column<(typeof r.referees)[number]>[] = [
      { label: "REFEREE", value: (x) => x.referee },
      { label: "MATCHES", value: (x) => String(x.matches) },
      { label: "Y/MATCH", value: (x) => perMatch(x.yellow_cards_per_match) },
      { label: "R/MATCH", value: (x) => perMatch(x.red_cards_per_match) },
      { label: "CARDS/MATCH", value: (x) => perMatch(x.cards_per_match) },
      { label: "LAST", value: (x) => (x.last_match ? formatTime(x.last_match) : "-") },
      {
        label: "NEXT",
        value: (x) =>
          x.next_match
            ? `${formatTime(x.next_match.commence_time)} ${x.next_match.home_team} v ${x.next_match.away_team}`
            : "-",
      },
    ];
    printTable(r.referees, cols);
  });
}

/* ── coverage ─────────────────────────────────────────────────────────── */

export function cmdCoverageMarkets(
  sport: string,
  flags: CommonFlags & { days?: number; periods?: boolean; props?: boolean },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const r = await client.getMarketCoverage(sport, {
      days: flags.days,
      periods: flags.periods,
    });
    if (flags.json) return printJson(r);
    process.stdout.write(`${r.sport_key} — ${r.events} games in the next ${r.days} days\n\n`);
    const cols: Column<(typeof r.bookmakers)[number]>[] = [
      { label: "BOOK", value: (b) => b.key },
      { label: "GAMES", value: (b) => `${b.events}/${r.events}` },
      { label: "GAME LINES", value: (b) => String(new Set(b.game_lines.map((e) => e.market)).size), numeric: true },
      { label: "PROP MARKETS", value: (b) => String(b.prop_market_count), numeric: true },
    ];
    printTable(r.bookmakers, cols);
  });
}

export function cmdCoverageHistory(sport: string, flags: CommonFlags): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const r = await client.getHistoryCoverage(sport);
    if (flags.json) return printJson(r);
    const cols: Column<(typeof r.bookmakers)[number]>[] = [
      { label: "BOOK", value: (b) => b.key },
      { label: "HISTORY FROM", value: (b) => b.history_start ?? "-" },
      { label: "GAME LINES", value: (b) => b.game_lines_start ?? "-" },
      { label: "PROPS", value: (b) => b.props_start ?? "-" },
      { label: "LATEST", value: (b) => b.latest_event ?? "-" },
      { label: "EVENTS", value: (b) => String(b.events), numeric: true },
      { label: "RETIRED", value: (b) => (b.retired ? "yes" : "") },
    ];
    printTable(r.bookmakers, cols);
  });
}

/* ── dfs-payouts ─────────────────────────────────────────────────────── */

export function cmdDfsPayouts(
  flags: CommonFlags & { legWinProb?: number },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const t = await client.getDfsPayouts({ legWinProb: flags.legWinProb });
    if (flags.json) return printJson(t);
    const withEv = flags.legWinProb !== undefined;
    process.stdout.write(
      `PrizePicks payout schedule + per-leg breakeven` +
        (withEv ? ` @ ${(flags.legWinProb! * 100).toFixed(0)}% per leg` : "") +
        `\n\n`,
    );
    const cols: Column<(typeof t.plays)[number]>[] = [
      { label: "PLAY", value: (r) => r.play_type },
      { label: "LEGS", value: (r) => String(r.legs), numeric: true },
      {
        label: "ALL-HIT",
        value: (r) => `${r.all_correct_multiplier.toFixed(2)}x`,
        numeric: true,
      },
      {
        label: "BREAKEVEN",
        value: (r) => `${(r.breakeven_leg_win_prob * 100).toFixed(1)}%`,
        numeric: true,
      },
    ];
    if (withEv) {
      cols.push(
        {
          label: "EV/$1",
          value: (r) => (r.expected_return ?? 0).toFixed(3),
          numeric: true,
        },
        { label: "+EV?", value: (r) => (r.is_plus_ev ? "yes" : "no") },
      );
    }
    printTable(t.plays, cols);
    process.stdout.write(`\n${t.disclaimer}\n`);
  });
}

/* ── live (cross-sport in-progress games) ────────────────────────────── */

const LIVE_SPORTS = [
  "baseball_mlb",
  "basketball_nba",
  "hockey_nhl",
  "basketball_ncaab",
  "football_nfl",
  "football_ncaaf",
  "soccer_epl",
  "soccer_la_liga",
  "soccer_serie_a",
  "soccer_bundesliga",
  "soccer_ligue_1",
  "soccer_mls",
  "tennis",
  "golf",
  "mma_ufc",
];

export function cmdLive(flags: CommonFlags): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    // Hit /scores per sport in parallel and keep only `in_progress` rows.
    // Tolerates per-sport failure so one 404 doesn't abort the whole
    // command — the CLI is meant for casual terminal use, not strict
    // pipelines.
    type LiveRow = {
      sport: string;
      id: string;
      teams: string;
      score: string;
      period: string;
    };
    const settled = await Promise.allSettled(
      LIVE_SPORTS.map(async (sportKey): Promise<LiveRow[]> => {
        const scores = await client.getScores(sportKey, { daysFrom: 1 });
        return scores
          .filter((sc) => sc.status === "in_progress")
          .map((sc) => ({
            sport: sportKey,
            id: String(sc.id),
            teams: `${sc.away_team} @ ${sc.home_team}`,
            score:
              sc.home_score !== null && sc.away_score !== null
                ? `${sc.away_score}-${sc.home_score}`
                : "",
            period: typeof sc.period === "string" ? sc.period : "",
          }));
      }),
    );
    const rows: LiveRow[] = [];
    for (const r of settled) {
      if (r.status !== "fulfilled") continue;
      rows.push(...r.value);
    }
    if (flags.json) return printJson(rows);
    if (rows.length === 0) {
      process.stdout.write("(no games in progress right now)\n");
      return;
    }
    const cols: Column<LiveRow>[] = [
      { label: "SPORT", value: (r) => r.sport },
      { label: "ID", value: (r) => r.id },
      { label: "MATCHUP", value: (r) => r.teams },
      { label: "SCORE", value: (r) => r.score },
      { label: "PERIOD", value: (r) => r.period },
    ];
    printTable(rows, cols);
  });
}

/* ── ev (cross-book +EV) ────────────────────────────────────────────── */

export function cmdEv(
  sport: string,
  eventId: string,
  flags: CommonFlags & {
    markets?: string;
    bookmakers?: string;
    plus?: boolean;
    devig?: string;
    fairSource?: string;
    maxAge?: string;
  },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    if (flags.devig && flags.devig !== "multiplicative" && flags.devig !== "shin") {
      throw new Error(`--devig must be 'multiplicative' or 'shin' (got '${flags.devig}')`);
    }
    let maxAge: number | undefined;
    if (flags.maxAge !== undefined) {
      maxAge = Number(flags.maxAge);
      if (!Number.isInteger(maxAge) || maxAge < 0) {
        throw new Error(`--max-age must be a whole number of seconds >= 0 (got '${flags.maxAge}')`);
      }
    }
    const resp = await client.getEventEv(sport, eventId, {
      markets: parseMarketsFlag(flags.markets),
      // Narrows the prices, never the anchor: --bookmakers draftkings
      // still measures DK against Pinnacle.
      bookmakers: flags.bookmakers,
      devig: flags.devig as "multiplicative" | "shin" | undefined,
      fairSource: flags.fairSource,
      maxAge,
    });
    if (flags.json) return printJson(resp);
    type Row = {
      market: string;
      player: string;
      point: string;
      side: string;
      book: string;
      price: string;
      ev: string;
      plus: boolean;
    };
    const rows: Row[] = [];
    for (const line of resp.lines) {
      for (const o of line.outcomes) {
        rows.push({
          market: line.market_key,
          player: line.description,
          point: formatPoint(line.point),
          side: o.name,
          book: o.book_title,
          price: formatPrice(o.price),
          ev: `${o.ev_pct >= 0 ? "+" : ""}${o.ev_pct.toFixed(2)}%`,
          plus: o.is_plus_ev,
        });
      }
    }
    const filtered = flags.plus ? rows.filter((r) => r.plus) : rows;
    // Sort +EV first regardless of filter — the most-actionable rows
    // should land at the top of the terminal, not the bottom.
    filtered.sort((a, b) => parseFloat(b.ev) - parseFloat(a.ev));
    process.stdout.write(
      `${resp.away_team} @ ${resp.home_team} · fair anchor: ${resp.fair_source_default}\n`,
    );
    const cols: Column<Row>[] = [
      { label: "MARKET", value: (r) => r.market },
      { label: "PLAYER", value: (r) => truncate(r.player, 24) },
      { label: "LINE", value: (r) => r.point, numeric: true },
      { label: "SIDE", value: (r) => r.side },
      { label: "BOOK", value: (r) => r.book },
      { label: "PRICE", value: (r) => r.price, numeric: true },
      { label: "EV%", value: (r) => r.ev, numeric: true },
    ];
    printTable(filtered, cols);
  });
}

/* ── win-probability + facts ────────────────────────────────────────── */

const pct = (p: number | null): string =>
  p == null ? "—" : `${(p * 100).toFixed(1)}%`;

export function cmdWinProbability(
  sport: string,
  eventId: string | undefined,
  flags: CommonFlags & { history?: boolean; interval?: string },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    if (flags.history) {
      if (!eventId) throw new Error("--history needs an event id");
      const resp = await client.getEventWinProbabilityHistory(sport, eventId, {
        interval: (flags.interval ?? "5m") as "5m",
      });
      if (flags.json) return printJson(resp);
      process.stdout.write(`${resp.away_team} @ ${resp.home_team}\n`);
      printTable(resp.points, [
        { label: "AT", value: (p) => p.at },
        { label: "IN PLAY", value: (p) => (p.in_play ? "yes" : "") },
        { label: "AWAY", value: (p) => pct(p.away_win_prob), numeric: true },
        { label: "HOME", value: (p) => pct(p.home_win_prob), numeric: true },
        { label: "BOOKS", value: (p) => String(p.books), numeric: true },
      ]);
      return;
    }
    const resp = eventId
      ? await client.getEventWinProbability(sport, eventId)
      : await client.getWinProbability(sport);
    if (flags.json) return printJson(resp);
    const rows: WinProbabilityRow[] =
      "events" in resp ? (resp as SportWinProbabilityResponse).events : [resp as WinProbabilityRow];
    printTable(rows, [
      { label: "ID", value: (r) => r.id },
      { label: "AWAY", value: (r) => truncate(r.away_team, 24) },
      { label: "WIN", value: (r) => pct(r.away_win_prob), numeric: true },
      { label: "HOME", value: (r) => truncate(r.home_team, 24) },
      { label: "WIN", value: (r) => pct(r.home_win_prob), numeric: true },
      { label: "DRAW", value: (r) => pct(r.draw_prob), numeric: true },
      { label: "LIVE", value: (r) => (r.live ? "yes" : "") },
      { label: "BOOKS", value: (r) => String(r.books.length), numeric: true },
    ]);
  });
}

export function cmdFacts(
  sport: string,
  eventId: string,
  flags: CommonFlags & { markets?: string; player?: string },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const resp = await client.getEventFacts(sport, eventId, {
      markets: parseMarketsFlag(flags.markets),
      player: flags.player,
    });
    if (flags.json) return printJson(resp);
    for (const f of resp.facts) {
      process.stdout.write(`${f.text} (${f.best_price > 0 ? "+" : ""}${f.best_price} ${f.best_book})\n`);
    }
  });
}

/* ── projections ────────────────────────────────────────────────────── */

export function cmdProjections(
  sport: string,
  eventId: string,
  flags: CommonFlags & { markets?: string },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const resp = await client.getEventProjections(sport, eventId, {
      markets: parseMarketsFlag(flags.markets),
    });
    if (flags.json) return printJson(resp);
    type Row = {
      market: string;
      player: string;
      value: string;
      prob: string;
      books: string;
    };
    const rows: Row[] = resp.projections.map((r) => ({
      market: r.market_key,
      player: r.player,
      value: r.projected_value == null ? "—" : String(r.projected_value),
      prob:
        r.consensus_over_prob == null
          ? "—"
          : `${(r.consensus_over_prob * 100).toFixed(1)}%`,
      books: String(r.books_contributing),
    }));
    process.stdout.write(
      `${resp.away_team} @ ${resp.home_team} · market-implied (not a forecast)\n`,
    );
    const cols: Column<Row>[] = [
      { label: "MARKET", value: (r) => r.market },
      { label: "PLAYER", value: (r) => truncate(r.player, 24) },
      { label: "PROJECTED", value: (r) => r.value, numeric: true },
      { label: "P(OVER)", value: (r) => r.prob, numeric: true },
      { label: "BOOKS", value: (r) => r.books, numeric: true },
    ];
    printTable(rows, cols);
  });
}

/* ── best-line ──────────────────────────────────────────────────────── */

export function cmdBestLine(
  sport: string,
  eventId: string,
  flags: CommonFlags & { markets?: string; bookmakers?: string; links?: boolean },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const resp = await client.getEventBestLine(sport, eventId, {
      markets: parseMarketsFlag(flags.markets),
      bookmakers: flags.bookmakers,
      includeLinks: flags.links,
    });
    if (flags.json) return printJson(resp);
    type Row = {
      market: string;
      player: string;
      point: string;
      side: string;
      book: string;
      price: string;
      books: string;
    };
    const rows: Row[] = [];
    for (const line of resp.lines) {
      for (const [side, info] of Object.entries(line.sides)) {
        rows.push({
          market: line.market_key,
          player: line.description,
          point: formatPoint(line.point),
          side,
          book: info.best.book_title,
          price: formatPrice(info.best.price),
          books: String(info.all_prices.length),
        });
      }
    }
    process.stdout.write(
      `${resp.away_team} @ ${resp.home_team} · books considered: ${resp.books_considered.join(", ")}\n`,
    );
    const cols: Column<Row>[] = [
      { label: "MARKET", value: (r) => r.market },
      { label: "PLAYER", value: (r) => truncate(r.player, 24) },
      { label: "LINE", value: (r) => r.point, numeric: true },
      { label: "SIDE", value: (r) => r.side },
      { label: "BEST BOOK", value: (r) => r.book },
      { label: "PRICE", value: (r) => r.price, numeric: true },
      { label: "N BOOKS", value: (r) => r.books, numeric: true },
    ];
    printTable(rows, cols);
    if (flags.links) {
      const links = new Map<string, string>();
      const appLinks = new Map<string, string>();
      for (const line of resp.lines) {
        for (const info of Object.values(line.sides)) {
          for (const price of info.all_prices) {
            const p = price as {
              link?: string | null;
              app_link?: string | null;
            };
            if (p.link) links.set(price.book_title, p.link);
            // Mobile app-open deep link (ProphetX only today).
            if (p.app_link) appLinks.set(price.book_title, p.app_link);
          }
        }
      }
      if (links.size || appLinks.size) {
        process.stdout.write("\nEvent pages:\n");
        for (const [title, link] of links) {
          process.stdout.write(`  ${title}: ${link}\n`);
        }
        for (const [title, link] of appLinks) {
          process.stdout.write(`  ${title} (app): ${link}\n`);
        }
      }
    }
  });
}

/* ── players (search) ───────────────────────────────────────────────── */

export function cmdPlayers(
  sport: string,
  search: string,
  flags: CommonFlags & { limit?: number },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const resp = await client.searchPlayers(sport, search, {
      limit: flags.limit,
    });
    if (flags.json) return printJson(resp);
    process.stdout.write(
      `${resp.sport_key} · "${resp.search}" (${resp.players.length} players)\n`,
    );
    type Player = (typeof resp.players)[number];
    const cols: Column<Player>[] = [
      { label: "PLAYER_ID", value: (r) => r.player_id },
      { label: "NAME", value: (r) => r.name },
      { label: "KNOWN_NAMES", value: (r) => r.known_names.join(", ") },
    ];
    printTable(resp.players, cols);
  });
}

/* ── player-history ─────────────────────────────────────────────────── */

export function cmdPlayerHistory(
  sport: string,
  player: string,
  flags: CommonFlags & {
    market: string;
    bookmaker?: string;
    limit?: number;
    mainLineOnly?: boolean;
  },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const resp = await client.getPlayerHistory(sport, player, {
      market: flags.market,
      bookmaker: flags.bookmaker,
      limit: flags.limit,
      mainLineOnly: flags.mainLineOnly,
    });
    if (flags.json) return printJson(resp);
    const pid = resp.player_id ? ` [${resp.player_id}]` : "";
    process.stdout.write(
      `${resp.player_name}${pid} · ${resp.market} (${resp.entries.length} entries)\n`,
    );
    type Entry = (typeof resp.entries)[number];
    const cols: Column<Entry>[] = [
      { label: "DATE", value: (r) => formatTime(r.commence_time).slice(0, 10) },
      { label: "MATCHUP", value: (r) => `${r.away_team} @ ${r.home_team}` },
      { label: "BOOK", value: (r) => r.bookmaker_title },
      {
        label: "LINE",
        value: (r) => formatPoint(r.line),
        numeric: true,
      },
      {
        // "M" = the book's main line; blank = an alt-ladder rung.
        // "*" = the book moved this line after the game started.
        label: "MAIN",
        value: (r) =>
          `${r.is_main_line ? "M" : ""}${r.line_moved_in_play ? "*" : ""}`,
      },
      { label: "OVER", value: (r) => formatPrice(r.over_price), numeric: true },
      {
        label: "UNDER",
        value: (r) => formatPrice(r.under_price),
        numeric: true,
      },
      {
        label: "ACTUAL",
        value: (r) => (r.actual_value === null ? "" : String(r.actual_value)),
        numeric: true,
      },
      {
        label: "RESULT",
        value: (r) => {
          if (r.over_result === "won") return "OVER ✓";
          if (r.under_result === "won") return "UNDER ✓";
          if (r.over_result === "push" || r.under_result === "push") return "PUSH";
          if (r.over_result === "void" || r.under_result === "void") return "VOID";
          return "";
        },
      },
    ];
    printTable(resp.entries, cols);
  });
}

/* ── player-games ───────────────────────────────────────────────────── */

export function cmdPlayerGames(
  sport: string,
  player: string,
  flags: CommonFlags & {
    limit?: number;
    opponent?: string;
    statType?: string;
  },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const resp = await client.getPlayerGames(sport, player, {
      limit: flags.limit,
      opponent: flags.opponent,
      statType: flags.statType,
    });
    if (flags.json) return printJson(resp);

    const scope = resp.opponent ? ` vs ${resp.opponent}` : "";
    process.stdout.write(
      `${resp.player_name}${scope} (${resp.games.length} games)\n`,
    );
    if (resp.games.length === 0) return;

    // Columns are data-driven: the stat vocabulary differs per sport, and
    // within a sport a game can carry a stat an earlier one didn't (a pitcher
    // in one row, a batter in the next), so take the union across games and
    // keep first-seen order rather than hardcoding a per-sport list.
    const statNames: string[] = [];
    for (const g of resp.games) {
      for (const name of Object.keys(g.stats)) {
        if (!statNames.includes(name)) statNames.push(name);
      }
    }

    type Game = (typeof resp.games)[number];
    const cols: Column<Game>[] = [
      { label: "DATE", value: (g) => formatTime(g.commence_time).slice(0, 10) },
      {
        label: "OPP",
        value: (g) =>
          g.opponent === null
            ? `${g.away_team} @ ${g.home_team}`
            : `${g.is_home ? "vs" : "@"} ${g.opponent}`,
      },
      ...statNames.map((name) => ({
        label: name.toUpperCase(),
        value: (g: Game) => {
          const v = g.stats[name];
          // A stat absent for this game is blank, never 0 — the player may
          // simply not have been measured on it (a batter has no pitching
          // line), and printing 0 would read as a real result.
          return v === undefined ? "" : String(v);
        },
        numeric: true,
      })),
    ];
    printTable(resp.games, cols);
  });
}

/* ── player-trends ──────────────────────────────────────────────────── */

function formatOverPct(w: HitRateSplit | null): string {
  if (!w || w.over_pct === null || w.over_pct === undefined) return "";
  return `${w.over_pct.toFixed(0)}%`;
}

export function cmdPlayerTrends(
  sport: string,
  player: string,
  flags: CommonFlags & {
    market?: string;
    dfsOddsType?: "standard" | "goblin" | "demon";
  },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const resp = await client.getPlayerTrends(sport, player, {
      market: flags.market,
      dfsOddsType: flags.dfsOddsType,
    });
    if (flags.json) return printJson(resp);
    process.stdout.write(
      `${resp.player_name} · ${resp.sport_key} (${resp.markets.length} markets)\n`,
    );
    const cols: Column<PlayerMarketTrend>[] = [
      { label: "MARKET", value: (r) => r.market },
      {
        label: "GAMES",
        value: (r) => String(r.games_graded),
        numeric: true,
      },
      { label: "LINE", value: (r) => formatPoint(r.recent_line), numeric: true },
      {
        label: "AVG",
        value: (r) =>
          r.avg_actual === null || r.avg_actual === undefined
            ? ""
            : r.avg_actual.toFixed(2),
        numeric: true,
      },
      { label: "L5 O%", value: (r) => formatOverPct(r.last_5), numeric: true },
      { label: "L10 O%", value: (r) => formatOverPct(r.last_10), numeric: true },
      { label: "L20 O%", value: (r) => formatOverPct(r.last_20), numeric: true },
      {
        label: "STREAK",
        value: (r) => {
          const s = r.current_streak;
          if (!s) return "";
          return `${s.length}× ${s.result}`;
        },
      },
    ];
    printTable(resp.markets, cols);
  });
}

/* ── export-resolved-props ──────────────────────────────────────────── */

export function cmdExportResolvedProps(
  flags: CommonFlags & {
    sport: string;
    market?: string;
    bookmaker?: string;
    since?: string;
    until?: string;
    out?: string;
  },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    if (flags.out) {
      const path = await client.exportResolvedProps({
        sport: flags.sport,
        market: flags.market,
        bookmaker: flags.bookmaker,
        since: flags.since,
        until: flags.until,
        outPath: flags.out,
      });
      process.stdout.write(`exported → ${path}\n`);
      return;
    }
    // No --out: stream raw CSV bytes straight to stdout so a user can
    // pipe `propline export-resolved-props --sport mlb | head` to
    // sample. --json is meaningless here since the API only emits CSV;
    // we ignore it for this command.
    const buf = await client.exportResolvedProps({
      sport: flags.sport,
      market: flags.market,
      bookmaker: flags.bookmaker,
      since: flags.since,
      until: flags.until,
    });
    process.stdout.write(buf);
  });
}

/* ── export-odds-history ────────────────────────────────────────────── */

export function cmdExportOddsHistory(
  flags: CommonFlags & {
    sport: string;
    market?: string;
    bookmaker?: string;
    since?: string;
    until?: string;
    out?: string;
  },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    if (flags.out) {
      const path = await client.exportOddsHistory({
        sport: flags.sport,
        market: flags.market,
        bookmaker: flags.bookmaker,
        since: flags.since,
        until: flags.until,
        outPath: flags.out,
      });
      process.stdout.write(`exported → ${path}\n`);
      return;
    }
    // No --out: stream raw CSV bytes to stdout. The API only emits CSV,
    // so --json is meaningless here and ignored. This dataset is large —
    // pass --since/--until to page month-by-month.
    const buf = await client.exportOddsHistory({
      sport: flags.sport,
      market: flags.market,
      bookmaker: flags.bookmaker,
      since: flags.since,
      until: flags.until,
    });
    process.stdout.write(buf);
  });
}

/* ── bets (tracking) ────────────────────────────────────────────────── */

type TrackedBetRow = {
  bet_id: number | null;
  ref?: string | null;
  status: string;
  result?: string | null;
  reason?: string | null;
  stake?: number | null;
  price?: number | null;
  profit?: number | null;
  parlay: boolean;
  legs: { market: string; selection: string; point?: number | null }[];
  settled_at?: string | null;
};

function readStdin(): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    let buf = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => (buf += c));
    process.stdin.on("end", () => resolve(buf));
    process.stdin.on("error", reject);
  });
}

function printTrackedBets(bets: TrackedBetRow[]): void {
  const cols: Column<TrackedBetRow>[] = [
    { label: "ID", value: (r) => (r.bet_id === null ? "" : String(r.bet_id)), numeric: true },
    { label: "REF", value: (r) => truncate(r.ref ?? "", 20) },
    { label: "STATUS", value: (r) => r.status },
    { label: "RESULT", value: (r) => r.result ?? r.reason ?? "" },
    {
      label: "BET",
      value: (r) =>
        r.parlay
          ? `${r.legs.length}-leg parlay`
          : truncate(
              r.legs[0]
                ? `${r.legs[0].selection} ${r.legs[0].market} ${formatPoint(r.legs[0].point)}`.trim()
                : "",
              44,
            ),
    },
    { label: "PRICE", value: (r) => formatPrice(r.price), numeric: true },
    { label: "PROFIT", value: (r) => (r.profit == null ? "" : r.profit.toFixed(2)), numeric: true },
    { label: "SETTLED", value: (r) => formatTime(r.settled_at) },
  ];
  printTable(bets, cols);
}

export function cmdBetsTrack(file: string, flags: CommonFlags): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const raw = file === "-" ? await readStdin() : await readFile(file, "utf8");
    const bets = JSON.parse(raw);
    if (!Array.isArray(bets)) throw new Error("the file must hold a JSON array of bets");
    const res = await client.trackBets(bets);
    if (flags.json) return printJson(res);
    printTrackedBets(res.bets as TrackedBetRow[]);
    process.stdout.write(
      `open bets: ${res.open_bets} of ${res.open_bet_limit}` +
        (res.push ? "\n" : " (no webhook push on this plan; use `propline bets list`)\n"),
    );
  });
}

export function cmdBetsList(
  flags: CommonFlags & { status?: string; since?: string; limit?: number; beforeId?: number },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const res = await client.listTrackedBets({
      status: flags.status as "open" | "settled" | "expired" | undefined,
      since: flags.since,
      limit: flags.limit,
      beforeId: flags.beforeId,
    });
    if (flags.json) return printJson(res);
    printTrackedBets(res.bets as TrackedBetRow[]);
    process.stdout.write(`open bets: ${res.open_bets} of ${res.open_bet_limit}\n`);
  });
}

function betId(id: string): number {
  const numeric = Number(id);
  if (!Number.isFinite(numeric)) throw new Error(`bet id must be numeric: ${id}`);
  return numeric;
}

export function cmdBetsGet(id: string, flags: CommonFlags): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const bet = await client.getTrackedBet(betId(id));
    if (flags.json) return printJson(bet);
    printTrackedBets([bet as TrackedBetRow]);
  });
}

export function cmdBetsUntrack(id: string, flags: CommonFlags): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const numeric = betId(id);
    await client.untrackBet(numeric);
    if (flags.json) return printJson({ ok: true, bet_id: numeric });
    process.stdout.write(`bet ${numeric} is no longer tracked.\n`);
  });
}

// bet slips

export function cmdSlipShare(flags: CommonFlags & { title?: string; bets?: string }): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const betIds = flags.bets ? flags.bets.split(",").map((b) => betId(b.trim())) : undefined;
    const slip = await client.createSlip({ betIds, title: flags.title });
    if (flags.json) return printJson(slip);
    process.stdout.write(`${slip.url}  (${slip.bet_ids.length} bets)\n`);
  });
}

export function cmdSlipShow(id: string, flags: CommonFlags): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const slip = await client.getSlip(id);
    if (flags.json) return printJson(slip);
    const s = slip.summary;
    process.stdout.write(
      `${slip.title ?? "Bet slip"}: ${s.bets} bets, $${s.staked} staked, ` +
        `$${s.to_win} to win on open bets, ${s.won}-${s.lost} settled\n`,
    );
    for (const b of slip.bets) {
      const money = b.status === "open" ? `to win $${b.to_win ?? "?"}` : `${b.result} ${b.profit ?? ""}`;
      process.stdout.write(`- $${b.stake ?? "?"} ${b.parlay ? "parlay" : "single"}: ${money}\n`);
      for (const l of b.legs) {
        const g = l.game;
        const live =
          g && g.status === "in_progress"
            ? ` [${g.away_score}-${g.home_score} ${[g.period, g.clock].filter(Boolean).join(" ")}]`
            : "";
        const prog = l.progress ? ` ${l.progress.value} ${l.progress.stat_label} vs ${l.progress.line}` : "";
        process.stdout.write(`    ${l.selection ?? ""} ${l.side ?? ""} ${l.point ?? ""} (${l.market})${live}${prog}\n`);
      }
    }
  });
}

export function cmdSlipList(flags: CommonFlags): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const rows = await client.listSlips();
    if (flags.json) return printJson(rows);
    for (const r of rows) process.stdout.write(`${r.url}  ${r.title ?? ""}  (${r.bet_ids.length} bets)\n`);
  });
}

export function cmdSlipDelete(id: string, flags: CommonFlags): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    await client.deleteSlip(id);
    if (flags.json) return printJson({ ok: true, slip_id: id });
    process.stdout.write(`slip ${id} deleted.\n`);
  });
}

/* ── verified records ───────────────────────────────────────────────── */

export function cmdRecordShow(
  handle: string,
  flags: CommonFlags & { limit?: number },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const rec = await client.getRecord(handle, { limit: flags.limit });
    if (flags.json) return printJson(rec);
    const line = (label: string, s: typeof rec.all_time) =>
      `${label}: ${s.won}-${s.lost}${s.push_or_void ? `-${s.push_or_void}` : ""}` +
      `  ${s.units_profit > 0 ? "+" : ""}${s.units_profit.toFixed(2)}u` +
      `  ROI ${s.roi_pct == null ? "n/a" : `${s.roi_pct}%`}\n`;
    process.stdout.write(`${rec.display_name} (@${rec.handle})\n`);
    process.stdout.write(line("all time    ", rec.all_time));
    process.stdout.write(line("last 30 days", rec.last_30_days));
    process.stdout.write(
      `pending: ${rec.pending}  not yet started (hidden): ${rec.not_yet_started}\n\n`,
    );
    type P = (typeof rec.picks)[number];
    const cols: Column<P>[] = [
      { label: "GAME DAY", value: (r) => formatTime(r.starts_at) },
      {
        label: "PICK",
        value: (r) =>
          r.parlay
            ? `${r.legs.length}-leg parlay`
            : truncate(
                r.legs[0]
                  ? `${r.legs[0].selection ?? ""} ${r.legs[0].side ?? ""} ${formatPoint(r.legs[0].point)} ${r.legs[0].market ?? ""}`
                      .replace(/\s+/g, " ")
                      .trim()
                  : "",
                48,
              ),
      },
      { label: "PRICE", value: (r) => (r.parlay ? "" : formatPrice(r.legs[0]?.price)), numeric: true },
      { label: "UNITS", value: (r) => String(r.stake), numeric: true },
      { label: "RESULT", value: (r) => r.result },
      { label: "+/-", value: (r) => (r.profit == null ? "" : r.profit.toFixed(2)), numeric: true },
    ];
    printTable(rec.picks, cols);
  });
}

export function cmdRecordCreate(
  flags: CommonFlags & { handle?: string; name?: string; bio?: string },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const prof = await client.createRecord({
      handle: flags.handle,
      display_name: flags.name,
      bio: flags.bio,
    });
    if (flags.json) return printJson(prof);
    process.stdout.write(`${prof.display_name} (@${prof.handle})\n${prof.url}\n`);
  });
}

export function cmdRecordMe(flags: CommonFlags): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const prof = await client.getMyRecord();
    if (flags.json) return printJson(prof);
    process.stdout.write(`${prof.display_name} (@${prof.handle})\n${prof.url}\n`);
  });
}

export function cmdRecordPick(file: string, flags: CommonFlags): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const raw = file === "-" ? await readStdin() : await readFile(file, "utf8");
    const picks = JSON.parse(raw);
    if (!Array.isArray(picks)) throw new Error("the file must hold a JSON array of picks");
    const res = await client.addVerifiedPicks(picks);
    if (flags.json) return printJson(res);
    printTrackedBets(res.bets as TrackedBetRow[]);
  });
}

/* ── webhooks ───────────────────────────────────────────────────────── */

export function cmdWebhooksList(flags: CommonFlags): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const hooks = await client.listWebhooks();
    if (flags.json) return printJson(hooks);
    type H = (typeof hooks)[number];
    const cols: Column<H>[] = [
      { label: "ID", value: (r) => String(r.id), numeric: true },
      { label: "URL", value: (r) => truncate(r.url, 50) },
      { label: "EVENTS", value: (r) => (r.events ?? []).join(",") },
      { label: "ACTIVE", value: (r) => (r.active ? "yes" : "no") },
      { label: "SPORT", value: (r) => r.filter_sport_key ?? "" },
      { label: "MARKET", value: (r) => r.filter_market_key ?? "" },
      { label: "CREATED", value: (r) => formatTime(r.created_at) },
    ];
    printTable(hooks, cols);
  });
}

export function cmdWebhooksCreate(
  flags: CommonFlags & {
    url: string;
    events?: string;
    sport?: string;
    market?: string;
    player?: string;
    bookmakers?: string;
    eventId?: number;
    minPriceChangePct?: number;
    minSteamScore?: number;
    minBooksAgreeing?: number;
    minEvPct?: number;
    maxEvPct?: number;
    evFairSource?: string;
    batchMax?: number;
    pregameOnly?: boolean;
  },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const events = flags.events
      ? (flags.events.split(",").map((s) => s.trim()) as Array<
          "line_movement" | "resolution" | "steam" | "market_suspended" | "ev" | "line_added" | "line_pulled"
        >)
      : undefined;
    const hook = await client.createWebhook({
      url: flags.url,
      events,
      filterSportKey: flags.sport,
      filterMarketKey: flags.market,
      filterPlayerName: flags.player,
      filterBookmakerKey: flags.bookmakers,
      filterEventId: flags.eventId,
      minPriceChangePct: flags.minPriceChangePct,
      minSteamScore: flags.minSteamScore,
      minBooksAgreeing: flags.minBooksAgreeing,
      minEvPct: flags.minEvPct,
      maxEvPct: flags.maxEvPct,
      evFairSource: flags.evFairSource,
      batchMax: flags.batchMax,
      pregameOnly: flags.pregameOnly,
    });
    if (flags.json) return printJson(hook);
    process.stdout.write(
      `webhook ${hook.id} created.\n` +
        `url:    ${hook.url}\n` +
        `events: ${(hook.events ?? []).join(",") || "(all)"}\n` +
        `secret: ${hook.secret}\n\n` +
        `STORE THE SECRET NOW — it's only revealed once. Use it to verify\n` +
        `the X-PropLine-Signature header on every delivery.\n`,
    );
  });
}

export function cmdWebhooksDelete(
  id: string,
  flags: CommonFlags,
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const numeric = Number(id);
    if (!Number.isFinite(numeric)) {
      throw new Error(`webhook id must be numeric: ${id}`);
    }
    await client.deleteWebhook(numeric);
    if (flags.json) return printJson({ ok: true, id: numeric });
    process.stdout.write(`webhook ${numeric} deleted.\n`);
  });
}

export function cmdWebhooksTest(id: string, flags: CommonFlags): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const numeric = Number(id);
    if (!Number.isFinite(numeric)) {
      throw new Error(`webhook id must be numeric: ${id}`);
    }
    const result = await client.testWebhook(numeric);
    if (flags.json) return printJson(result);
    process.stdout.write(`test payload queued for webhook ${numeric}.\n`);
  });
}

export function cmdWebhooksDeliveries(
  id: string,
  flags: CommonFlags & { limit?: number; beforeId?: number },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const numeric = Number(id);
    if (!Number.isFinite(numeric)) {
      throw new Error(`webhook id must be numeric: ${id}`);
    }
    const deliveries = await client.listWebhookDeliveries(numeric, {
      limit: flags.limit,
      beforeId: flags.beforeId,
    });
    if (flags.json) return printJson(deliveries);
    type D = (typeof deliveries)[number];
    const cols: Column<D>[] = [
      { label: "ID", value: (r) => String(r.id), numeric: true },
      { label: "STATUS", value: (r) => String(r.status) },
      {
        label: "RESP",
        value: (r) => (r.response_code === null ? "" : String(r.response_code)),
        numeric: true,
      },
      { label: "ATTEMPTS", value: (r) => String(r.attempts), numeric: true },
      { label: "DELIVERED", value: (r) => formatTime(r.delivered_at) },
    ];
    printTable(deliveries, cols);
  });
}

export function cmdWebhooksReplay(
  id: string,
  flags: CommonFlags & { sinceSeq?: number; limit?: number; all?: boolean },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const numeric = Number(id);
    if (!Number.isFinite(numeric)) {
      throw new Error(`webhook id must be numeric: ${id}`);
    }

    let cursor = flags.sinceSeq ?? 0;
    const collected: Awaited<
      ReturnType<typeof client.replayWebhookEvents>
    >["events"] = [];
    let page = await client.replayWebhookEvents(numeric, {
      sinceSeq: cursor,
      limit: flags.limit,
    });
    let truncated = page.truncated;
    collected.push(...page.events);
    cursor = page.next_seq;

    // --all follows the cursor to the end of the retained window; without it
    // a single page is fetched, which is the right default for eyeballing.
    while (flags.all && page.has_more) {
      page = await client.replayWebhookEvents(numeric, {
        sinceSeq: cursor,
        limit: flags.limit,
      });
      truncated = truncated || page.truncated;
      collected.push(...page.events);
      cursor = page.next_seq;
    }

    if (flags.json) {
      return printJson({ ...page, events: collected, truncated });
    }

    type E = (typeof collected)[number];
    const cols: Column<E>[] = [
      { label: "SEQ", value: (r) => String(r.seq), numeric: true },
      { label: "EVENT", value: (r) => String(r.event_type) },
      { label: "CREATED", value: (r) => formatTime(r.created_at) },
      { label: "DELIVERY", value: (r) => String(r.delivery_id), numeric: true },
    ];
    printTable(collected, cols);

    // The whole reason this endpoint returns an object rather than a list: a
    // short page must never read as "you are caught up".
    if (truncated) {
      process.stderr.write(
        "warning: events after your cursor have aged out of retention and " +
          "cannot be replayed — resync from the REST endpoints.\n",
      );
    }
    const behind = page.latest_seq - cursor;
    process.stdout.write(
      `\ncursor ${cursor} of ${page.latest_seq}` +
        (behind > 0 ? ` (${behind} event(s) still ahead)` : " (caught up)") +
        "\n",
    );
  });
}

export function cmdStream(
  id: string,
  flags: CommonFlags & { sinceSeq?: number; once?: boolean },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const numeric = Number(id);
    if (!Number.isFinite(numeric)) {
      throw new Error(`webhook id must be numeric: ${id}`);
    }

    // Line-delimited JSON on stdout so this pipes into jq. The human-readable
    // status goes to stderr, which keeps stdout a clean data stream.
    for await (const ev of client.stream({
      webhookId: numeric,
      sinceSeq: flags.sinceSeq,
      reconnect: !flags.once,
      onTruncated: (ready) => {
        process.stderr.write(
          `warning: events after seq ${ready.since_seq} aged out of retention ` +
            `and cannot be replayed — resync from the REST endpoints.\n`,
        );
      },
      onReady: (ready) => {
        process.stderr.write(
          `connected: webhook ${ready.webhook_id}, latest_seq ${ready.latest_seq}\n`,
        );
      },
    })) {
      if (flags.json) {
        process.stdout.write(JSON.stringify(ev) + "\n");
      } else {
        const who = (ev.data as Record<string, unknown>)?.player_name ?? "";
        process.stdout.write(
          `${String(ev.seq).padStart(8)}  ${ev.event_type}  ${who}\n`,
        );
      }
    }
  });
}

/* ── history ────────────────────────────────────────────────────────── */

export function cmdHistory(
  sport: string,
  eventId: string,
  flags: CommonFlags & {
    markets?: string;
    bookmakers?: string;
    from?: string;
    to?: string;
    relativeFrom?: string;
    relativeTo?: string;
    interval?: string;
    changesOnly?: boolean;
    period?: string;
  },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const markets = parseMarketsFlag(flags.markets);
    const hist = await client.getOddsHistory(sport, eventId, {
      markets,
      bookmakers: flags.bookmakers,
      from: flags.from,
      to: flags.to,
      relativeFrom: flags.relativeFrom,
      relativeTo: flags.relativeTo,
      interval: flags.interval as
        | "30s"
        | "1m"
        | "5m"
        | "15m"
        | "30m"
        | "1h"
        | undefined,
      changesOnly: flags.changesOnly,
      period: flags.period,
    });
    if (flags.json) return printJson(hist);
    type Row = {
      book: string;
      market: string;
      player: string;
      side: string;
      when: string;
      point: string;
      price: string;
    };
    const rows: Row[] = [];
    for (const book of hist.bookmakers ?? []) {
      for (const m of book.markets ?? []) {
        for (const o of m.outcomes ?? []) {
          for (const s of o.snapshots ?? []) {
            rows.push({
              book: book.title ?? book.key,
              market: m.key,
              player: o.description ?? "",
              side: o.name,
              when: formatTime(s.recorded_at),
              point: formatPoint(s.point ?? null),
              price: formatPrice(s.price),
            });
          }
        }
      }
    }
    if (rows.length === 0) {
      process.stdout.write(
        `(no snapshots returned — check tier access and the time window)\n`,
      );
      return;
    }
    const cols: Column<Row>[] = [
      { label: "BOOK", value: (r) => r.book },
      { label: "MARKET", value: (r) => r.market },
      { label: "PLAYER", value: (r) => truncate(r.player, 24) },
      { label: "SIDE", value: (r) => r.side },
      { label: "WHEN", value: (r) => r.when },
      { label: "LINE", value: (r) => r.point, numeric: true },
      { label: "PRICE", value: (r) => r.price, numeric: true },
    ];
    printTable(rows, cols);
  });
}

/* ── depth-history ──────────────────────────────────────────────────── */

export function cmdDepthHistory(
  sport: string,
  eventId: string,
  flags: CommonFlags & {
    markets?: string;
    bookmakers?: string;
    from?: string;
    to?: string;
    interval?: string;
    period?: string;
    limit?: number;
  },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const page = await client.getDepthHistory(sport, eventId, {
      markets: parseMarketsFlag(flags.markets),
      bookmakers: flags.bookmakers,
      from: flags.from,
      to: flags.to,
      interval: flags.interval as
        | "30s" | "1m" | "5m" | "15m" | "30m" | "1h" | undefined,
      period: flags.period,
      limit: flags.limit,
    });
    if (flags.json) return printJson(page);
    type Row = {
      book: string; market: string; player: string; side: string;
      when: string; point: string; price: string; size: string; levels: string;
    };
    const rows: Row[] = [];
    for (const book of page.bookmakers ?? []) {
      for (const m of book.markets ?? []) {
        for (const o of m.outcomes ?? []) {
          for (const s of o.snapshots ?? []) {
            rows.push({
              book: book.title ?? book.key,
              market: m.key,
              player: o.description ?? "",
              side: o.name,
              when: formatTime(s.recorded_at),
              point: formatPoint(s.point ?? null),
              price: formatPrice(s.price),
              size: s.liquidity == null ? "-" : `$${Math.round(s.liquidity)}`,
              levels: String(s.depth?.length ?? 0),
            });
          }
        }
      }
    }
    if (rows.length === 0) {
      process.stdout.write(
        `(no depth history returned — exchanges only, recorded from 2026-11-10)\n`,
      );
      return;
    }
    printTable(rows, [
      { label: "BOOK", value: (r) => r.book },
      { label: "MARKET", value: (r) => r.market },
      { label: "PLAYER", value: (r) => truncate(r.player, 24) },
      { label: "SIDE", value: (r) => r.side },
      { label: "WHEN", value: (r) => r.when },
      { label: "LINE", value: (r) => r.point, numeric: true },
      { label: "PRICE", value: (r) => r.price, numeric: true },
      { label: "SIZE", value: (r) => r.size, numeric: true },
      { label: "LEVELS", value: (r) => r.levels, numeric: true },
    ]);
    if (page.next_from) {
      process.stdout.write(`\nmore: --from ${page.next_from}\n`);
    }
  });
}

/* ── closing ────────────────────────────────────────────────────────── */

export function cmdSgp(
  sport: string,
  eventId: string,
  file: string,
  flags: CommonFlags & { bookmaker?: string },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const raw =
      file === "-"
        ? await new Promise<string>((resolve, reject) => {
            let buf = "";
            process.stdin.setEncoding("utf8");
            process.stdin.on("data", (c) => (buf += c));
            process.stdin.on("end", () => resolve(buf));
            process.stdin.on("error", reject);
          })
        : await readFile(file, "utf8");
    let legs: unknown;
    try {
      legs = JSON.parse(raw);
    } catch (e) {
      throw new Error(
        `Could not parse ${file === "-" ? "stdin" : file} as JSON: ${
          (e as Error).message
        }`,
      );
    }
    if (!Array.isArray(legs)) {
      throw new Error("Expected a JSON array of leg objects (market, name, description, point, period).");
    }

    const q = await client.priceSgp(
      sport,
      eventId,
      legs as never,
      flags.bookmaker ?? "fanduel",
    );
    if (flags.json) return printJson(q);

    if ("quotes" in q) {
      // bookmaker=all — every book on the same legs, side by side.
      type SgpOne = Awaited<ReturnType<PropLine["priceSgp"]>>;
      type SgpAll = {
        away_team: string; home_team: string; redacted?: boolean;
        best_bookmaker: string | null;
        quotes: SgpOne[];
        errors: { bookmaker_title: string; status: number; error: string | null }[];
      };
      const all = q as unknown as SgpAll;
      process.stdout.write(`${all.away_team} @ ${all.home_team} · all books\n`);
      if (all.redacted) {
        process.stdout.write("(free tier — prices redacted; Hobby+ unlocks the quotes)\n");
      }
      type BookRow = { book: string; sgp: string; indep: string; corr: string; note: string };
      const bookRows: BookRow[] = [
        ...all.quotes.map((x) => ({
          book: x.bookmaker_title,
          sgp: x.sgp_price === null || x.sgp_price === undefined ? "" : formatPrice(x.sgp_price),
          indep:
            x.independent_price === null || x.independent_price === undefined
              ? ""
              : formatPrice(x.independent_price),
          corr: x.correlation_factor === null || x.correlation_factor === undefined ? "" : `×${x.correlation_factor}`,
          note: x.bookmaker === all.best_bookmaker ? "best" : x.quoted === false ? "not quoted" : "",
        })),
        ...all.errors.map((e) => ({
          book: e.bookmaker_title, sgp: "", indep: "", corr: "",
          note: `${e.status} ${e.error ?? "error"}`,
        })),
      ];
      const bookCols: Column<BookRow>[] = [
        { label: "BOOK", value: (r) => r.book },
        { label: "SGP", value: (r) => r.sgp, numeric: true },
        { label: "INDEPENDENT", value: (r) => r.indep, numeric: true },
        { label: "CORRELATION", value: (r) => r.corr, numeric: true },
        { label: "", value: (r) => r.note },
      ];
      printTable(bookRows, bookCols);
      return;
    }

    process.stdout.write(
      `${q.away_team} @ ${q.home_team} · ${q.bookmaker_title}\n`,
    );
    if (q.redacted) {
      process.stdout.write("(free tier — prices redacted; Hobby+ unlocks the quote)\n");
    } else if (q.quoted) {
      process.stdout.write(
        `SGP ${formatPrice(q.sgp_price ?? 0)} · independent ${formatPrice(
          q.independent_price ?? 0,
        )} · correlation ×${q.correlation_factor ?? "n/a"}\n`,
      );
    } else {
      process.stdout.write("not quoted — the book will not offer this combination as an SGP\n");
    }

    type Row = { leg: string; price: string; live: string; status: string };
    const rows: Row[] = q.legs.map((l) => ({
      leg: `${l.market} ${l.description ? `${l.description} ` : ""}${l.name}${
        l.point !== null && l.point !== undefined ? ` ${l.point}` : ""
      }${l.period ? ` (${l.period})` : ""}`,
      price: l.price === null || l.price === undefined ? "" : formatPrice(l.price),
      live: l.book_price === null || l.book_price === undefined ? "" : formatPrice(l.book_price),
      status:
        l.accepted === null || l.accepted === undefined
          ? ""
          : l.accepted
            ? "ok"
            : (l.failure_code ?? "refused"),
    }));
    const cols: Column<Row>[] = [
      { label: "LEG", value: (r) => truncate(r.leg, 48) },
      { label: "STORED", value: (r) => r.price, numeric: true },
      { label: "LIVE", value: (r) => r.live, numeric: true },
      { label: "STATUS", value: (r) => r.status },
    ];
    printTable(rows, cols);
  });
}

export function cmdSgpQuick(
  sport: string,
  eventId: string,
  flags: CommonFlags,
): Promise<void> {
  return runCommand(async () => {
    const q = await buildClient(flags).getQuickSgps(sport, eventId);
    if (flags.json) return printJson(q);
    process.stdout.write(`${q.away_team} @ ${q.home_team} · ${q.bookmaker_title} ready-made parlays\n`);
    if (q.redacted) {
      process.stdout.write("(free tier — prices redacted; Hobby+ unlocks them)\n");
    }
    if (q.parlays.length === 0) {
      process.stdout.write(`${q.reason ?? "none right now"}\n`);
      return;
    }
    const price = (n: number | null): string => (n === null ? "" : formatPrice(n));
    const cols: Column<(typeof q.parlays)[number]>[] = [
      { label: "PRICE", value: (r) => price(r.sgp_price), numeric: true },
      { label: "INDEPENDENT", value: (r) => price(r.independent_price), numeric: true },
      { label: "LEGS", value: (r) => r.legs.map((l) => l.label).join(" + ") },
    ];
    printTable(q.parlays, cols);
  });
}

export function cmdClv(
  file: string,
  flags: CommonFlags,
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);

    // JSON only, deliberately. A bet log is usually a CSV, but a naive
    // split(",") mangles any quoted field — "Tatis Jr., Fernando" becomes
    // two columns — and silently grading the wrong bet is exactly the
    // failure this endpoint's fail-closed matching exists to prevent.
    // Pipe CSV through jq/csvkit rather than trusting a half parser here.
    const raw =
      file === "-"
        ? await new Promise<string>((resolve, reject) => {
            let buf = "";
            process.stdin.setEncoding("utf8");
            process.stdin.on("data", (c) => (buf += c));
            process.stdin.on("end", () => resolve(buf));
            process.stdin.on("error", reject);
          })
        : await readFile(file, "utf8");

    let bets: unknown;
    try {
      bets = JSON.parse(raw);
    } catch (e) {
      throw new Error(
        `Could not parse ${file === "-" ? "stdin" : file} as JSON: ${
          (e as Error).message
        }`,
      );
    }
    if (!Array.isArray(bets)) {
      throw new Error("Expected a JSON array of bet objects.");
    }

    const res = await client.gradeClv(bets as never);
    if (flags.json) return printJson(res);

    const s = res.summary;
    process.stdout.write(
      `${s.matched}/${s.bets} matched` +
        (s.unmatched ? ` · ${s.unmatched} unmatched` : "") +
        (s.pending ? ` · ${s.pending} pending (event not started)` : "") +
        `\n`,
    );
    if (s.avg_clv_pct !== null && s.avg_clv_pct !== undefined) {
      process.stdout.write(
        `avg CLV ${s.avg_clv_pct > 0 ? "+" : ""}${s.avg_clv_pct}% · ` +
          `vs de-vigged close ${
            s.avg_ev_vs_close_pct !== null && s.avg_ev_vs_close_pct !== undefined
              ? `${s.avg_ev_vs_close_pct > 0 ? "+" : ""}${s.avg_ev_vs_close_pct}%`
              : "n/a"
          } · beat the close ${s.beat_close_pct ?? "n/a"}%` +
          (s.profit_units !== null && s.profit_units !== undefined
            ? ` · ${s.profit_units > 0 ? "+" : ""}${s.profit_units}u`
            : "") +
          `\n`,
      );
    }

    type Row = {
      ref: string;
      selection: string;
      price: string;
      close: string;
      clv: string;
      evClose: string;
      anchor: string;
      result: string;
    };
    const rows: Row[] = (res.bets ?? []).map((b) => ({
      ref: b.ref ?? "",
      selection: `${b.selection}${b.side ? ` ${b.side}` : ""}${
        b.point !== null && b.point !== undefined ? ` ${b.point}` : ""
      }`,
      price: formatPrice(b.price),
      close: b.matched
        ? b.closing_price === null || b.closing_price === undefined
          ? ""
          : formatPrice(b.closing_price)
        : `— ${b.unmatched_reason ?? "unmatched"}`,
      clv:
        b.clv_pct === null || b.clv_pct === undefined
          ? ""
          : `${b.clv_pct > 0 ? "+" : ""}${b.clv_pct}%`,
      evClose:
        b.ev_vs_close_pct === null || b.ev_vs_close_pct === undefined
          ? ""
          : `${b.ev_vs_close_pct > 0 ? "+" : ""}${b.ev_vs_close_pct}%`,
      // Pre-kickoff rows have no real close; say so rather than printing a
      // CLV that is ~0 by construction.
      anchor: b.matched && !b.closing_is_final ? "pending" : b.fair_source ?? "",
      result: b.resolution ?? "",
    }));

    const cols: Column<Row>[] = [
      { label: "REF", value: (r) => r.ref },
      { label: "SELECTION", value: (r) => truncate(r.selection, 30) },
      { label: "TOOK", value: (r) => r.price, numeric: true },
      { label: "CLOSE", value: (r) => r.close, numeric: true },
      { label: "CLV", value: (r) => r.clv, numeric: true },
      { label: "VS DEVIG", value: (r) => r.evClose, numeric: true },
      { label: "ANCHOR", value: (r) => r.anchor },
      { label: "RESULT", value: (r) => r.result },
    ];
    printTable(rows, cols);
  });
}

export function cmdClosing(
  sport: string,
  eventId: string,
  flags: CommonFlags & { markets?: string; bookmakers?: string; period?: string },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const markets = parseMarketsFlag(flags.markets);
    const closing = await client.getOddsClosing(sport, eventId, {
      markets,
      bookmakers: flags.bookmakers,
      period: flags.period,
    });
    if (flags.json) return printJson(closing);
    type Row = {
      book: string;
      market: string;
      player: string;
      side: string;
      closingAt: string;
      openPoint: string;
      openPrice: string;
      point: string;
      price: string;
    };
    const rows: Row[] = [];
    for (const book of closing.bookmakers ?? []) {
      for (const m of book.markets ?? []) {
        for (const o of m.outcomes ?? []) {
          rows.push({
            book: book.title ?? book.key,
            market: m.key,
            player: o.description ?? "",
            side: o.name,
            closingAt: o.closing_at ? formatTime(o.closing_at) : "",
            openPoint: formatPoint(o.opening_point ?? null),
            openPrice:
              o.opening_price === null || o.opening_price === undefined
                ? ""
                : formatPrice(o.opening_price),
            point: formatPoint(o.point ?? null),
            price: o.price === null ? "" : formatPrice(o.price),
          });
        }
      }
    }
    if (rows.length === 0) {
      process.stdout.write(
        `(no closing lines returned — check tier access; free tier sees redacted structure)\n`,
      );
      return;
    }
    process.stdout.write(
      `${closing.away_team} @ ${closing.home_team} (event ${closing.id})\n`,
    );
    const cols: Column<Row>[] = [
      { label: "BOOK", value: (r) => r.book },
      { label: "MARKET", value: (r) => r.market },
      { label: "PLAYER", value: (r) => truncate(r.player, 24) },
      { label: "SIDE", value: (r) => r.side },
      { label: "CLOSED AT", value: (r) => r.closingAt },
      { label: "OPEN", value: (r) => r.openPoint, numeric: true },
      { label: "OPEN PRICE", value: (r) => r.openPrice, numeric: true },
      { label: "LINE", value: (r) => r.point, numeric: true },
      { label: "PRICE", value: (r) => r.price, numeric: true },
    ];
    printTable(rows, cols);
  });
}

/* ── helpers ────────────────────────────────────────────────────────── */

function parseMarketsFlag(value: string | undefined): string[] | undefined {
  if (!value) return undefined;
  return value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Avoid an unused-import warning while still re-exporting the type
 *  for downstream consumers who want to wire their own subcommands. */
export type { PropLine };

export function cmdSettle(
  file: string,
  flags: CommonFlags,
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);

    // JSON only, for the same reason as `clv`: a half CSV parser that
    // splits a quoted name settles the wrong bet without saying so.
    const raw =
      file === "-"
        ? await new Promise<string>((resolve, reject) => {
            let buf = "";
            process.stdin.setEncoding("utf8");
            process.stdin.on("data", (c) => (buf += c));
            process.stdin.on("end", () => resolve(buf));
            process.stdin.on("error", reject);
          })
        : await readFile(file, "utf8");

    let bets: unknown;
    try {
      bets = JSON.parse(raw);
    } catch (e) {
      throw new Error(
        `Could not parse ${file === "-" ? "stdin" : file} as JSON: ${
          (e as Error).message
        }`,
      );
    }
    if (!Array.isArray(bets)) {
      throw new Error("Expected a JSON array of bet objects.");
    }

    const res = await client.settleBets(bets as never);
    if (flags.json) return printJson(res);

    const s = res.summary;
    process.stdout.write(
      `${s.settled}/${s.bets} settled` +
        ` · ${s.won} won · ${s.lost} lost · ${s.push_or_void} push/void` +
        (s.pending ? ` · ${s.pending} pending` : "") +
        (s.unmatched ? ` · ${s.unmatched} unmatched` : "") +
        (s.profit !== null && s.profit !== undefined
          ? ` · profit ${s.profit > 0 ? "+" : ""}${s.profit}`
          : "") +
        `\n`,
    );

    type Row = { ref: string; bet: string; result: string; actual: string; profit: string };
    const rows: Row[] = (res.bets ?? []).map((b) => {
      const first = b.legs[0];
      const bet = b.parlay
        ? `${b.legs.length}-leg parlay`
        : first
          ? `${first.market} ${first.selection}${first.side ? ` ${first.side}` : ""}${
              first.point !== null && first.point !== undefined ? ` ${first.point}` : ""
            }`
          : "";
      return {
        ref: b.ref ?? "",
        bet,
        result: b.result === "unmatched" ? `unmatched (${b.reason ?? "?"})` : b.result,
        actual:
          !b.parlay && first && first.actual_value !== null && first.actual_value !== undefined
            ? String(first.actual_value)
            : "",
        profit:
          b.profit === null || b.profit === undefined
            ? ""
            : `${b.profit > 0 ? "+" : ""}${b.profit}`,
      };
    });
    const cols: Column<Row>[] = [
      { label: "REF", value: (r) => r.ref },
      { label: "BET", value: (r) => truncate(r.bet, 40) },
      { label: "RESULT", value: (r) => r.result },
      { label: "ACTUAL", value: (r) => r.actual, numeric: true },
      { label: "PROFIT", value: (r) => r.profit, numeric: true },
    ];
    printTable(rows, cols);
  });
}


export function cmdIdsLookup(
  flags: CommonFlags & { book?: string; bookEventId?: string; espn?: string; mlbGamePk?: string },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const res = await client.lookupEventIds({
      book: flags.book,
      bookEventId: flags.bookEventId,
      espnEventId: flags.espn,
      mlbGamePk: flags.mlbGamePk,
    });
    if (flags.json) return printJson(res);
    const cols: Column<(typeof res.events)[number]>[] = [
      { label: "QUERY", value: (r) => r.query },
      { label: "ID", value: (r) => String(r.id) },
      { label: "SPORT", value: (r) => r.sport_key },
      { label: "START", value: (r) => formatTime(r.commence_time) },
      { label: "MATCHUP", value: (r) => `${r.away_team} @ ${r.home_team}` },
      { label: "STATUS", value: (r) => r.status },
      {
        label: "SCORE",
        value: (r) => (r.home_score === null ? "" : `${r.away_score}-${r.home_score}`),
        numeric: true,
      },
    ];
    printTable(res.events, cols);
    if (res.not_found.length) {
      process.stdout.write(`not found: ${res.not_found.join(", ")}\n`);
    }
  });
}

export function cmdParlayQuote(
  file: string,
  flags: CommonFlags & { bookmaker?: string },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const raw =
      file === "-"
        ? await new Promise<string>((resolve, reject) => {
            let buf = "";
            process.stdin.setEncoding("utf8");
            process.stdin.on("data", (c) => (buf += c));
            process.stdin.on("end", () => resolve(buf));
            process.stdin.on("error", reject);
          })
        : await readFile(file, "utf8");
    let legs: unknown;
    try {
      legs = JSON.parse(raw);
    } catch (e) {
      throw new Error(`Could not parse ${file === "-" ? "stdin" : file} as JSON: ${(e as Error).message}`);
    }
    if (!Array.isArray(legs)) throw new Error("Expected a JSON array of legs.");

    const res = await client.quoteParlay(legs as never, flags.bookmaker ?? "fanduel");
    if (flags.json) return printJson(res);

    if (res.redacted) {
      process.stdout.write("(free tier — prices redacted; Hobby+ unlocks the quotes)\n");
    }
    type Row = { book: string; price: string; indep: string; note: string };
    const rows: Row[] = [
      ...res.quotes.map((q) => {
        const refused = q.legs.filter((l) => l.failure_code).map((l) => `leg ${l.index}: ${l.failure_code}`);
        return {
          book: q.bookmaker_title,
          price: q.price === null ? "" : formatPrice(q.price),
          indep: q.independent_price === null ? "" : formatPrice(q.independent_price),
          note:
            q.quoted === false
              ? `not quoted ${refused.join(", ")}`.trim()
              : q.bookmaker === res.best_bookmaker && res.quotes.length > 1
                ? "best"
                : "",
        };
      }),
      ...res.errors.map((e) => ({
        book: e.bookmaker_title, price: "", indep: "", note: `${e.status} ${e.error ?? "error"}`,
      })),
    ];
    printTable(rows, [
      { label: "BOOK", value: (r) => r.book },
      { label: "TICKET", value: (r) => r.price, numeric: true },
      { label: "INDEPENDENT", value: (r) => r.indep, numeric: true },
      { label: "", value: (r) => r.note },
    ]);
  });
}

export function cmdParlay(
  file: string,
  flags: CommonFlags & { price?: string },
): Promise<void> {
  return runCommand(async () => {
    const client = buildClient(flags);
    const raw =
      file === "-"
        ? await new Promise<string>((resolve, reject) => {
            let buf = "";
            process.stdin.setEncoding("utf8");
            process.stdin.on("data", (c) => (buf += c));
            process.stdin.on("end", () => resolve(buf));
            process.stdin.on("error", reject);
          })
        : await readFile(file, "utf8");
    let legs: unknown;
    try {
      legs = JSON.parse(raw);
    } catch (e) {
      throw new Error(`Could not parse ${file === "-" ? "stdin" : file} as JSON: ${(e as Error).message}`);
    }
    if (!Array.isArray(legs)) throw new Error("Expected a JSON array of legs.");

    const res = await client.priceParlay(legs as never, {
      price: flags.price !== undefined ? Number(flags.price) : undefined,
    });
    if (flags.json) return printJson(res);

    if (res.priced) {
      process.stdout.write(
        `fair ${formatPrice(res.fair_price ?? 0)}` +
          (res.best_legs_price !== null && res.best_legs_price !== undefined
            ? ` · best legs ${formatPrice(res.best_legs_price)}`
            : "") +
          (res.offered_ev_pct !== null && res.offered_ev_pct !== undefined
            ? ` · offered EV ${res.offered_ev_pct > 0 ? "+" : ""}${res.offered_ev_pct}%`
            : "") +
          (res.same_game ? " · same-game legs: fair price assumes independence (see sgp)" : "") +
          `\n`,
      );
    } else {
      process.stdout.write(`not priced (${res.reason ?? "unmatched leg"})\n`);
    }
    type Row = { leg: string; fair: string; best: string; book: string; note: string };
    const rows: Row[] = res.legs.map((l) => ({
      leg: `${l.market} ${l.selection}${l.side ? ` ${l.side}` : ""}${
        l.point !== null && l.point !== undefined ? ` ${l.point}` : ""
      }`,
      fair: l.fair_price === null || l.fair_price === undefined ? "" : formatPrice(l.fair_price),
      best: l.best_price === null || l.best_price === undefined ? "" : formatPrice(l.best_price),
      book: l.best_book ?? "",
      note: l.matched ? "" : (l.reason ?? "unmatched"),
    }));
    printTable(rows, [
      { label: "LEG", value: (r) => truncate(r.leg, 40) },
      { label: "FAIR", value: (r) => r.fair, numeric: true },
      { label: "BEST", value: (r) => r.best, numeric: true },
      { label: "BOOK", value: (r) => r.book },
      { label: "NOTE", value: (r) => r.note },
    ]);
  });
}
