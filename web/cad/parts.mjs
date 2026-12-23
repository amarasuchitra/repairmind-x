/**
 * The catalogue parts as CAD. Sizes and pin positions come from the makers' drawings and from the shops that sell the
 * same module; `src` says where each came from. `sure` is what the page tells the person:
 *   "drawing"  size and pin positions both come from a published drawing or footprint
 *   "listed"   the outline is the published size; where small parts sit on it is a close copy of the usual board
 *   "typical"  several versions are sold; this is the usual one, so measure yours before you cut anything
 * `varies` is set when makers print the pins in a different order: the person must go by the names on their own board.
 */
import { BODY, PCB, PITCH } from "./lib.mjs";

const TAU = Math.PI * 2;
const around = (n, f, a0 = 0) => Array.from({ length: n }, (_, i) => f(a0 + (i / n) * TAU, i));
const corners = (x, y, d) => [[-x, -y, d], [x, -y, d], [x, y, d], [-x, y, d]];

const KICAD_NANO = ["KiCad footprint Arduino_Nano (Gravitech drawing)", "https://gitlab.com/kicad/libraries/kicad-footprints/-/blob/master/Module.pretty/Arduino_Nano_WithMountingHoles.kicad_mod"];
const WOKWI = ["Wokwi Elements pin map", "https://www.npmjs.com/package/@wokwi/elements"];
const PROTO = (path) => ["ProtoSupplies", `https://protosupplies.com/product/${path}/`];

