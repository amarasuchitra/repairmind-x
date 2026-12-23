/**
 * What the hologram says at every move: what to do with your hands, why it is done that way, and how to know it is
 * right before going on. Written from the layout and the checker's report, so the holes, pins, colours and readings it
 * names are the ones on the screen.
 */
import { short, type Report } from "../build/engine.ts";
import { BY_ID } from "../build/parts.ts";
import type { Project } from "../build/project.ts";
import { readings, wireList } from "../workspace/precision.ts";
import { bands, ohmText, type Bench, type BenchMove, type Run } from "./bench.ts";
import type { Layout } from "./layout.ts";
import { CAD } from "./parts.gen.ts";
import type { Response } from "./respond.ts";

export interface Lesson {
  title: string;
  do: string[];
  why: string;
  check: string;
  /** the mistake people make here */
  watch?: string;
  /** safety rules of the whole step, shown with its first or last move */
  safety?: string[];
}

const sentence = (s: string) => s[0].toUpperCase() + s.slice(1);

/** One run of wire or one part, as an instruction. */
function run(r: Run): string {
  if (r.kind === "resistor") {
    const b = bands(r.ohms);
    return `Push a ${ohmText(r.ohms)} resistor (bands ${b.slice(0, 3).join(", ")}, then ${b[3]}) across the gap, from ${r.a.text} to ${r.b.text}. Either way round is fine.`;
  }
  if (r.kind === "capacitor") return `Put the 470 µF capacitor's long leg in ${r.a.text} and its short leg, on the striped side, in ${r.b.text}.`;
  const solder = [r.a, r.b].find((s) => s.kind === "solder" || s.kind === "lead");
  return `${sentence(r.colour)} wire: ${r.a.text} to ${r.b.text}.${solder ? solder.kind === "lead" ? " Twist the bare end tight first." : " Solder this end." : ""}`;
}

const PREP: Record<NonNullable<BenchMove["prep"]>, (b: Bench, r: Report) => Lesson> = {
  seat: () => ({
    title: "Seat the board in the breadboard",
    do: ["Unplug everything first.", "Turn the breadboard so row 1 is on the left, and the Nano so its USB socket points left, off the end.", "Line the pins up with rows 1 to 15: one line of pins in column d, the other in column h.", "Press evenly on both ends until it sits flat."],
    why: "Under the breadboard's face, the five holes of a half-row are one strip of metal. With the board across the middle gap, each of its pins gets its own strip, with free holes beside it for your wires.",
    check: "All 30 pins are in, none is bent under, and holes a, b, c and i, j are free beside every pin.",
    watch: "Don't push both lines of pins into the same half of the breadboard: that joins pins together.",
  }),
  stand: () => ({
    title: "Set the ESP32 beside the breadboard",
    do: ["Unplug everything first.", "Lay the ESP32 beside the left end of the breadboard with its USB socket toward you.", "Use wires with a socket at one end (female) for its pins and a pin at the other end (male) for the breadboard."],
    why: "This ESP32 is 28 mm wide. Across a normal breadboard it covers all the holes on one side, so there is nowhere to put a wire. Beside it, every pin stays free and easy to read.",
    check: "You can read the name printed beside every pin.",
    watch: "Never lay it on metal or foil: the pins underneath would short.",
  }),
  "5V": (b, r) => ({
    title: "Bring 5 V to the top red rail", do: [],
    why: `The board has only one ${r.board?.id === "esp32" ? "VIN" : "5V"} pin, but several parts need 5 V. The rail is one long strip of metal, so it turns one pin into many.`,
    check: "The wire is in the rail beside the red line, not the blue one.",
    watch: b.bb.rows === 63 ? "On long breadboards the rails can be split in the middle. If the red line has a gap, bridge it with a short wire." : "Rails are not joined to each other or to the rows. Only a wire joins them.",
  }),
  GND: () => ({
    title: "Bring ground to the top blue rail", do: [],
    why: "Voltage is always measured between two points. Every part must share the same zero, or the board can't tell HIGH from LOW.",
    check: "With a multimeter on beep, the rail and the board's GND pin beep. The red and blue rails must not beep together.",
    watch: "A missing ground is the most common reason why nothing works.",
  }),
  "3V3": (_b, r) => ({
    title: "Bring 3.3 V to the bottom red rail", do: [],
    why: r.board?.id === "esp32" ? "The ESP32's pins can only take 3.3 V. Parts run from 3.3 V send signals that are safe for it." : "This part needs 3.3 V. Its own rail keeps it apart from the 5 V.",
    check: "This wire goes to the bottom rail. The 5 V wire is on the top one. They never meet.",
    watch: "Mixing up the two red rails puts 5 V into a 3.3 V part and destroys it.",
  }),
  capacitor: () => ({
    title: "Add the capacitor across 5 V and ground", do: [],
    why: "Motors and LEDs take current in sudden gulps. The capacitor is a small tank right beside them, so the voltage doesn't dip and restart the board.",
    check: "The stripe with the minus signs faces the blue rail.",
    watch: "Backwards, this kind of capacitor heats up and can burst. Check the stripe twice.",
  }),
};

