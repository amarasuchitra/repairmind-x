/**
 * How the thing answers: for each "When… then…", the part that notices, the pin its signal arrives on, the real lines
 * of the generated code that read it and decide, and the pin and part that act. The lines are looked up in the code the
 * person will upload, never retyped, so what lights up on the hologram is what is on the board.
 */
import { analyze, type Report } from "../build/engine.ts";
import { firmware } from "../build/firmware.ts";
import { ACTIONS, TRIGGERS, type Action, type Project, type Trigger } from "../build/project.ts";

export interface CodeLine { /** 1-based line in the sketch */ n: number; code: string; /** what it does, in plain words */ says: string }

export interface Response {
  rule: number;
  title: string;
  /** the part that notices, and its signal wire (checker's number); null when the board starts it by itself */
  sense: { uid: string; id: string; wires: number[]; happens: string } | null;
  code: CodeLine[];
  act: { uid: string; id: string; wires: number[]; happens: string } | null;
  /** parts further along, like the speaker behind the player */
  then: { uid: string; id: string; wires: number[] }[];
  colour?: string;
  /** what to do and what to see on the desk */
  tryIt: string;
  expect: string;
  ifNot: string;
}

const NOTICE: Record<Trigger, { happens: string; tryIt: string; ifNot: string }> = {
  start: { happens: "", tryIt: "Switch it off, wait two seconds and switch it on again.", ifNot: "Open the Serial Monitor at 115200 baud. If you never see “Ready.”, the code isn't loaded or the board has no power." },
  timer: { happens: "", tryIt: "Leave it on for just over five minutes.", ifNot: "To test sooner, change TIMER_MS in the code to 10000 (ten seconds) and upload again." },
  touch: { happens: "A finger changes the pad's capacitance. The chip on the touch board raises SIG from 0 V to its supply voltage (HIGH).", tryIt: "Touch the pad with one finger for half a second.", ifNot: "Measure SIG to GND: it must jump from 0 V up to the supply voltage while you touch. No jump means VCC and GND are swapped or loose, because makers print these pins in different orders." },
  button: { happens: "Pressing joins the two legs, so the pin is pulled down to 0 V (LOW). Let go and the board's own pull-up takes it back to HIGH.", tryIt: "Press the button once.", ifNot: "Turn the button a quarter turn: two of its legs are always joined, and wired across those it looks pressed all the time." },
  sound: { happens: "Sound shakes the microphone and its signal swings. The louder the sound, the wider the swing.", tryIt: "Clap once, about 30 cm away.", ifNot: "Watch the “sound” number in the Serial Monitor while you clap. Set SOUND_LEVEL halfway between the quiet number and the clap number." },
  motion: { happens: "A warm body crosses the sensor's zones and it raises OUT to 3.3 V (HIGH) for a few seconds.", tryIt: "Wait one minute after power on, then walk past it.", ifNot: "It must warm up for about a minute first. If it stays on, turn its two orange dials fully anticlockwise." },
  dark: { happens: "Light lowers the sensor's resistance. In the dark the resistance rises, so the voltage at the pin drops.", tryIt: "Cover the sensor completely with your hand.", ifNot: "Watch the “light” number in the Serial Monitor covered and uncovered. Set DARK_LEVEL between the two numbers." },
  dry: { happens: "Dry soil holds less charge, so the sensor's AO voltage rises.", tryIt: "Take the blade out of the soil and wipe it dry.", ifNot: "Calibrate it: put the reading in air in SOIL_DRY_RAW and the reading in a glass of water in SOIL_WET_RAW." },
  near: { happens: "TRIG sends a burst of sound too high to hear. ECHO stays HIGH until it bounces back, so a longer pulse means further away.", tryIt: "Hold a book flat, 10 cm in front of the two silver cans.", ifNot: "If the “cm” number stays at -1, no echo came back: check that TRIG and ECHO aren't swapped." },
  shake: { happens: "The chip measures the pull in three directions. Shaking takes the total away from the steady 1 g of gravity.", tryIt: "Give it one firm shake.", ifNot: "If the “shake” number stays at 0, check that SDA and SCL aren't swapped. If it triggers too easily, raise SHAKE_G." },
  open: { happens: "With the magnet away, the switch opens and the board's pull-up takes the pin to HIGH.", tryIt: "Move the magnet more than 3 cm away from the switch.", ifNot: "Closed, the two halves must be within about 15 mm of each other, side by side." },
  hot: { happens: "Every two seconds the sensor sends its temperature as a string of short pulses on the data wire.", tryIt: "Breathe warm air on it, or hold it in a closed hand, until the reading passes 32 °C.", ifNot: "If the “C” number says nan, the data wire is loose or on the wrong pin." },
};

