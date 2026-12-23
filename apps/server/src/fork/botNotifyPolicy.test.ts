import { BotNotificationSettings } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  type Ask,
  type Bot,
  type Computer,
  dismissed,
  emptyState,
  endPage,
  nextStep,
  openPage,
  type NotifyState,
  patch,
  questionKey,
  record,
  requestKey,
  sending,
  type Step,
  takesAnswer,
} from "./botNotifyPolicy.ts";

const MINUTE = 60_000;
const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));
const settingsWith = Schema.decodeUnknownSync(BotNotificationSettings);

/** Runs the policy against a clock the test moves, as the service does. Times are in minutes. */
function world(options: Record<string, unknown> = {}) {
  let settings = settingsWith(options);
  let nowMs = 0;
  let startedAt = -60 * MINUTE;
  let state: NotifyState = emptyState;
  let reachable = true;
  const computers = new Map<string, Computer>();
  const bots = new Map<string, Bot>();
  const log: string[] = [];

  const apply = (step: Exclude<Step, { type: "wait" }>) => {
    const minute = Math.round((nowMs / MINUTE) * 100) / 100;
    const say = (what: string) => log.push(`${minute}${reachable ? "" : " failed"} ${what}`);
    const send = (asks: ReadonlyArray<{ threadId: string; key: string; text: string }>) => {
      const notificationId = asks.map(({ key }) => key).join("+");
      state = sending(state, notificationId, asks, [], nowMs);
      state = record(state, step, { delivered: reachable, sent: notificationId }, nowMs);
    };
    switch (step.type) {
      case "push": {
        const who = step.asks.map(({ threadId, kind }) =>
          kind === "question" ? threadId : `${threadId}:${kind}`,
        );
        say(`push ${who.join("+")}`);
        return send(step.asks);
      }
      case "page":
        say(`page ${step.threadId}`);
        return send([{ threadId: step.threadId, key: step.page.key, text: step.page.question }]);
      case "give-up":
        say(`give-up ${step.threadId}`);
        state = record(state, step, null, nowMs);
        return;
      case "clear":
        say(`clear${step.quiet ? " quietly" : ""}`);
        state = record(state, step, { delivered: reachable, sent: null }, nowMs);
        return;
      default:
        state = record(state, step, null, nowMs);
    }
  };
  const settle = () => {
    for (let steps = 0; steps < 100; steps++) {
      const step = nextStep({
        nowMs,
        startedAt,
        settings,
        computers: computers.values(),
        bots: [...bots.values()],
        state,
      });
      if (step.type === "wait") return step.at;
      apply(step);
    }
    throw new Error("The policy never settled.");
  };
  const botOf = (id: string): Bot =>
    bots.get(id) ?? {
      threadId: id,
      botId: id,
      asks: [],
      answeredAt: null,
      readAt: null,
      archived: false,
    };
  const self = {
    log,
    /** Moves to `minute`, stopping whenever the policy asked to be woken. */
    until(minute: number) {
      const end = Math.round(minute * MINUTE);
      for (let at = settle(); at !== null && at <= end; at = settle()) {
        if (at <= nowMs) throw new Error("The policy asked to be woken in the past.");
        nowMs = at;
      }
      nowMs = end;
      settle();
      return self;
    },
    input: (id = "laptop") => {
      computers.set(id, { lastInputAt: nowMs, lockedAt: null, reportedAt: nowMs });
      settle();
      return self;
    },
    /** Keeps using the computer until `minute`, reporting as the app does. */
    working(minute: number, id = "laptop") {
      while (nowMs < minute * MINUTE) {
        self.input(id);
        self.until(Math.min(minute, nowMs / MINUTE + 0.5));
      }
      return self.input(id);
    },
    lock: (id = "laptop") => {
      computers.set(id, { ...computers.get(id)!, lockedAt: nowMs, reportedAt: nowMs });
      settle();
      return self;
    },
    /** `runId` is the run a question is asked in: the one that paged, or one of its own. */
    ask: (
      id: string,
      kind: Ask["kind"] = "question",
      /** After a reminder, in place of the question before it. */
      again = false,
      runId: string | null = null,
      /** Beside the question before it. */
      keeps = false,
      { text = "Stop the run, please?", repeated = false } = {},
    ) => {
      const bot = botOf(id);
      // A question goes by its time, as the service names it.
      const key = kind === "request" ? requestKey(`${id}@${nowMs}`) : questionKey(iso(nowMs));
      const before = again ? bot.asks.find((ask) => ask.kind === kind) : undefined;
      bots.set(id, {
        ...bot,
        asks: [
          ...bot.asks.filter((ask) => ask !== before && (keeps || ask.kind !== kind)),
          {
            kind,
            key,
            earlier: before ? [...before.earlier, before.key] : [],
            reminders: before ? before.reminders + 1 : 0,
            text,
            at: nowMs,
            repeated,
            runId,
          },
        ],
      });
      settle();
      return self;
    },
    /** After a reminder, one question in place of all that were open. */
    merge: (id: string) => {
      const bot = botOf(id);
      const last = bot.asks.at(-1)!;
      const ask: Ask = {
        ...last,
        key: questionKey(iso(nowMs)),
        earlier: bot.asks.flatMap(({ earlier, key }) => [...earlier, key]),
        reminders: Math.max(...bot.asks.map(({ reminders }) => reminders)) + 1,
        at: nowMs,
      };
      bots.set(id, { ...bot, asks: [ask] });
      settle();
      return self;
    },
    /** The person answers in the bot's thread, which does not decide a request. */
    write: (
      id: string,
      options?: {
        readonly exceptPage?: boolean;
        readonly aboutElse?: boolean;
        readonly fromPhone?: boolean;
      },
    ) => {
      const bot = botOf(id);
      const page = state.threads[id]?.page;
      if (options?.exceptPage && page)
        state = patch(state, id, nowMs, { page: { ...page, at: iso(nowMs + 1) } });
      bots.set(id, {
        ...bot,
        asks: options?.aboutElse ? bot.asks : bot.asks.filter(({ kind }) => kind === "request"),
        answeredAt: nowMs,
        ...(options?.fromPhone ? {} : { readAt: nowMs }),
      });
      settle();
      return self;
    },
    /** An ask goes away without a message: a decided request, or a bot that no longer asks. */
    drop: (id: string, kind: Ask["kind"]) => {
      const bot = botOf(id);
      bots.set(id, { ...bot, asks: bot.asks.filter((ask) => ask.kind !== kind) });
      settle();
      return self;
    },
    page: (id: string, minutes = 60, question = "Stop the run?") => {
      bots.set(id, botOf(id));
      state = openPage(
        state,
        id,
        {
          question,
          why: "It costs money",
          ifNoAnswer: "I stop it",
          answerBy: iso(nowMs + minutes * MINUTE),
        },
        `run:${nowMs}`,
        nowMs,
        iso(nowMs),
        settings.pageGapsSeconds.length + 1,
      );
      settle();
      return self;
    },
    seen: (id: string) => {
      const page = state.threads[id]!.page!;
      state = patch(state, id, nowMs, { page: { ...page, seenAt: iso(nowMs) } });
      settle();
      return self;
    },
    stop: (id: string) => {
      state = endPage(state, id, nowMs, false);
      settle();
      return self;
    },
    dismiss: (id: string) => {
      state = dismissed(state, id, botOf(id).asks, nowMs);
      bots.set(id, { ...botOf(id), asks: [] });
      settle();
      return self;
    },
    archive: (id: string) => {
      bots.set(id, { ...botOf(id), archived: true });
      settle();
      return self;
    },
    /** Whether the phone's newest notification of the bot still takes an answer. */
    takes: (id: string) => {
      const conversation = state.threads[id]!;
      return takesAnswer(conversation, conversation.sent.at(-1)!, botOf(id));
    },
    /** The server stops for a while. Presence is in memory, what was sent is not. */
    restart: (minutes: number) => {
      nowMs += minutes * MINUTE;
      startedAt = nowMs;
      computers.clear();
      state = JSON.parse(JSON.stringify(state)) as NotifyState;
      settle();
      return self;
    },
    phone: (online: boolean) => {
      reachable = online;
      return self;
    },
    set: (next: Record<string, unknown>) => {
      settings = settingsWith({ ...options, ...next });
      settle();
      return self;
    },
    count: (what: string) => log.filter((line) => line.includes(what)).length,
  };
  return self;
}