/** Why a wire is there, by what it carries and what it goes to. */
function whyWire(id: string, pin: string, kind: string, via: string | undefined, logic: number): string {
  if (via === "on/off switch") return "The switch sits in the + wire, so when it is off nothing gets any current at all.";
  if (via === "330 Ω resistor") return "The data changes 800,000 times a second. The resistor takes the edge off each pulse, so it can't ring and damage the first LED.";
  if (via === "220 Ω resistor") return "An LED doesn't limit its own current. The resistor does, so it stays safe for both the LED and the pin: "
    + (logic === 5 ? "about 14 mA through a red one, about 9 mA through a white or blue one." : "about 6 mA through a red one. A white or blue one needs almost all of the 3.3 V for itself, so it only glows softly here.");
  if (via === "1 kΩ resistor") return "The player's RX works at 3.3 V. The resistor limits the current from the board's pin and removes the hum you would hear in the speaker.";
  if (via?.startsWith("divider")) return "ECHO answers at 5 V but the ESP32 takes 3.3 V. Two resistors share the voltage: 5 V × 2 ÷ (1 + 2) = 3.3 V.";
  if (via?.startsWith("10 kΩ")) return "The board reads voltage, not resistance. The sensor and the 10 kΩ resistor share the supply between them, so the voltage at the pin follows the light.";
  if (kind === "batt") return "This is the + of the battery. It feeds the whole circuit.";
  if (kind === "5v") return id === "usb" ? "This brings in 5 V from the USB supply." : "This is the part's supply, 5 V.";
  if (kind === "3v3") return pin === "leg 2" ? "This leg goes to the supply, so light changes how much of it reaches the pin." : "This is the part's supply. It must be 3.3 V, not 5 V.";
  if (kind === "gnd") return pin === "L/R" ? "L/R chooses the channel. Tied to ground, the microphone speaks on the left one, which is what the code listens to." : "The current's way back, and the shared zero for its signals.";
  if (kind === "audio") return "The player drives the speaker with both wires. Neither one is ground, so neither may touch GND.";
  const SIG: Record<string, string> = {
    TX: "The player's TX talks and the board's receiving pin listens. TX always goes to RX.", SDA: "SDA carries the data. Every I2C part shares this one wire, and each answers only to its own address.", SCL: "SCL is the clock that says when to read SDA.",
    TRIG: "A 10 µs pulse from the board here tells the sensor to send its sound.", ECHO: "This stays HIGH for as long as the sound is travelling.",
    SCK: "The bit clock: one tick for every bit of sound.", BCLK: "The bit clock: one tick for every bit of sound.", WS: "Word select: says which channel the bits belong to.", LRC: "Says whether the bits are for left or right.", SD: "The sound itself, as numbers.",
    DIN: id === "amp" ? "The sound itself, as numbers." : "The colours, as pulses.",
  };
  return SIG[pin] ?? (id === "servo" ? "The width of the pulse on this wire is the angle the arm turns to." : "This wire carries the part's signal, HIGH or LOW, or a voltage in between.");
}