export const PARTS = {
  esp32: {
    sure: "drawing", src: [["Mischianti, DOIT ESP32 DevKit V1 (28.2 × 51.8 mm)", "https://mischianti.org/doit-esp32-dev-kit-v1-high-resolution-pinout-and-specs/"], WOKWI],
    varies: "ESP32 boards come with 30, 36 or 38 pins. This is the 30-pin one: match the names printed beside the pins.",
    build(b) {
      b.board({ w: 51.8, h: 28.2, round: 1.5, mat: "pcbBlack", mount: corners(23.4, 11.6, 3) });
      // Wi-Fi module: 18 × 25.5 × 3.1, antenna end flush with the board's edge
      const mx = 25.9 - 12.75;
      b.box("pcbBlack", [25.5, 18, 0.8], [mx, 0, PCB]);
      b.box("steel", [17.6, 15.8, 2.3], [mx - 3.1, 0, PCB + 0.8], { round: 0.6 });
      const ax = mx + 8.2;
      for (let i = 0; i < 5; i++) b.box("gold", [0.5, 3, 0.06], [ax + 3.6, -6.2 + i * 3.1, PCB + 0.8]);
      for (let i = 0; i < 6; i++) b.box("gold", [i % 2 ? 0.5 : 3.6, i % 2 ? 0.5 : 0.5, 0.06], [ax + 1.8, -7.7 + i * 3.1, PCB + 0.8]);
      b.usb([7.6, 5.6, 2.7], [-25.9 + 2.2, 0], -1);
      b.chip([5, 5, 0.9], [-13.5, 4.2], { legs: 7, sides: 4 });
      b.box("chip", [6.5, 3.5, 1.7], [-14.6, -5, PCB]); b.box("steel", [6.5 * 0.5, 1.2, 0.3], [-14.6, -7.3, PCB]);
      for (const [y, x] of [[8.2, -19.4], [-8.2, -19.4]]) { b.box("steel", [3, 3.6, 1.5], [x, y, PCB], { round: 0.3 }); b.cyl("plastic", 0.8, 0.6, [x, y, PCB + 1.5]); }
      for (const p of [[-9.4, 6], [-9.4, 3.6], [-9.4, -3.6], [-9.4, -6]]) b.smd(p, { turn: 90 });
      b.box("lampRed", [1.6, 0.8, 0.6], [-6.6, 7.2, PCB]); b.box("lampBlue", [1.6, 0.8, 0.6], [-6.6, -7.2, PCB]);
      const x = 1.75; // the two rows sit 1.75 mm toward the antenna
      b.header(["VIN", "GND", "GPIO 13", "GPIO 12", "GPIO 14", "GPIO 27", "GPIO 26", "GPIO 25", "GPIO 33", "GPIO 32", "GPIO 35", "GPIO 34", "GPIO 39", "GPIO 36", "EN"], [x, 12.7]);
      b.header(["3V3", "GND.2", "GPIO 15", "GPIO 2", "GPIO 4", "GPIO 16", "GPIO 17", "GPIO 5", "GPIO 18", "GPIO 19", "GPIO 21", "GPIO 3", "GPIO 1", "GPIO 22", "GPIO 23"], [x, -12.7]);
      return { port: { side: [-1, 0], y: 0, z: PCB + 1.35, w: 7.6, h: 2.7 } };
    },
  },
  nano: {
    sure: "drawing", src: [KICAD_NANO],
    build(b) {
      b.board({ w: 43.18, h: 17.78, round: 0.6, mat: "pcbBlue", mount: corners(20.32, 7.62, 1.78) });
      b.usb([7.7, 9.2, 3.9], [-21.59 + 3.2, 0], -1);
      b.chip([7, 7, 1], [1.6, 0], { legs: 8, sides: 4, turn: 45 });
      b.box("steel", [3.5, 3.5, 1.2], [10.2, 0, PCB], { round: 0.3 }); b.cyl("plasticWhite", 0.9, 0.7, [10.2, 0, PCB + 1.2]);
      ["lampGreen", "lampRed", "lampAmber", "lampAmber"].forEach((m, i) => b.box(m, [0.8, 1.6, 0.6], [7 + (i > 1 ? 6.4 : 0), i % 2 ? -3.4 : 3.4, PCB]));
      b.box("steel", [3.2, 1.3, 0.9], [-8.2, 3.6, PCB]);
      for (const p of [[-9.6, -2.6], [-7.6, -3.8], [-5.4, 4.4], [-5.4, -4.4]]) b.smd(p, { turn: 90 });
      // the six programming pins at the far end
      for (const px of [16.51, 19.05]) for (const y of [-2.54, 0, 2.54]) b.box("gold", [0.64, 0.64, 8.2], [px, y, PCB]);
      b.box("plastic", [5.08, 7.62, BODY], [17.78, 0, PCB]);
      b.header(["D12", "D11", "D10", "D9", "D8", "D7", "D6", "D5", "D4", "D3", "D2", "GND.2", "RST.2", "D0", "D1"], [0, 7.62]);
      b.header(["D13", "3V3", "AREF", "A0", "A1", "A2", "A3", "A4", "A5", "A6", "A7", "5V", "RST", "GND", "VIN"], [0, -7.62]);
      return { port: { side: [-1, 0], y: 0, z: PCB + 1.95, w: 7.7, h: 3.9 } };
    },
  },
  aa3: {
    sure: "listed", src: [["Pololu 1152, 3-AA holder, enclosed, with switch (70 × 49 × 19 mm)", "https://www.pololu.com/product/1152/specs"]],
    build: (b) => batteryBox(b, 70, 49, 19, 3),
  },
  aa4nimh: {
    sure: "listed", src: [["Pololu 1159, 4-AA holder, enclosed, with switch (71 × 65 × 20 mm)", "https://pololu.com/product/1159/specs"]],
    build: (b) => batteryBox(b, 71, 65, 20, 4),
  },
  lipo: {
    sure: "typical", src: [["503450-size cell (5 × 34 × 50 mm) and a 28 × 17 mm TP4056 board with protection", ""]],
    varies: "Cells of the same capacity come in many sizes. Measure yours. OUT+ and OUT− are the pads for the project; B+ and B− go to the cell.",
    build(b) {
      b.box("foil", [50, 34, 5], [0, 0, 0], { round: 2.2 });
      b.box("foil", [3, 33, 1.2], [26.2, 0, 1.9]);
      // the charger board lies on top of the cell
      const z = 5.6, x = -6;
      b.add("pcbBlue", b.block([28, 17, 1.2], [x, 0, z], { round: 0.5 }));
      b.add("steel", b.block([7.3, 9, 3.2], [x - 11.4, 0, z + 1.2], { round: 0.6 }).cut(b.block([7.3, 7.8, 2.2], [x - 12.2, 0, z + 1.7], { round: 0.6 })));
      b.chip([4.9, 3.9, 1.4], [x - 1.5, 0], { legs: 4, z: z + 1.2 }); b.chip([3, 1.6, 1], [x + 5, 3], { legs: 3, z: z + 1.2 }); b.chip([3, 4.4, 1], [x + 5, -2], { legs: 4, z: z + 1.2 });
      b.box("lampRed", [1.6, 0.8, 0.6], [x - 5.6, 6.6, z + 1.2]); b.box("lampBlue", [1.6, 0.8, 0.6], [x - 5.6, -6.6, z + 1.2]);
      for (const [n, y] of [["OUT+", 7], ["B+", 3.6], ["B−", -3.6], ["OUT−", -7]]) b.pad(n, [x + 12.4, y], { z: z + 1.2, size: 2.2 });
      for (const [mat, y] of [["wireRed", 3.6], ["wireBlack", -3.6]]) b.cyl(mat, 0.6, 15, [x + 12.4, y, z + 1.9], [1, 0, 0]);
      return { port: { side: [-1, 0], y: 0, z: z + 2.8, w: 9, h: 3.2, x: x - 15 } };
    },
  },
  usb: {
    sure: "typical", src: [["USB-C panel breakout board, 5 V and GND pads", ""]],
    varies: "Sockets for power come in many shapes. Use the pads marked 5V (or VBUS) and GND.",
    build(b) {
      b.board({ w: 22, h: 14, mat: "pcbBlack", mount: [[6.5, 5, 2.2], [6.5, -5, 2.2]] });
      b.usb([9, 7.3, 3.2], [-11 + 3.2, 0], -1);
      for (const y of [2.6, -2.6]) b.smd([-0.8, y], { turn: 90 });
      b.pad("5V", [9, 2.2], { size: 2.2 }); b.pad("GND", [9, -2.2], { size: 2.2 });
      return { port: { side: [-1, 0], y: 0, z: PCB + 1.6, w: 9, h: 3.2 } };
    },
  },
  boost5: {
    sure: "listed", src: [["ProtoSupplies, MT3608 module (37 × 17 × 7 mm)", "https://protosupplies.com/product/mt3608-mini-adjustable-dc-dc-boost-module/"]],
    varies: "Go by the names printed at each corner: IN+ and IN− are the battery side, OUT+ and OUT− the 5 V side.",
    build(b) {
      b.board({ w: 37, h: 17, mat: "pcbBlue" });
      b.box("plastic", [8, 8, 4], [-3.4, -1.6, PCB], { round: 1 }); b.cyl("steel", 2.6, 0.2, [-3.4, -1.6, PCB + 4]);
      b.chip([2.9, 1.6, 1.1], [-3.4, 5.6], { legs: 3 });
      b.box("lampBlue", [9.5, 4.4, 4.6], [6.6, 4.6, PCB]); b.cyl("gold", 1.1, 0.7, [9.8, 4.6, PCB + 4.6]); // the trimmer and its little brass screw
      b.box("chip", [4.6, 2.6, 2.1], [6.4, -3.2, PCB]);
      for (const p of [[-10.6, 0], [11.6, -3]]) b.smd(p, { turn: 90, mat: "ceramic", size: [3.2, 1.6, 1.4] });
      b.pad("IN+", [-16, 6]); b.pad("IN−", [-16, -6]); b.pad("OUT+", [16, 6]); b.pad("OUT−", [16, -6]);
      return { mark: { trimmer: [9.8, 4.6, PCB + 5.3] } };
    },
  },
  switch: {
    sure: "typical", src: [["SS12D00-type slide switch, three legs 2.54 mm apart; Wokwi Elements slide switch (8.5 mm body)", "https://www.npmjs.com/package/@wokwi/elements"]],
    build(b) {
      b.add("steel", b.block([8.6, 4.4, 4.7], [0, 0, 0], { round: 0.3 }).cut(b.block([4, 1.7, 2], [0, 0, 3.7])));
      b.box("plastic", [2, 1.5, 6.4], [-1, 0, 3.2]);
      [["1", -PITCH], ["2", 0], ["3", PITCH]].forEach(([n, x]) => { b.box("gold", [0.5, 0.5, 4], [x, 0, -4]); b.pin(n, [x, 0, -4], [0, 0, -1], "solder", [x, 0, 0]); });
    },
  },
  mic: {
    sure: "listed", src: [["INMP441 board, 14 mm round", "https://manuals.plus/asin/B0DX1WLSK8"]],
    varies: "Go by the names printed on the board.",
    build(b) {
      b.board({ mat: "pcbBlue", shape: b.r.drawCircle(7).cut(b.r.drawCircle(0.5)) });
      b.add("steel", b.block([4.72, 3.76, 1], [0, 1.4, PCB], { round: 0.2 }).cut(b.rod(0.35, 3, [0, 1.4, PCB])));
      for (const x of [-2, 2]) b.smd([x, -2.6], { turn: 90 });
      b.header(["L/R", "WS", "SCK"].reverse(), [-4.6, 0], { along: "y" });
      b.header(["SD", "VDD", "GND"].reverse(), [4.6, 0], { along: "y" });
    },
  },
  soundsensor: {
    sure: "listed", src: [["Components101, LM393 sound sensor (34 × 16 mm)", "https://components101.com/modules/lm393-sound-detection-sensor-module"], WOKWI],
    varies: "Some makers swap the middle pins. Go by the names printed on the board, and use AO, not DO.",
    build(b) {
      b.board({ w: 34, h: 16, mat: "pcbRed", mount: [[2.5, 0, 3]] });
      b.cyl("steel", 4.85, 6.5, [12, 0, PCB]); b.cyl("plastic", 4.2, 0.2, [12, 0, PCB + 6.5]);
      b.box("lampBlue", [9.5, 4.4, 9.8], [-5.5, 4.6, PCB]); b.cyl("gold", 1.1, 0.7, [-9, 4.6, PCB + 9.8]);
      b.chip([4.9, 3.9, 1.4], [-5.4, -3], { legs: 4 });
      b.box("lampRed", [1.6, 0.8, 0.6], [5.5, 6, PCB]); b.box("lampGreen", [1.6, 0.8, 0.6], [5.5, -6, PCB]);
      b.sideHeader(["DO", "VCC", "GND", "AO"], [-15.2, 0], [-1, 0]);
    },
  },
  player: {
    sure: "drawing", src: [["DFRobot DFR0299 (20 × 20 mm)", "https://wiki.dfrobot.com/dfr0299"], ["Land pattern: 2 × 8 pins, 2.54 mm pitch, rows 17.78 mm apart", "https://deckle.io/docs/parts/dfplayer_mini"]],
    build(b) {
      b.board({ w: 20, h: 20, mat: "pcbBlue", round: 0.5 });
      // the card slot opens at the +y end; pins 1 to 8 run down the left side from there
      b.add("steel", b.block([14.2, 14.6, 1.9], [0, 2.6, PCB], { round: 0.3 }).cut(b.block([11.4, 16, 1.1], [0, 4, PCB + 0.4])));
      b.box("plastic", [11, 15, 0.8], [0, 5.2, PCB + 0.5], { round: 0.6 });
      b.chip([4, 8.6, 0.9], [-2.6, -7.2], { turn: 90 });
      b.box("lampBlue", [1.6, 0.8, 0.6], [4.6, -8.4, PCB]);
      b.header(["VCC", "RX", "TX", "DAC_R", "DAC_L", "SPK_1", "GND", "SPK_2"].reverse(), [-8.89, 0], { along: "y" });
      b.header(["BUSY", "USB−", "USB+", "ADKEY_2", "ADKEY_1", "IO_2", "GND.2", "IO_1"].reverse(), [8.89, 0], { along: "y" });
    },
  },
  amp: {
    sure: "listed", src: [["Adafruit 3006 (19.4 × 17.8 × 3.0 mm)", "https://www.adafruit.com/product/3006"]],
    varies: "Copies of this board use the same seven names. Go by the names printed beside the pins.",
    build(b) {
      b.board({ w: 17.8, h: 19.4, mat: "pcbBlue", mount: [[-6.4, 7.2, 2.5], [6.4, 7.2, 2.5]] });
      b.chip([3, 3, 0.8], [0, 0]);
      for (const p of [[-4.4, 1.6], [4.4, 1.6], [-4.4, -1.8], [4.4, -1.8]]) b.smd(p, { turn: 90 });
      b.header(["LRC", "BCLK", "DIN", "GAIN", "SD", "GND", "VIN"], [0, -8.2]);
      b.pad("+", [-1.75, 7.4], { size: 2.4 }); b.pad("−", [1.75, 7.4], { size: 2.4 });
    },
  },
  speaker: {
    sure: "listed", src: [["Same Sky CMS-4020 (40 mm, 20.7 mm deep, 4 Ω 3 W)", "https://sameskydevices.com/product/audio/speakers/miniature-(10-mm~40-mm)/cms-4020-24sp"]],
    build(b) {
      // face up: the cone looks along +z, the magnet is underneath
      b.add("steel", b.turned([[8, 6.2], [12.6, 6.2], [18, 15.4], [20, 15.4], [20, 17.2], [17.4, 17.2], [12, 7.6], [8, 7.6]], [0, 0, 0]));
      b.add("magnet", b.turned([[0, 0], [11, 0], [11.4, 0.4], [11.4, 5.8], [11, 6.2], [0, 6.2]], [0, 0, 0]));
      b.add("paper", b.turned([[6.4, 9.6], [15.6, 17.2], [15.6, 17.7], [6.4, 10.2]], [0, 0, 0]));
      b.add("rubber", b.turned([[15.4, 17.2], [20, 17.2], [20, 18], [18.4, 18], [17.6, 19.6], [16.6, 19.6], [15.4, 18]], [0, 0, 0]));
      b.add("plastic", b.turned([[0, 9.6], [6.5, 9.6], [6.2, 11.4], [4.4, 13], [0, 13.6]], [0, 0, 0]));
      for (const [n, x] of [["+", -4], ["−", 4]]) { b.box("gold", [2.4, 5, 0.5], [x, -18.4, 11.4]); b.pin(n, [x, -20.4, 11.9], [0, -1, 0.4], "solder"); }
    },
  },
  buzzer: {
    sure: "drawing", src: [["KiCad footprint Buzzer_12x9.5RM7.6 (12 mm, 9.5 mm tall, legs 7.6 mm apart)", "https://gitlab.com/kicad/libraries/kicad-footprints/-/tree/master/Buzzer_Beeper.pretty"]],
    build(b) {
      b.add("plastic", b.rod(6, 9.5, [0, 0, 0]).cut(b.rod(1.25, 3, [0, 0, 7.5])));
      for (const [n, x, l] of [["+", -3.8, 7], ["−", 3.8, 5.5]]) { b.cyl("steel", 0.3, l, [x, 0, -l]); b.pin(n, [x, 0, -l], [0, 0, -1], "leg", [x, 0, 9.5]); }
      b.box("mark", [2.2, 0.5, 0.05], [-3.8, 0, 9.5]); b.box("mark", [0.5, 2.2, 0.05], [-3.8, 0, 9.5]);
    },
  },
  ring: {
    sure: "listed", src: [["Adafruit NeoPixel Ring 12 (36.8 mm outside, 23.3 mm inside)", "https://www.adafruit.com/products/1643"]],
    varies: "The four pads sit in different places on different makers' rings. Go by the names printed on the back: DI (or IN) is the data input, not DO.",
    build(b) {
      b.board({ mat: "pcbBlack", shape: b.r.drawCircle(18.4).cut(b.r.drawCircle(11.65)) });
      around(12, (a, i) => {
        const x = Math.cos(a) * 15.1, y = Math.sin(a) * 15.1, turn = (a * 180) / Math.PI;
        const lens = b.rod(2, 1, [x, y, PCB + 1]);
        b.add("plasticWhite", b.block([5, 5, 1.6], [x, y, PCB], { round: 0.3, turn }).cut(lens));
        b.add(`led${i}`, b.rod(1.9, 0.5, [x, y, PCB + 0.95]));
      }, Math.PI / 12);
      [["DIN", 195], ["5V", 225], ["GND", 255], ["DOUT", 285]].forEach(([n, deg]) => {
        const a = (deg * Math.PI) / 180, x = Math.cos(a) * 12.9, y = Math.sin(a) * 12.9;
        b.cyl("gold", 0.8, 0.06, [x, y, -0.06]);
        b.pin(n, [x, y, -0.06], [0, 0, -1], "solder");
      });
    },
  },
  strip: {
    sure: "typical", src: [["WS2812B strip, 30 LEDs a metre, 10 mm wide, an LED every 33.3 mm; the first two are drawn", ""]],
    varies: "Go by the printed names and the arrow: wire to the end where the arrow points away from you (DI or DIN).",
    build(b) {
      b.board({ w: 66.6, h: 10, t: 0.4, round: 0.2, mat: "plasticWhite" });
      for (let i = 0; i < 2; i++) {
        const x = -16.65 + i * 33.3;
        b.box("plasticWhite", [5, 5, 1.6], [x, 0, 0.4], { round: 0.3 }); b.cyl(`led${i}`, 1.9, 0.12, [x, 0, 2]);
        b.smd([x + 6, 1.6], { z: 0.4 });
        for (const y of [3, 0, -3]) if (i) b.box("gold", [4.4, 1.9, 0.05], [x - 16.65, y, 0.4]);
      }
      for (const [n, y] of [["5V", 3], ["DIN", 0], ["GND", -3]]) b.pad(n, [-31.2, y], { z: 0.4, size: 1.9, square: true });
    },
  },
  led: {
    sure: "drawing", src: [["KiCad footprint LED_D5.0mm (5 mm lens, legs 2.54 mm apart)", "https://gitlab.com/kicad/libraries/kicad-footprints/-/tree/master/LED_THT.pretty"]],
    build(b) {
      b.add("lens", b.turned([[0, 1], [2.5, 1], [2.5, 6.1], [2.2, 7.3], [1.4, 8.2], [0, 8.6]], [0, 0, 0]));
      b.add("lens", b.rod(2.9, 1, [0, 0, 0]).cut(b.block([2, 8, 3], [3.5, 0, -1])));
      b.box("steel", [0.5, 1.2, 3.4], [-0.9, 0, 1.4]); b.box("steel", [1.4, 1.2, 3], [0.9, 0, 1.4]);
      for (const [n, x, l] of [["+", -1.27, 12], ["−", 1.27, 9.5]]) { b.box("steel", [0.5, 0.5, l], [x, 0, -l]); b.pin(n, [x, 0, -l], [0, 0, -1], "leg", [x, 0, 0]); }
    },
  },
  touch: {
    sure: "listed", src: [["TinyTronics, TTP223B small module (15 × 11 mm)", "https://www.tinytronics.nl/en/sensors/touch/touch-module-ttp223b-1-channel-small"]],
    varies: "Makers print the three pins in different orders. Go by the names on your board: SIG (or I/O), VCC, GND.",
    build(b) {
      b.board({ w: 15, h: 11, mat: "pcbRed", round: 0.5 });
      // the touch pad is copper under the red coating; the chip sits on the other side
      for (const rad of [4.4, 3.3, 2.2, 1.1]) b.add("copper", b.tube(rad, rad - 0.45, 0.05, [2.4, 0, PCB]));
      b.box("chip", [2.9, 1.6, 1.1], [1.5, 0, -1.1]);
      for (const y of [-3, 3]) b.box("ceramic", [1.6, 0.8, 0.6], [1.5, y, -0.6]);
      b.header(["GND", "SIG", "VCC"], [-6, 0], { along: "y" });
    },
  },
  button: {
    sure: "drawing", src: [["KiCad footprint SW_PUSH-12mm (12 × 12 mm, legs 12.5 × 5 mm apart)", "https://gitlab.com/kicad/libraries/kicad-footprints/-/tree/master/Button_Switch_THT.pretty"]],
    build(b) {
      b.box("plastic", [12, 12, 3.4], [0, 0, 0], { round: 0.6 }); b.box("steel", [11.4, 11.4, 0.4], [0, 0, 3.4], { round: 0.6 });
      for (const [x, y] of [[-4.5, -4.5], [4.5, -4.5], [4.5, 4.5], [-4.5, 4.5]]) b.cyl("steel", 0.8, 0.4, [x, y, 3.8]);
      b.cyl("plastic", 3.5, 3.5, [0, 0, 3.8]); b.box("lampRed", [9.5, 9.5, 3.2], [0, 0, 6], { round: 4.7 });
      // the two legs on one side are joined inside; pressing joins one side to the other
      for (const [n, x, y] of [["1", -6.25, 2.5], ["1b", 6.25, 2.5], ["2", -6.25, -2.5], ["2b", 6.25, -2.5]]) { b.box("steel", [0.4, 1.1, 3.6], [x, y, -3.6]); b.pin(n, [x, y, -3.6], [0, 0, -1], "leg", [x, y, 0]); }
    },
  },
  pir: {
    sure: "listed", src: [["HC-SR501 datasheet (32 × 24 mm, screw holes 28 mm apart, 23 mm lens)", "https://courses.ece.cornell.edu/ece5990/ECE5725_Spring2020_Projects/May_15_Demo/Smart%20Lock/W_pp445_yl656/datasheet/31227sc.pdf"]],
    varies: "On some boards VCC and GND are swapped. Lift off the white dome: the names are printed under it.",
    build(b) {
      b.board({ w: 32, h: 24, mat: "pcbGreen", mount: [[-14, 0, 2], [14, 0, 2]] });
      b.box("plasticWhite", [23, 23, 3], [0, 0, PCB], { round: 1.5 });
      b.add("dome", b.turned([[0, 3], [11, 3], [10.8, 6], [9.6, 9.6], [7.4, 12.4], [4, 14.4], [0, 15]], [0, 0, PCB]).cut(b.turned([[0, 2], [10.2, 2], [10, 6], [8.8, 9.2], [6.8, 11.7], [3.7, 13.6], [0, 14.2]], [0, 0, PCB])));
      // parts and pins are on the back
      b.box("chip", [10, 4, 1.5], [0, 4, -1.5]); b.can(2.5, 6, [-8, -2], { z: -6 }); b.can(2.5, 6, [8, 4], { z: -6 });
      for (const x of [-4, 3.6]) { b.box("lampAmber", [6.2, 6.2, 4], [x, -4, -4], { round: 0.4 }); }
      b.header(["GND", "OUT", "VCC"], [0, -10.6]);
    },
  },
  distance: {
    sure: "listed", src: [["ProtoSupplies, HC-SR04 (45 × 21 mm; 16 mm × 12 mm transducers)", "https://protosupplies.com/product/hc-sr04-ultrasonic-range-finder-module/"], WOKWI],
    build(b) {
      b.board({ w: 45, h: 21, mat: "pcbBlue", round: 0.6, mount: corners(20.8, 8.8, 1.8) });
      for (const x of [-13, 13]) {
        b.add("steel", b.tube(8, 7.2, 12, [x, 0, PCB])); b.cyl("plastic", 7.2, 10.6, [x, 0, PCB]);
        for (const k of [-4.6, -2.3, 0, 2.3, 4.6]) { const l = Math.sqrt(7 ** 2 - k * k) * 2; b.box("steel", [l, 0.25, 0.3], [x, k, PCB + 10.9]); b.box("steel", [0.25, l, 0.3], [x + k, 0, PCB + 10.9]); }
      }
      b.add("steel", b.block([10, 3.6, 3.4], [0, 7.6, PCB], { round: 1.75 }));
      b.box("chip", [8.7, 3.9, 1.4], [0, 0.5, -1.4]); b.box("chip", [8.7, 3.9, 1.4], [-13, 0.5, -1.4]); b.box("chip", [5, 3.9, 1.4], [12, 0.5, -1.4]);
      b.sideHeader(["VCC", "TRIG", "ECHO", "GND"], [0, -9], [0, -1]);
    },
  },
  light: {
    sure: "drawing", src: [["KiCad footprint R_LDR_5.1x4.3mm_P3.4mm (5.1 × 4.3 mm, legs 3.4 mm apart)", "https://gitlab.com/kicad/libraries/kicad-footprints/-/tree/master/OptoDevice.pretty"]],
    build(b) {
      const cut = b.r.drawCircle(2.55).intersect(b.r.drawRoundedRectangle(6, 4.3));
      b.add("ceramic", b.flat(cut, 0, 2));
      for (let i = -2; i <= 2; i++) b.box("lampRed", [3.4 - Math.abs(i) * 0.5, 0.28, 0.06], [0, i * 0.72, 2]);
      for (const x of [-1.7, 1.7]) b.cyl("steel", 0.5, 0.08, [x, 0, 2]);
      for (const [n, x] of [["leg 1", -1.7], ["leg 2", 1.7]]) { b.cyl("steel", 0.25, 12, [x, 0, -12]); b.pin(n, [x, 0, -12], [0, 0, -1], "leg", [x, 0, 0]); }
    },
  },
  temp: {
    sure: "listed", src: [["ProtoSupplies, DHT22 module (37 × 16 mm)", "https://protosupplies.com/product/dht22-humidity-and-temp-sensor-module/"], ["KiCad footprint ASAIR_AM2302 (sensor 15.1 × 25.1 × 7.7 mm)", "https://gitlab.com/kicad/libraries/kicad-footprints/-/tree/master/Sensor.pretty"]],
    varies: "Go by the marks on the board: + (VCC), OUT (data), − (GND). The order changes between makers.",
    build(b) {
      b.board({ w: 37, h: 16, mat: "pcbBlack", mount: [[-10.4, 5.6, 2.2], [-10.4, -5.6, 2.2]] });
      let shell = b.block([25.1, 15.1, 7.7], [5.6, 0, PCB], { round: 0.6 });
      for (let i = 0; i < 6; i++) for (const y of [-3.2, 3.2]) shell = shell.cut(b.block([1.4, 4.6, 1.2], [-1.6 + i * 2.7, y, PCB + 6.7]));
      b.add("plasticWhite", shell);
      b.smd([-9.4, 0], { turn: 90 });
      b.header(["GND", "DATA", "VCC"], [-16.4, 0], { along: "y" });
    },
  },
  soil: {
    sure: "listed", src: [["DFRobot SEN0193 (98 × 23 mm), as quoted by Tinkered", "https://tinkered.ai/components/capacitive-soil-moisture-v12"]],
    varies: "Only the blade below the white line goes in the soil. Keep the parts at the top dry.",
    build(b) {
      let d = b.r.draw([-49, 0]).lineTo([-42, 7]).lineTo([-38, 11.5]).lineTo([49, 11.5]).lineTo([49, -11.5]).lineTo([-38, -11.5]).lineTo([-42, -7]).close();
      b.board({ mat: "pcbBlack", shape: d, mount: [[42, 8, 3], [42, -8, 3]] });
      b.box("copper", [66, 16, 0.05], [-7, 0, PCB], { round: 2 });
      b.box("mark", [0.5, 23, 0.05], [27.4, 0, PCB]);
      b.chip([4.9, 3.9, 1.4], [33.4, 3], { legs: 4 }); b.chip([2.9, 1.6, 1.1], [33.4, -5], { legs: 3 });
      b.box("plasticWhite", [6, 9.8, 5.6], [45, 0, PCB], { round: 0.3 });
      for (const [n, y] of [["GND", 2], ["VCC", 0], ["AO", -2]]) { b.box("gold", [3.4, 0.5, 0.5], [48.2, y, PCB + 2.6]); b.pin(n, [49.6, y, PCB + 2.85], [1, 0, 0], "pin", [45, y, PCB + 5.6]); }
    },
  },
  motion6: {
    sure: "listed", src: [["ProtoSupplies, GY-521 (21 × 16 mm)", "https://protosupplies.com/product/mpu-6050-gy-521-3-axis-accel-gryo-sensor-module/"], WOKWI],
    build(b) {
      b.board({ w: 21, h: 16, mat: "pcbBlue", mount: [[-8, 5.6, 3], [8, 5.6, 3]] });
      b.chip([4, 4, 0.9], [0, 0.6]); b.chip([2.9, 1.6, 1.1], [-6.4, -1.4], { legs: 3 });
      for (const p of [[4.6, 0], [4.6, 2.4], [6.6, 0], [-3.8, 2.6]]) b.smd(p, { turn: 90 });
      b.box("lampGreen", [1.6, 0.8, 0.6], [-6.4, 1.6, PCB]);
      b.header(["VCC", "GND", "SCL", "SDA", "XDA", "XCL", "AD0", "INT"], [0, -6.5]);
    },
  },
  reed: {
    sure: "typical", src: [["MC-38 door contact (27 × 14 × 8 mm), two-wire", ""]],
    build(b) {
      let s = b.block([27, 14, 8], [0, 0, 0], { round: 1.5 });
      for (const x of [-9.5, 9.5]) s = s.cut(b.rod(1.75, 12, [x, 0, -1])).cut(b.rod(3, 4, [x, 0, 6]));
      b.add("plasticWhite", s);
      b.add("magnetBox", b.block([27, 14, 8], [0, 20, 0], { round: 1.5 }));
      for (const [n, y] of [["1", 1.6], ["2", -1.6]]) { b.cyl("wireWhite", 0.7, 12, [13, y, 3], [1, 0, 0]); b.cyl("steel", 0.35, 4, [25, y, 3], [1, 0, 0]); b.pin(n, [29, y, 3], [1, 0, 0], "lead"); }
    },
  },
  servo: {
    sure: "listed", src: [["ProtoSupplies, SG90 (23 × 12 mm body, 32 mm over the ears, 32 mm tall with the shaft)", "https://protosupplies.com/product/servo-motor-micro-sg90/"]],
    build(b) {
      b.box("servoBlue", [22.8, 12.2, 22.7], [0, 0, 0], { round: 0.6 });
      b.board({ mat: "servoBlue", w: 32.2, h: 12.2, round: 0.6, t: 2.5, mount: [] });
      b.solids.pop();
      let ears = b.block([32.2, 12.2, 2.5], [0, 0, 15.9], { round: 0.6 }).cut(b.block([22.7, 12.1, 4], [0, 0, 15]));
      for (const x of [-13.9, 13.9]) { ears = ears.cut(b.rod(1, 5, [x, 0, 15])); ears = ears.cut(b.block([3.2, 1.3, 5], [x * 1.13, 0, 15])); b.holes.push([x, 0, 2]); }
      b.add("servoBlue", ears);
      b.cyl("servoBlue", 5.9, 4, [5.4, 0, 22.7]); b.cyl("servoBlue", 2.8, 4, [-0.9, 0, 22.7]);
      b.cyl("plasticWhite", 2.3, 3, [5.4, 0, 26.7]);
      // the arm: modelled apart, so the hologram can turn it about the shaft
      const arm = b.r.drawCircle(3.4).fuse(b.r.draw([0, 2.6]).lineTo([-15, 1.8]).lineTo([-15, -1.8]).lineTo([0, -2.6]).close()).fuse(b.r.drawCircle(1.8).translate(-15, 0));
      b.add("arm", b.flat(arm, 28.4, 1.6).translate(5.4, 0, 0));
      // three wires to a plug
      [["GND", "wireBrown", -PITCH], ["VCC", "wireRed", 0], ["SIG", "wireOrange", PITCH]].forEach(([n, mat, y]) => {
        b.cyl(mat, 0.6, 16, [-27.4, y * 0.5, 4], [1, 0, 0]);
        b.pin(n, [-41.4, y, 4], [-1, 0, 0], "plug", [-34, y, 5.4]);
      });
      b.box("plastic", [14, 7.7, 2.6], [-34.4, 0, 2.7]);
      return { spin: { mat: "arm", at: [5.4, 0, 28.4] }, body: [32.2, 12.2, 31.4] };
    },
  },
  vibe: {
    sure: "typical", src: [["Vibration motor module with its own transistor", ""]],
    varies: "Go by the names printed on the board: IN, VCC, GND.",
    build(b) {
      b.board({ w: 25, h: 20, mat: "pcbBlue", mount: [[9.5, 7, 2.5], [9.5, -7, 2.5]] });
      b.add("steel", b.rod(5, 2.7, [2.5, 0, PCB])); b.cyl("shine", 4, 0.1, [2.5, 0, PCB + 2.7]);
      b.chip([2.9, 1.6, 1.1], [-6, 4], { legs: 3 }); b.smd([-6, -4]); b.smd([-6, 0]);
      b.header(["GND", "VCC", "IN"], [-10.9, 0], { along: "y" });
    },
  },
  pump: {
    sure: "typical", src: [["Mini submersible pump, 3 to 5 V (45 × 24 mm), with a small MOSFET switch board", ""]],
    varies: "Go by the names printed on the switch board: SIG, VCC, GND.",
    build(b) {
      b.cyl("plasticWhite", 12, 30, [-22, 0, 12], [1, 0, 0]);
      b.add("plasticWhite", b.block([13, 20, 16], [14.4, 0, 4], { round: 3 }));
      b.add("plasticWhite", b.tube(3.75, 2.5, 12, [14.4, 0, 20]));
      for (let i = 0; i < 5; i++) b.box("plastic", [0.3, 1.4, 9], [20.9, -6 + i * 3, 7.6]);
      // the switch board stands beside it
      const y = -26;
      b.add("pcbBlack", b.block([33, 16, PCB], [0, y, 0], { round: 0.6 }));
      b.chip([6.5, 6.1, 2.2], [3, y]); b.box("ceramic", [4, 3, 1.4], [-4.5, y + 3, PCB]);
      b.box("lampBlue", [8, 10.2, 8.5], [12, y, PCB]); for (const k of [-2.5, 2.5]) b.cyl("steel", 1.7, 0.3, [12, y + k, PCB + 8.5]);
      b.header(["GND", "VCC", "SIG"], [-14.6, y], { along: "y" });
      for (const [mat, k] of [["wireRed", 2.5], ["wireBlack", -2.5]]) b.cyl(mat, 0.7, 12, [12, y + k + 5, PCB + 3], [0, 1, 0]);
    },
  },
  relay: {
    sure: "typical", src: [["LCSC, SRD-05VDC-SL-C relay (19.2 × 15.6 × 15.8 mm) on the usual 50 × 26 mm board", "https://www.lcsc.com/product-detail/C35449.html"]],
    varies: "Go by the names printed beside the pins: VCC, GND, IN. Some boards are ‘low level trigger’, some ‘high’.",
    build(b) {
      b.board({ w: 50, h: 26, mat: "pcbBlue", mount: corners(22.2, 10.2, 3) });
      b.box("lampBlue", [19.2, 15.6, 15.8], [4, 0, PCB], { round: 0.4 });
      b.add("lampBlue", b.block([7.6, 15.2, 10], [18.6, 0, PCB]).cut(b.block([3, 13.6, 5], [21.4, 0, PCB + 1.6])));
      for (const y of [-5, 0, 5]) b.cyl("steel", 1.9, 0.3, [18.6, y, PCB + 10]);
      b.box("chip", [6.4, 4.6, 3.5], [-10.4, 5.4, PCB]); b.chip([2.9, 1.6, 1.1], [-10.4, -2], { legs: 3 });
      b.box("lampRed", [2, 1.2, 0.8], [-14.4, -8, PCB]); b.box("lampGreen", [2, 1.2, 0.8], [-10.4, -8, PCB]);
      b.sideHeader(["IN", "GND", "VCC"], [-19.5, 0], [-1, 0]);
    },
  },
  oled: {
    sure: "listed", src: [["0.96 in OLED module sheet (27.3 × 27.3 mm, lit area 21.74 × 10.86 mm)", "https://electronics-lab.com/wp-content/uploads/2025/01/0.96_OLED_diplay.pdf"]],
    varies: "Some screens have GND first, some VCC first. A swap destroys the screen, so read the names before you plug it in.",
    build(b) {
      b.board({ w: 27.3, h: 27.3, t: 1.2, mat: "pcbBlue", mount: corners(11.75, 11.75, 2) });
      b.box("glass", [26.7, 19.3, 1.4], [0, 0.6, 1.2], { round: 0.2 });
      b.box("screen", [21.74, 10.86, 0.05], [0, 2.2, 2.6]);
      b.box("chip", [8, 1.2, 0.6], [0, -7.6, 2.62]);
      for (const p of [[-6, 4], [0, 4], [6, 4]]) b.box("ceramic", [1.6, 0.8, 0.6], [...p, -0.6]);
      b.header(["GND", "VCC", "SCL", "SDA"], [0, 12]);
    },
  },

  // --- things on the desk, not in the catalogue ------------------------------------------------------------------
  resistor: {
    sure: "drawing", src: [["¼ W axial resistor (body 6.3 × 2.5 mm)", ""]],
    build(b) {
      b.add("resistor", b.turned([[0, -3.15], [1.05, -3.15], [1.25, -2.8], [1.25, -1.9], [1, -1.6], [1, 1.6], [1.25, 1.9], [1.25, 2.8], [1.05, 3.15], [0, 3.15]], [0, 0, 0]).rotate(90, [0, 0, 0], [0, 1, 0]));
      [-2.35, -1.05, -0.1, 0.85, 2.35].slice(0, 4).forEach((x, i) => b.add(`band${i}`, b.r.makeCylinder(i === 0 || i === 3 ? 1.28 : 1.03, 0.55, [(i === 3 ? 2.35 : x) - 0.27, 0, 0], [1, 0, 0])));
    },
  },
  capacitor: {
    sure: "typical", src: [["470 µF 10 V electrolytic (8 × 11.5 mm, legs 3.5 mm apart)", ""]],
    build(b) {
      b.can(4, 11.5, [0, 0], { z: 0 });
      b.box("mark", [0.15, 2.2, 9], [3.98, 0, 1]);
    },
  },
};