describe("questions", () => {
  it("stay in the app while the person works, and go out once, together, after they leave", () => {
    const w = world().working(10).ask("a").working(30).ask("b").working(40).until(120);
    // Idle after 3 minutes, away after one more.
    expect(w.log).toEqual(["44 push a+b"]);
  });

  it("go out a minute after the screen locks, and not at all when it unlocks first", () => {
    expect(world().working(5).ask("a").lock().until(30).log).toEqual(["6 push a"]);
    const back = world().working(5).ask("a").lock().until(5.5).working(20);
    expect(back.log).toEqual([]);
    // A screen that locks itself later does not make a long absence start again.
    const self = world().working(5).until(12.9).ask("a").until(13).lock().until(30);
    expect(self.log).toEqual(["13.23 push a"]);
  });

  it("reach nobody while any one of two computers is in use", () => {
    const w = world().input("desktop").working(5, "laptop").ask("a").lock("laptop");
    expect(w.working(20, "desktop").log).toEqual([]);
    expect(w.until(60).log).toEqual(["24 push a"]);
  });

  it("go out when the laptop slept without saying goodbye", () => {
    expect(world().working(5).ask("a").until(500).log).toEqual(["9 push a"]);
  });

  it("asked away from a computer gather, then keep their distance", () => {
    const w = world().ask("a").until(0.2).ask("b").until(2).ask("c").until(4).ask("d").until(60);
    expect(w.log).toEqual(["0.33 push a+b", "10.33 push c+d"]);
  });

  it("clear from the phone when answered anywhere, and again until that gets through", () => {
    const w = world().ask("a").until(5).phone(false).write("a").until(5.5).phone(true).until(60);
    expect(w.log).toEqual(["0.33 push a", "5 failed clear", "6 clear"]);
    const both = world().ask("a").ask("b").until(5).write("a").until(6);
    expect(both.log).toEqual(["0.33 push a+b"]);
    expect(both.write("b").log.at(-1)).toBe("6 clear");
  });

  it("push again once when the bot repeats itself, however often it does", () => {
    const w = world().ask("a").until(120);
    w.ask("a", "question", true).until(360).ask("a", "question", true).until(900);
    expect(w.log.filter((line) => line.includes("push"))).toEqual(["0.33 push a", "120.33 push a"]);
  });

  it("from a bot that keeps rewording them stop at its limit, until the person writes", () => {
    const w = world();
    for (let hour = 0; hour < 6; hour++) w.until(hour * 60).ask("a");
    expect(w.until(400).count("push")).toBe(3);
    expect(w.write("a").until(420).ask("a").until(440).count("push")).toBe(4);
  });

  it("outlive a message about something else, on the phone and without another push", () => {
    const t = world().ask("a").until(10).write("a", { aboutElse: true }).until(60);
    expect(t.log).toEqual(["0.33 push a"]);
    expect(t.takes("a")).toBe(true);
    t.ask("a", "question", true).until(80).write("a", { aboutElse: true });
    t.ask("a", "question", true).until(120);
    expect(t.count("push")).toBe(2);
    expect(t.drop("a", "question").log.at(-1)).toBe("120 clear");
  });

  it("leave one notification on the phone however often the bot asks again", () => {
    // Asked at the computer, so the first words to go out were a reminder's.
    const w = world().working(5).ask("a").working(121).ask("a", "question", true).until(360);
    expect(w.log).toEqual(["125 push a"]);
    w.ask("a", "question", true).until(840).ask("a", "question", true).until(900);
    expect(w.log.slice(1)).toEqual(["360.33 push a", "360.33 clear quietly"]);
    expect(w.takes("a")).toBe(true);
    // Once the new words are out, the old ones go.
    const twice = world().ask("a").until(120).ask("a", "question", true).until(200);
    expect(twice.log).toEqual(["0.33 push a", "120.33 push a", "120.33 clear quietly"]);
  });

  it("asked again keep their old notification until the new one arrives", () => {
    const w = world().ask("a").until(120).phone(false).ask("a", "question", true);
    w.until(155).phone(true).until(300);
    expect(w.log.filter((line) => !line.includes("failed"))).toEqual([
      "0.33 push a",
      expect.stringMatching(/ push a$/),
      expect.stringMatching(/ clear quietly$/),
    ]);
  });

  it("reach the phone although the person answered another one from there", () => {
    const w = world().ask("a").until(2).ask("a", "question", false, null, true);
    w.until(3).write("a", { aboutElse: true, fromPhone: true }).until(60);
    expect(w.count("push a")).toBe(2);
  });

  it("held back by the limit go out once the person reacts, however many wait", () => {
    const w = world();
    for (let minute = 0; minute < 40; minute++)
      w.until(minute * 11).ask("a", "question", false, null, true);
    expect(w.until(500).count("push")).toBe(3);
    w.write("a", { aboutElse: true, fromPhone: true }).until(520);
    expect(w.count("push")).toBe(4);
    expect(w.until(900).count("push")).toBe(4);
  });

  it("the phone never had go out although a reminder merged them with ones it had", () => {
    const w = world().ask("a").until(120).ask("a", "question", true).until(200);
    expect(w.count("push")).toBe(2);
    w.working(210).ask("a", "question", false, null, true).working(359);
    w.merge("a").until(700);
    expect(w.count("push")).toBe(3);
    expect(w.ask("a", "question", true).until(900).count("push")).toBe(3);
  });

  it("seen in the app before the person left are not pushed after", () => {
    const t = world().working(1).ask("a").working(3).write("a", { aboutElse: true });
    expect(t.until(60).log).toEqual([]);
  });

  it("wait out a mute, and never go out for a bot set to nothing", () => {
    const mutedUntil = iso(60 * MINUTE);
    expect(world({ mutedUntil }).ask("a").until(90).log).toEqual(["60 push a"]);
    expect(
      world({ bots: { a: { mutedUntil } } })
        .ask("a")
        .until(90).log,
    ).toEqual(["60 push a"]);
    const nothing = world({ bots: { a: { level: "nothing" } } })
      .ask("a")
      .page("a")
      .until(900);
    expect(nothing.log).toEqual(["60 give-up a"]);
  });

  it("are tried again until a push gets through, less and less often", () => {
    const w = world().phone(false).ask("a").until(20).phone(true).until(60);
    expect(w.count("failed push")).toBe(5);
    expect(w.log.at(-1)).toBe("31.33 push a");
    expect(
      world()
        .phone(false)
        .ask("a")
        .until(24 * 60)
        .count("failed push"),
    ).toBeLessThan(40);
  });

  it("wait for the computers to report after a restart, and are not sent twice", () => {
    expect(world().working(5).ask("a").restart(1).until(7).working(20).log).toEqual([]);
    expect(world().ask("a").until(5).restart(10).until(90).log).toEqual(["0.33 push a"]);
  });

  it("are not pushed again once a request that came between is decided", () => {
    const w = world().ask("a").until(20).ask("a", "request").until(40).drop("a", "request");
    expect(w.until(90).log).toEqual(["0.33 push a", "20.33 push a:request", "40 clear"]);
  });

  it("keep coming after any number of decided requests, each pushed once", () => {
    const w = world();
    for (let hour = 0; hour < 5; hour++) {
      w.until(hour * 60).ask("a", "request");
      // Writing to the bot does not decide the request, and must not push it again.
      w.until(hour * 60 + 5)
        .write("a")
        .until(hour * 60 + 30)
        .drop("a", "request");
    }
    expect(w.count("push a:request")).toBe(5);
    expect(w.until(400).ask("a").until(420).log.at(-1)).toBe("400.33 push a");
  });

  it("stay on the phone and take an answer however many requests come and go after them", () => {
    const w = world().ask("a").until(10);
    for (let hour = 1; hour < 9; hour++)
      w.until(hour * 60)
        .ask("a", "request")
        .until(hour * 60 + 20)
        .drop("a", "request");
    expect(w.takes("a")).toBe(true);
    expect(w.drop("a", "question").until(600).log.at(-1)).toBe("500 clear");
  });

  it("take an answer although the relay never confirmed the push", () => {
    const w = world().phone(false).ask("a").until(0.5);
    expect([w.log, w.takes("a")]).toEqual([["0.33 failed push a"], true]);
    // Nobody may say "Settled" about something that perhaps never arrived.
    expect(w.phone(true).write("a").until(60).log.slice(1)).toEqual(["0.5 clear quietly"]);
  });
});