function checkWire(kind: string, via: string | undefined, pin: string, varies: string | undefined): string {
  if (via?.startsWith("divider")) return "Follow it with your finger: ECHO, 1 kΩ, the wire to the board, 2 kΩ, ground.";
  if (via && /Ω/.test(via)) return "Read the resistor's bands in daylight, or measure it. Its two legs must be in different half-rows.";
  if (kind === "gnd") return "On beep, the part's GND pin and the blue rail beep.";
  if (kind === "5v" || kind === "3v3" || kind === "batt") return varies ? "Read the name printed at the pin on your own board before you push the wire on." : "Tug it gently: it stays in.";
  if (kind === "audio") return "Neither speaker wire is in a rail.";
  return `Count the row twice. One hole to the side is a different pin${pin === "TX" || pin === "RX" ? ", and TX and RX are easy to swap" : ""}.`;
}

export function wireLesson(project: Project, report: Report, b: Bench, n: number): Lesson {
  const c = report.conns[n - 1], w = wireList(report)[n - 1], m = b.wires[n - 1];
  const id = project.parts.find((p) => p.uid === c.a)?.id ?? "";
  const cad = CAD[id];
  const supplies = id === report.source?.id;
  return {
    title: `${w.from} → ${w.to}`,
    do: m.runs.map(run),
    why: whyWire(id, c.fromPin, c.kind, c.via, report.board?.logic ?? 5),
    check: checkWire(c.kind, c.via, c.fromPin, cad?.varies),
    // said once per part, at its first wire
    watch: supplies && report.conns.findIndex((x) => x.a === c.a) === n - 1 ? "Never have this supply on while the computer's USB cable is plugged in: two supplies would push against each other." : cad?.varies && report.conns.findIndex((x) => x.a === c.a) === n - 1 ? cad.varies : undefined,
  };
}

export function prepLesson(report: Report, b: Bench, i: number): Lesson {
  const m = b.prep[i - 1];
  const l = PREP[m.prep!](b, report);
  return { ...l, do: [...l.do, ...m.runs.map(run)], safety: i === 1 ? report.steps.find((s) => s.kind === "wire")?.safety : undefined };
}

export function stepLesson(report: Report, n: number): Lesson {
  const s = report.steps[n - 1];
  const read = readings(report);
  const boost = read.find((x) => x.what.includes("booster"));
  const more: Record<string, Pick<Lesson, "why" | "check" | "watch">> = {
    open: { why: "What already works is your fallback. A photo of the inside is how you put it back.", check: "The power is out, and you have a clear photo of every wire.", watch: "Batteries out first, then screws." },
    code: { why: "Loading the code onto the bare board first proves the board, the cable and the computer all work. If something fails later, it can only be the wiring.", check: "The Arduino IDE says “Done uploading” and the Serial Monitor shows “Ready.”", watch: "Many USB cables only charge. If no port shows up in Tools → Port, try another cable." },
    booster: { why: "The booster's output is set by its little screw, and it can come set far above 5 V. The board would not survive that.", check: `${boost?.probes ?? "Red on OUT+, black on OUT−"}. Expect ${boost?.expect ?? "4.9–5.2 V"}.`, watch: "The screw may need more than ten turns before the reading starts to move. Turn slowly and keep watching the meter." },
    voice: { why: "The player has no names for files, only numbers, counted in the order they were copied.", check: "Copy the files one at a time, in order, and nothing else. Hidden files a Mac adds count too.", watch: "Cards over 32 GB don't work in this player." },
    fit: { why: "Everything already worked on the desk, so if something stops now, it is a wire that came loose while you moved it.", check: "Shake it gently beside your ear: nothing rattles. The halves close without pushing.", watch: "Test it once more before the last screws go in." },
    test: { why: "Testing one behaviour at a time tells you exactly which part to look at.", check: "Each behaviour works three times in a row.", watch: undefined },
    wire: { why: "", check: "" },
  };
  return { title: s.title, do: s.detail, ...more[s.kind], safety: s.safety };
}