function batteryBox(b, w, h, d, cells) {
  b.add("plastic", b.block([w, h, d], [0, 0, 0], { round: 3 }).cut(b.block([w - 3, h - 3, d - 3], [0, 0, 1.5], { round: 2 })));
  const pitch = (h - 4) / cells;
  for (let i = 0; i < cells; i++) {
    const y = -h / 2 + 2 + pitch * (i + 0.5), z = d / 2, s = i % 2 ? -1 : 1;
    b.cyl("cell", 7.05, 48.5, [-s * 24.6 - 4, y, z], [s, 0, 0]);
    b.cyl("steel", 2.75, 1.4, [s * 23.9 - 4, y, z], [s, 0, 0]);
  }
  // the switch and the two leads
  b.box("plastic", [3, 5, 1], [w / 2 - 6, h / 2 - 9, d]);
  b.cyl("wireRed", 0.7, 14, [w / 2, 3, 4], [1, 0, 0]); b.cyl("wireBlack", 0.7, 14, [w / 2, -3, 4], [1, 0, 0]);
  for (const [n, y] of [["+", 3], ["−", -3]]) { b.cyl("steel", 0.35, 4, [w / 2 + 14, y, 4], [1, 0, 0]); b.pin(n, [w / 2 + 18, y, 4], [1, 0, 0], "lead"); }
  return { body: [w, h, d] };
}