const DOES: Record<Action, (id: string) => { happens: string; expect: string }> = {
  say: (id) => id === "amp"
    ? { happens: "The board sends the voice as numbers on three wires. The amplifier turns them into current for the speaker.", expect: "You hear the robot voice." }
    : { happens: "The board sends one short message to the player's RX pin. The player finds that numbered file on its card and drives the speaker.", expect: "You hear the recording, and the player's small light is on while it plays." },
  light: (id) => id === "led"
    ? { happens: "The pin goes HIGH. Current flows through the resistor and the LED to ground, and it lights.", expect: "The LED blinks three times." }
    : { happens: "The board sends 24 bits for each LED down the one data wire. Each LED keeps the first 24 and passes the rest on.", expect: "The lights run round in your colour, twice, then settle." },
  beep: () => ({ happens: "The pin switches on and off about 1,800 times a second. The disc in the buzzer moves with it, and you hear a note.", expect: "Two short beeps, the second one higher." }),
  move: () => ({ happens: "A pulse goes to the servo 50 times a second. Its width says the angle, and the motor turns until its own sensor agrees.", expect: "The arm swings a quarter turn and comes back." }),
  pump: () => ({ happens: "The pin goes HIGH. The transistor on the switch board closes and lets the pump's current through.", expect: "The pump runs for three seconds, then stops." }),
  vibrate: () => ({ happens: "The pin goes HIGH, the module's transistor switches the motor on, and its off-centre weight shakes.", expect: "One buzz, a little under half a second." }),
  show: () => ({ happens: "The board sends the picture to the screen over two wires, SDA and SCL.", expect: "Your text stays on the screen for about four seconds." }),
  switch: () => ({ happens: "The pin pulls the relay's IN to its on level. A coil inside pulls the contact across.", expect: "A click, then another click five seconds later." }),
};

export function responses(project: Project, report: Report = analyze(project)): Response[] {
  if (!report.board) return [];
  const lines = firmware(project, report).code.split("\n");
  const find = (test: (s: string) => boolean, from = 0) => { const i = lines.findIndex((s, k) => k >= from && test(s)); return i < 0 ? null : i; };
  const placed = (ids: string[]) => ids.map((id) => project.parts.find((p) => p.id === id && report.pinsOf[p.uid])).find(Boolean) ?? null;
  const signal = (uid: string) => report.conns.flatMap((c, i) => (c.a === uid && c.kind === "signal" ? [i + 1] : []));
  // the sketch numbers its functions over the rules it can run, in the same order
  const has = (ids: string[]) => !ids.length || !!placed(ids);
  const live = project.rules.filter((r) => has(TRIGGERS.find((t) => t.id === r.when)!.needs) && has(ACTIONS.find((a) => a.id === r.then)!.needs));
  return live.map((r, i) => {
    const t = TRIGGERS.find((x) => x.id === r.when)!, a = ACTIONS.find((x) => x.id === r.then)!;
    const s = placed(t.needs), o = placed(r.then === "light" ? ["ring", "strip", "led"] : a.needs);
    const code: CodeLine[] = [];
    const add = (k: number | null, says: string) => { if (k !== null && !code.some((c) => c.n === k + 1)) code.push({ n: k + 1, code: lines[k].trim(), says }); };
    const loop = find((x) => x.startsWith("void loop()")) ?? 0;
    const READ: Partial<Record<Trigger, string>> = { sound: "soundLevel = ", dark: "lightLevel = ", dry: "soilPct = ", near: "distanceCm = ", shake: "shakeG = ", hot: "tempC = " };
    if (READ[r.when]) add(find((x) => x.includes(READ[r.when]!), loop), "Read the sensor.");
    if (r.when === "start") add(find((x) => x.trim() === `rule${i + 1}();`), "Run this once, at the end of starting up.");
    else {
      add(find((x) => x.includes(`bool on_${r.when} =`), loop), r.when === "timer" ? "Has enough time passed?" : "Compare it: is it happening now?");
      add(find((x) => x.includes(`rule${i + 1}();`), loop), r.when === "timer" ? "Yes: do it." : "If it just started, and not too soon after the last time, do it.");
    }
    const fn = find((x) => x.startsWith(`void rule${i + 1}()`));
    if (fn !== null) add(fn + 1, "Drive the part.");
    const n = NOTICE[r.when], d = DOES[r.then](o?.id ?? "");
    const speaker = o && r.then === "say" ? project.parts.find((p) => p.id === "speaker") : null;
    return {
      rule: i + 1, title: `${t.label}: ${a.label.toLowerCase()}`,
      sense: s ? { uid: s.uid, id: s.id, wires: signal(s.uid), happens: n.happens } : null,
      code,
      act: o ? { uid: o.uid, id: o.id, wires: signal(o.uid), happens: d.happens } : null,
      then: speaker ? [{ uid: speaker.uid, id: "speaker", wires: report.conns.flatMap((c, k) => (c.a === speaker.uid ? [k + 1] : [])) }] : [],
      colour: r.color, tryIt: n.tryIt, expect: d.expect, ifNot: n.ifNot,
    };
  });
}