export function responseLesson(r: Response): Lesson {
  return { title: r.title, do: [r.tryIt], why: "", check: r.expect, watch: r.ifNot };
}

/** The whole wiring as text, for the assistant and the build pack: the same words the hologram shows. */
export function benchText(project: Project, report: Report, b: Bench): string {
  const one = (l: Lesson, head: string) => `${head} ${l.title}\n${l.do.map((d) => `   - ${d}`).join("\n")}\n   Why: ${l.why}\n   Check: ${l.check}`;
  return [...b.prep.map((_, i) => one(prepLesson(report, b, i + 1), `Ready ${i + 1}.`)), ...b.wires.map((w) => one(wireLesson(project, report, b, w.n), `Wire ${w.n}.`))].join("\n");
}

/** Where each wire goes on the breadboard, a line a wire: for the assistant, so it names the holes the screen shows. */
export function holesText(project: Project, report: Report, b: Bench): string {
  return [...b.prep.map((m, i) => `Ready ${i + 1}: ${prepLesson(report, b, i + 1).title}. ${m.runs.map(run).join(" ")}`), ...b.wires.map((w) => `Wire ${w.n}: ${wireLesson(project, report, b, w.n).do.join(" ")}`)].join("\n");
}

/** Going into the case, one part at a time: 1 = print it, then each part, last = close it. Only for a case cut to these parts. */
export const fitMoves = (project: Project, plan: Layout): number => (project.mode === "new" && !plan.left.length && plan.mounts.length ? plan.mounts.length + 2 : 0);

/** The order parts go in: the ones fixed to the back first, then the ones in the front half. */
export const fitOrder = (plan: Layout) => [...plan.mounts].sort((a, b) => (a.side === b.side ? 0 : a.side === "back" ? -1 : 1));

const FIT: Record<string, { how: string; why: string; check: string }> = {
  ring: { how: "Press the ring into its round collar with the LEDs facing the wall.", why: "The wall is only 0.8 mm thick there, so the light comes through and spreads, with nothing to see when it is off.", check: "Switch it on in a dark room: every LED glows through evenly." },
  strip: { how: "Stick the strip down with its LEDs facing the thin places in the wall.", why: "The wall is only 0.8 mm thick there, so the light comes through.", check: "Switch it on: the light shows through the wall." },
  speaker: { how: "Set the speaker in its collar with the cone against the grille, and run a thin line of hot glue round the rim.", why: "Sealed round the edge, sound from the back can't cancel sound from the front, so it is much louder.", check: "Nothing touches the cone. Press the rim: it doesn't move." },
  touch: { how: "Stick the touch pad flat against the thin round place, its printed circle facing the wall.", why: "It feels a finger through 1.6 mm of plastic, but not through an air gap.", check: "Touch the outside: it reacts every time." },
  oled: { how: "Hold the screen square in its window and put a dab of hot glue on two corners of its board.", why: "The window is cut to the lit area. Glue on the glass can crack it.", check: "From the front, no edge of the lit area is hidden." },
  button: { how: "Push the button's cap through its round hole and glue the body from behind.", why: "The wall takes the push, not the solder joints.", check: "It clicks and springs back without rubbing." },
  led: { how: "Push the LED through its hole until the rim stops it.", why: "The rim is wider than the hole, so it can't fall out.", check: "The two legs don't touch each other." },
  light: { how: "Glue the light sensor behind its hole, face out.", why: "It must see the room, not the light inside the case.", check: "Cover the hole with a finger: the reading changes." },
  mic: { how: "Glue the microphone behind its small hole, the hole in its metal can facing out.", why: "Sound reaches it only through that hole.", check: "No glue has run into either hole." },
  soundsensor: { how: "Set it with the round microphone behind its hole.", why: "The case muffles sound, so the microphone needs its own opening.", check: "Clap: the number in the Serial Monitor jumps." },
  pir: { how: "Push the white dome out through its round window and glue the corners of the board.", why: "It sees heat, and plastic blocks heat. Only the dome itself lets it through.", check: "The whole dome is outside the wall." },
  distance: { how: "Push the two silver cans through their holes until they stand just proud of the wall.", why: "If the cans sit inside the hole, the sound bounces off its edge and it reads too short.", check: "With nothing in front, it reads more than 1 m." },
  temp: { how: "Set the sensor behind its slots and keep it away from the board and the battery.", why: "The electronics are warmer than the room. The slots let room air reach it.", check: "After ten minutes it reads within 2 °C of a room thermometer." },
  aa3: { how: "Set the battery box in with its switch at the slot in the back.", why: "You can switch it off without opening the case.", check: "You can slide the switch with a fingertip or a pen." },
  aa4nimh: { how: "Set the battery box in with its switch at the slot in the back.", why: "You can switch it off without opening the case.", check: "You can slide the switch with a fingertip or a pen." },
  usb: { how: "Slide the USB socket into its slot from inside, flush with the wall, and glue the board down well.", why: "Every time you plug in, the push lands on this board. Without glue it comes loose.", check: "Plug the cable in and out five times: the board doesn't move." },
  lipo: { how: "Hold the cell with double-sided foam tape and set the charging socket at its slot.", why: "Lithium cells swell a little with age. Foam gives them room, screws and hot glue don't.", check: "Nothing sharp points at the cell, and it is not squeezed." },
};