describe("pages", () => {
  it("sound at once when the person is away, with growing gaps, then give up at the deadline", () => {
    expect(world().page("a").until(120).log).toEqual([
      "0 page a",
      "1 page a",
      "3 page a",
      "7 page a",
      "15 page a",
      "60 give-up a",
    ]);
  });

  it("show on the computer first, and sound at once if the person leaves", () => {
    expect(world().working(5).page("a").working(6).write("a").working(20).log).toEqual([]);
    expect(world().working(5).page("a").working(6.5).log).toEqual(["6.5 page a"]);
    expect(world().working(5).page("a").until(5.5).lock().log).toEqual(["5.5 page a"]);
  });

  it("stop the moment they are answered or silenced", () => {
    const answered = world().page("a").until(2).write("a").until(120);
    expect(answered.log).toEqual(["0 page a", "1 page a", "2 clear"]);
    // Silenced is not answered: the bot hears at the deadline.
    const seen = world().page("a").until(2).seen("a").until(120);
    expect(seen.log).toEqual(["0 page a", "1 page a", "60 give-up a"]);
    expect(seen.takes("a")).toBe(true);
  });

  it("cover the question asked in their run, unless they never reached the phone", () => {
    const ask = (w: ReturnType<typeof world>) =>
      w.page("a", 20).until(0.5).ask("a", "question", false, "run:0").until(21);
    expect(ask(world()).until(600).count("push")).toBe(0);
    expect(ask(world()).ask("a", "question", true).until(600).count("push")).toBe(0);
    const unreached = ask(world().phone(false)).phone(true).until(600);
    expect(unreached.log.filter((line) => /^[\d.]+ push/.test(line))).toHaveLength(1);
    // Answered while the bot was still writing it.
    const quick = world().page("a", 60, "Stop the run, please?").until(0.1).write("a").until(0.2);
    expect(quick.ask("a", "question", false, "run:0").until(60).count("push")).toBe(0);
    // Withdrawn, it stays on the phone for the question, until that is closed.
    const withdrawn = world().page("a").until(0.5).ask("a", "question", false, "run:0").stop("a");
    expect(withdrawn.until(60).log).toEqual(["0 page a"]);
    expect(withdrawn.takes("a")).toBe(true);
    expect(withdrawn.drop("a", "question").log.at(-1)).toBe("60 clear");
  });

  it("nobody answered stay on the phone while their question is open", () => {
    const w = world().ask("a").until(5).page("a", 20).until(5.5);
    w.ask("a", "question", false, "run:300000", true).until(30);
    w.write("a", { aboutElse: true, fromPhone: true }).until(60);
    expect(w.log.slice(w.log.indexOf("25 give-up a"))).toEqual(["25 give-up a"]);
    expect(w.takes("a")).toBe(true);
    // Asked again after a reminder, the page still stands for it until the new words are out.
    w.merge("a").until(90);
    expect(w.log.at(-1)).toMatch(/clear quietly$/);
    expect(w.count("clear")).toBe(w.count("clear quietly"));
  });

  it("withdrawn before the bot asked leave its question to go out", () => {
    const w = world().page("a").until(1.1).stop("a").until(1.2);
    w.ask("a", "question", false, "run:0", false, { text: "Stop the run?" });
    expect(w.until(60).log.slice(-2)).toEqual(["1.1 clear", "1.53 push a"]);
  });

  it("stand for nothing when only the words before them reached the phone", () => {
    const w = world().page("a").until(0.2).page("a", 60, "Losing data. Stop?").until(0.3);
    w.ask("a", "question", false, "run:12000").until(0.4).stop("a").until(60);
    expect(w.count("push a")).toBe(1);
  });

  it("hold back no question that a reminder merged in from another run", () => {
    const w = world().working(1).page("a", 20).ask("a", "question", false, "run:60000");
    w.working(5).ask("a", "question", false, "run:other", true).working(120).merge("a");
    expect(w.until(400).count("push a")).toBe(1);
  });

  it("nobody answered let a new question through, but not the same again", () => {
    const missed = () => world().page("a", 20).until(1).ask("a", "question", false, "run:0");
    const next = (text: string) =>
      missed().until(21).ask("a", "question", false, "run:after", true, { text, repeated: true });
    expect(next("I stopped it. Restart tomorrow?").until(600).count("push")).toBe(1);
    expect(next("Stop the run?").until(600).count("push")).toBe(0);
  });

  it("do not cover another question asked before them in the same run", () => {
    const w = world().ask("a", "question", false, "run:6000").until(0.1);
    expect(w.page("a", 60, "Fail over?").until(1).log).toEqual(["0.1 page a", "0.33 push a"]);
  });

  it("end when the person dismisses the question they stand for", () => {
    const w = world().page("a").until(0.5).ask("a", "question", false, "run:0").until(2);
    expect(w.dismiss("a").until(120).log).toEqual(["0 page a", "1 page a", "2 clear"]);
    const missed = world().page("a", 5).until(0.5).ask("a", "question", false, "run:0").until(20);
    expect(missed.dismiss("a").until(120).log.slice(-2)).toEqual(["5 give-up a", "20 clear"]);
  });

  it("do not hold back a question about something else", () => {
    const w = world().page("a", 240).until(2).seen("a").until(5).ask("a").until(300);
    expect(w.log.filter((line) => line.includes("push"))).toEqual(["5.33 push a"]);
  });

  it("carry on after a restart instead of starting over", () => {
    expect(world().page("a").until(1).restart(1).until(120).log).toEqual([
      "0 page a",
      "1 page a",
      "3 page a",
      "7 page a",
      "15 page a",
      "60 give-up a",
    ]);
    // Down past the deadline: the bot still hears that nobody answered.
    expect(world().page("a").restart(90).until(200).log).toEqual(["0 page a", "90 give-up a"]);
  });

  it("keep trying while the phone cannot be reached, without using up a sound", () => {
    const w = world().phone(false).page("a").until(10.5).phone(true).until(59);
    expect(w.count("failed page")).toBe(11);
    expect(w.log.filter((line) => !line.includes("failed"))).toEqual([
      "11 page a",
      "12 page a",
      "14 page a",
      "18 page a",
      "26 page a",
    ]);
  });

  it("from two bots do not sound over each other", () => {
    expect(world().page("a").page("b").until(1.4).log).toEqual([
      "0 page a",
      "0.5 page b",
      "1 page a",
    ]);
  });

  it("go quiet when the person mutes the bot halfway", () => {
    const w = world()
      .page("a")
      .until(2)
      .set({ bots: { a: { level: "nothing" } } })
      .until(120);
    expect(w.log).toEqual(["0 page a", "1 page a", "60 give-up a"]);
  });

  it("from a bot that may only push are one ordinary push, which waits for no other", () => {
    const bots = { a: { level: "push" } };
    expect(world({ bots }).page("a").until(200).log).toEqual(["0 push a:page", "60 give-up a"]);
    const w = world({ bots }).ask("b").until(1).page("a", 5).until(20);
    expect(w.log).toEqual(["0.33 push b", "1 push a:page", "6 give-up a"]);
    // Three questions nobody answered do not use up an urgent one.
    const used = world({ bots });
    for (let hour = 0; hour < 4; hour++) used.until(hour * 60).ask("a");
    expect(used.until(400).page("a").until(401).log.at(-1)).toBe("400 push a:page");
  });

  it("stop sounding when the person archives the bot, which still hears how they end", () => {
    const w = world().page("a").until(2).archive("a").until(120);
    expect(w.log).toEqual(["0 page a", "1 page a", "60 give-up a"]);
  });

  it("about something new sound after a silenced one, but not right after it", () => {
    const again = (w: ReturnType<typeof world>) => w.page("a", 60, "Is it safe to resume?");
    const later = again(world().page("a", 240).until(2).seen("a").until(20)).until(20);
    expect(later.log.slice(-2)).toEqual(["20 page a", "20 clear quietly"]);
    const soon = again(world().page("a", 240).until(2).seen("a").until(5)).until(30);
    expect(soon.log.filter((line) => line.startsWith("5"))).toEqual([
      "5 push a:page",
      "5 clear quietly",
    ]);
  });

  it("asked again in other words keep sounding, no longer than the first would have", () => {
    const w = world().page("a").until(2);
    for (const words of ["Still down. Stop?", "Losing data. Stop?"]) w.page("a", 60, words);
    expect(w.until(59).log.filter((line) => line.includes(" page "))).toEqual([
      "0 page a",
      "1 page a",
      "2 page a",
      "2.5 page a",
      "10.5 page a",
    ]);
  });

  it("stay missed on the phone after the person answered something else meanwhile", () => {
    const w = world().ask("a").until(5).page("a", 20).until(6);
    // As the service does for an answer to the older question.
    w.write("a", { exceptPage: true }).until(8).ask("a").until(600);
    expect(w.count("push")).toBe(2);
    expect(w.log.slice(w.log.indexOf("25 give-up a"))).toEqual(["25 give-up a"]);
    expect(w.takes("a")).toBe(true);
  });

  it("that never arrived leave the bot a push, whatever it sent before", () => {
    const w = world().ask("a").until(120).ask("a", "question", true).until(200).phone(false);
    w.page("a", 20).until(221).phone(true).ask("a").until(600);
    expect(w.log.filter((line) => /^221.* push a$/.test(line))).toHaveLength(1);
  });

  it("answered while the bot still works let its next, different question through", () => {
    const w = world().page("a", 60, "Fail over?").until(0.2).write("a").until(20);
    expect(w.ask("a", "question", false, "run:0").until(60).count("push")).toBe(1);
  });

  it("cannot be used to ring all night", () => {
    const loops: Record<string, (w: ReturnType<typeof world>) => unknown> = {
      "pages again whenever it is told nobody answered": (w) => w.page("a", 5).until(6),
      "withdraws and pages again": (w) => w.page("a").until(1).stop("a").page("a"),
    };
    for (const [name, loop] of Object.entries(loops)) {
      const w = world();
      let minute = 0;
      const base = w.until;
      for (; minute < 8 * 60; minute += 6) {
        w.until = (offset) => base(minute + offset);
        loop(w);
      }
      w.until = base;
      expect(w.log.filter((line) => / page a$/.test(line)).length, name).toBeLessThanOrEqual(30);
      expect(w.count("push"), name).toBeLessThanOrEqual(3);
    }
    // Twenty bots hit by one outage: the daily limit holds, and the rest arrive as one push.
    const outage = world().working(5);
    for (let bot = 0; bot < 20; bot++) outage.page(`b${bot}`);
    outage.until(60);
    const rang = new Set(outage.log.flatMap((line) => / page (\S+)$/.exec(line)?.[1] ?? []));
    expect([rang.size, outage.count("push")]).toEqual([6, 1]);
  });
});