export function fitLesson(project: Project, report: Report, plan: Layout, i: number): Lesson {
  const kids = project.product.forKids;
  const order = fitOrder(plan);
  if (i <= 1) return {
    title: "Print the two halves",
    do: ["Download the front and back halves from “Sizes”.", "Print each one with its flat outside face on the bed: 0.2 mm layers, 3 walls, 20 % infill.", "Clear the screw holes with a 2.5 mm drill in the front and 3.4 mm in the back.", "Close the empty halves once."],
    why: "Every bracket, window and screw post is already in the print, cut to the size of your parts.",
    check: "The lip slides in all the way round and the screw holes line up.",
    watch: (plan.left.length ? `This case is too small for: ${plan.left.map((u) => short(BY_ID[project.parts.find((p) => p.uid === u)!.id])).join(", ")}. Open “Sizes” and make it big enough before you print. ` : "")
      + "Before you glue anything, hold your own parts against their brackets. Boards from other makers can differ by a millimetre or two.",
  };
  const m = order[i - 2];
  if (!m) return {
    title: "Close it up",
    do: ["Lay the wires flat, away from the posts and the lip.", "Lower the front half on.", plan.bosses.length ? `Drive in ${plan.bosses.length} M3 × ${plan.screw} mm self-tapping screws from the back, a little at a time, corner to corner.` : "Glue or tape the halves together.", ...(plan.outside.length ? ["Bring the wires of the parts outside through the round hole on the joint."] : [])],
    why: "Going corner to corner pulls the halves together evenly, so the lip seats all round.",
    check: "No gap at the joint, nothing rattles, and it still works.",
    watch: kids ? "This is for a child: check that no screw, battery or small part can be pulled off by hand." : "Stop when the screw is snug. Printed threads strip easily.",
    safety: report.steps.find((s) => s.kind === "fit")?.safety,
  };
  const part = BY_ID[m.id], own = FIT[m.id];
  return {
    title: `Fit the ${short(part)}`,
    do: [own?.how ?? `Set the ${short(part)} between its corner brackets, the way it is shown, and hold it with a dab of hot glue at two corners.`, "Leave its wires long enough to reach the other half."],
    why: own?.why ?? "The brackets stop it sliding, so its wires never carry the load.",
    check: own?.check ?? "Turn the half upside down and shake it gently: the board stays put.",
    watch: m.id === "nano" || m.id === "esp32" ? "Keep glue off the pins and the USB socket. You will want to load new code one day." : undefined,
  };
}
