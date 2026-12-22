/**
 * General shapes of common devices, so a repair has a hologram the moment the device is known, before (or without)
 * an AI-made model. They show how such a device usually goes together; the view always says so.
 * About two units across, y up, standing on y = 0.
 */
import type { HoloModel, HoloPart, Shape, Vec } from "./scene.ts";

const P = (name: string, label: string, shape: Shape, size: number[], position: Vec, out: Vec, aliases: string[] = [], rotation: Vec = [0, 0, 0], more: Pick<HoloPart, "look" | "copies"> = {}): HoloPart =>
  ({ name, label, shape, size, position, rotation, out, aliases, ...more });
const FLAT: Vec = [Math.PI / 2, 0, 0];
const SIDE: Vec = [0, 0, Math.PI / 2];

const turntable = [
  P("plinth", "Plinth", "box", [2.4, 0.28, 1.8], [0, 0.14, 0], [0, -0.6, 0], ["base", "body", "case"]),
  P("motor", "Motor", "cylinder", [0.3, 0.3, 0.24], [-0.85, 0.34, -0.5], [-0.7, 0.4, 0]),
  P("motor_pulley", "Motor pulley", "cylinder", [0.12, 0.12, 0.14], [-0.85, 0.52, -0.5], [0, 0.6, 0], ["pulley"]),
  P("bearing", "Spindle bearing", "cylinder", [0.12, 0.12, 0.3], [-0.2, 0.4, 0], [0, 0.5, 0], ["spindle", "centre pin"]),
  P("sub_platter", "Sub-platter", "cylinder", [0.8, 0.8, 0.08], [-0.2, 0.42, 0], [0, 0.45, 0], ["inner platter", "subplatter"]),
  P("belt", "Drive belt", "torus", [1.0, 0.02], [-0.3, 0.44, -0.08], [0, 0.7, 0], ["belt", "rubber belt"], FLAT),
  P("platter", "Platter", "cylinder", [1.6, 1.6, 0.1], [-0.2, 0.56, 0], [0, 1.0, 0], ["turntable plate"]),
  P("mat", "Mat", "cylinder", [1.54, 1.54, 0.03], [-0.2, 0.63, 0], [0, 1.45, 0], ["slipmat", "slip mat"]),
  P("tonearm", "Tonearm", "box", [0.05, 0.05, 1.15], [0.85, 0.72, 0.05], [0.6, 0.4, 0], ["arm", "tone arm"]),
  P("stylus", "Cartridge and stylus", "box", [0.1, 0.1, 0.16], [0.85, 0.68, 0.66], [0.3, 0.2, 0.5], ["stylus", "needle", "cartridge", "headshell"]),
  P("power_plug", "Power cable", "box", [0.16, 0.12, 0.3], [0.8, 0.16, -1.05], [0, 0, -0.7], ["plug", "power cord", "mains lead", "wall", "power supply"]),
];
const fan = [
  P("base", "Base", "cylinder", [1.2, 1.2, 0.12], [0, 0.06, 0], [0, -0.5, 0], ["foot"]),
  P("stand", "Stand", "cylinder", [0.12, 0.12, 1.1], [0, 0.65, 0], [0, -0.2, 0], ["pole", "neck"]),
  P("motor", "Motor housing", "cylinder", [0.42, 0.42, 0.5], [0, 1.4, -0.25], [0, 0, -0.8], ["motor"], FLAT),
  P("shaft", "Shaft", "cylinder", [0.06, 0.06, 0.4], [0, 1.4, 0.15], [0, 0, 0.3], ["motor shaft", "axle"], FLAT),
  P("rear_guard", "Rear guard", "torus", [1.4, 0.03], [0, 1.4, 0.08], [0, 0, 0.4], ["back grille", "rear grille"]),
  P("blade", "Blade", "cylinder", [1.15, 1.15, 0.05], [0, 1.4, 0.24], [0, 0, 1.0], ["blades", "impeller"], FLAT),
  P("blade_cap", "Blade cap", "cylinder", [0.14, 0.14, 0.12], [0, 1.4, 0.34], [0, 0, 1.5], ["cap", "spinner nut", "centre nut"], FLAT),
  P("front_guard", "Front guard", "torus", [1.42, 0.03], [0, 1.4, 0.44], [0, 0, 1.9], ["front grille", "grille", "guard", "cage"]),
  P("guard_clips", "Guard clips", "box", [0.14, 0.1, 0.14], [0, 0.68, 0.3], [0, -0.3, 0.6], ["clip", "guard screw"], [0, 0, 0], { copies: [[0, 0, 0], [0, 1.42, 0], [0.71, 0.71, 0], [-0.71, 0.71, 0]] }),
  P("capacitor", "Capacitor", "box", [0.18, 0.12, 0.1], [0.3, 1.25, -0.3], [0.7, 0, 0], ["start capacitor", "run capacitor"]),
  P("power_plug", "Power cable", "box", [0.16, 0.12, 0.3], [0, 0.08, -0.75], [0, 0, -0.7], ["plug", "power cord", "mains lead", "wall"]),
];
const laptop = [
  P("screen", "Screen", "box", [2.2, 1.4, 0.06], [0, 0.95, -0.78], [0, 0.6, -0.4], ["display", "lid", "lcd"], [-0.22, 0, 0]),
  P("keyboard", "Keyboard", "box", [2.0, 0.05, 0.8], [0, 0.26, -0.2], [0, 0.9, 0], ["keys", "top case"]),
  P("trackpad", "Trackpad", "box", [0.7, 0.04, 0.4], [0, 0.26, 0.48], [0, 0.7, 0.2], ["touchpad"]),
  P("motherboard", "Motherboard", "box", [1.5, 0.05, 0.6], [-0.2, 0.17, -0.35], [0, 0.45, 0], ["mainboard", "logic board", "circuit board"]),
  P("fan", "Cooling fan", "cylinder", [0.42, 0.42, 0.08], [0.75, 0.16, -0.35], [0.7, 0, 0], ["fan"]),
  P("heatsink", "Heatsink", "box", [0.8, 0.05, 0.14], [0.2, 0.2, -0.5], [0.4, 0.5, -0.4], ["heat pipe", "cooler"]),
  P("memory", "Memory", "box", [0.6, 0.04, 0.24], [-0.4, 0.12, -0.1], [-0.3, -0.5, 0], ["ram", "memory module"]),
  P("storage", "Drive", "box", [0.55, 0.04, 0.2], [-0.75, 0.12, 0.15], [-0.8, -0.3, 0], ["ssd", "hard drive", "hard disk", "storage"]),
  P("battery", "Battery", "box", [1.7, 0.08, 0.5], [0, 0.12, 0.45], [0, -0.55, 0.5], ["battery pack"]),
  P("bottom_cover", "Bottom cover", "box", [2.2, 0.05, 1.5], [0, 0.04, 0], [0, -0.9, 0], ["back cover", "base cover", "lower case", "bottom case", "bottom panel"]),
  P("screws", "Screws", "cylinder", [0.09, 0.09, 0.16], [0, 0.02, 0], [0, -1.25, 0], ["screw"], [Math.PI, 0, 0], { copies: [[1, 0, 0.66], [-1, 0, 0.66], [1, 0, -0.66], [-1, 0, -0.66], [0, 0, 0.66], [0, 0, -0.66]] }),
  P("power_plug", "Charger", "box", [0.2, 0.08, 0.14], [-1.25, 0.14, -0.4], [-0.7, 0, 0], ["power adapter", "charger cable", "plug", "power cable", "wall"]),
];
const phone = [
  P("back_glass", "Back cover", "box", [1.0, 2.0, 0.05], [0, 1.05, -0.12], [0, 0, -1.3], ["back panel", "rear glass", "rear cover", "back"]),
  P("frame", "Frame", "box", [1.04, 2.04, 0.1], [0, 1.05, -0.03], [0, 0, 0], ["chassis", "housing"]),
  P("battery", "Battery", "box", [0.5, 1.0, 0.06], [-0.15, 0.95, -0.05], [-0.2, 0, -0.75], []),
  P("board", "Main board", "box", [0.85, 0.42, 0.05], [0, 1.75, -0.05], [0, 0.3, -0.7], ["logic board", "motherboard", "circuit board"]),
  P("camera", "Camera", "cylinder", [0.2, 0.2, 0.08], [0.32, 1.85, -0.1], [0.5, 0.3, -0.8], ["camera module"], FLAT),
  P("charge_port", "Charging port", "box", [0.26, 0.1, 0.06], [0, 0.08, -0.04], [0, -0.6, -0.3], ["usb port", "charge port", "port", "connector", "dock connector"]),
  P("speaker", "Speaker", "box", [0.3, 0.12, 0.06], [0.3, 0.2, -0.05], [0.6, -0.2, -0.4], ["loudspeaker"]),
  P("screen", "Screen", "box", [1.0, 2.0, 0.04], [0, 1.05, 0.05], [0, 0, 1.2], ["display", "glass", "front glass"]),
  P("screws", "Screws", "cylinder", [0.05, 0.05, 0.12], [0, 0.04, 0], [0, -0.45, 0], ["screw"], [Math.PI, 0, 0], { copies: [[-0.2, 0, 0], [0.2, 0, 0]] }),
];
const board = [
  P("board", "Circuit board", "box", [2.2, 0.06, 1.5], [0, 0.3, 0], [0, 0, 0], ["pcb", "main board", "motherboard"]),
  P("chip", "Main chip", "box", [0.5, 0.08, 0.5], [0, 0.37, 0], [0, 0.8, 0], ["ic", "processor", "microcontroller"]),
  P("capacitor", "Capacitor", "cylinder", [0.2, 0.2, 0.36], [0.75, 0.5, -0.4], [0, 0.8, 0], ["cap", "electrolytic"]),
  P("resistor", "Resistor", "cylinder", [0.07, 0.07, 0.2], [0.5, 0.38, 0.35], [0, 0.6, 0.2], [], SIDE),
  P("fuse", "Fuse", "cylinder", [0.1, 0.1, 0.34], [0.85, 0.4, 0.2], [0.4, 0.6, 0], [], SIDE),
  P("regulator", "Voltage regulator", "box", [0.24, 0.1, 0.24], [-0.7, 0.38, -0.4], [-0.2, 0.7, 0], ["regulator", "transistor"]),
  P("connector", "Connector", "box", [0.34, 0.2, 0.3], [-1.0, 0.42, 0.3], [-0.7, 0.2, 0], ["usb port", "power jack", "socket", "header"]),
  P("power_plug", "Power cable", "box", [0.3, 0.12, 0.16], [-1.4, 0.42, 0.3], [-0.7, 0, 0], ["plug", "power lead", "wall", "battery"]),
];
const washer = [
  P("cabinet", "Cabinet", "box", [1.6, 2.1, 1.4], [0, 1.05, 0], [0, 0, 0], ["body", "case"], [0, 0, 0], { look: "panel" }),
  P("top_panel", "Top panel", "box", [1.64, 0.07, 1.44], [0, 2.14, 0], [0, 0.7, 0], ["lid", "top cover"]),
  P("control_panel", "Control panel", "box", [1.4, 0.26, 0.08], [0, 1.88, 0.73], [0, 0.3, 0.7], ["controls", "display"]),
  P("door", "Door", "torus", [0.95, 0.06], [0, 1.05, 0.74], [0, 0, 0.9], ["door glass"]),
  P("door_seal", "Door seal", "torus", [0.8, 0.04], [0, 1.05, 0.66], [0, 0, 0.5], ["gasket", "seal", "rubber seal"]),
  P("drum", "Drum", "cylinder", [1.1, 1.1, 0.9], [0, 1.05, 0.05], [0, 0, 0], ["tub"], FLAT),
  P("belt", "Drive belt", "torus", [0.9, 0.02], [0, 0.95, -0.55], [0, 0, -0.7], ["belt"]),
  P("motor", "Motor", "cylinder", [0.34, 0.34, 0.4], [0.35, 0.3, -0.25], [0.9, 0, -0.3], [], FLAT),
  P("pump", "Drain pump", "cylinder", [0.24, 0.24, 0.26], [-0.4, 0.2, 0.3], [-0.9, 0, 0.2], ["pump"], FLAT),
  P("filter", "Pump filter", "cylinder", [0.18, 0.18, 0.14], [-0.5, 0.2, 0.72], [0, 0, 0.6], ["drain filter", "filter cap", "filter"], FLAT),
  P("back_panel", "Back panel", "box", [1.4, 1.7, 0.05], [0, 1.0, -0.73], [0, 0, -1.0], ["rear panel", "back cover"]),
  P("power_plug", "Power cable", "box", [0.16, 0.12, 0.3], [0.6, 0.2, -0.95], [0.2, 0, -0.7], ["plug", "power cord", "mains lead", "wall"]),
];
// upright, facing the front; its parts come off sideways, one after another
const wheel = [
  P("tyre", "Tyre", "torus", [1.9, 0.09], [0, 1.02, 0], [0, 0, 1.5], ["tire", "tyre bead", "tire bead", "bead", "outer tyre", "sidewall"], [0, 0, 0], { look: "tyre" }),
  P("inner_tube", "Inner tube", "torus", [1.8, 0.05], [0, 1.02, 0], [0, 0, 0.75], ["tube", "bladder"], [0, 0, 0], { look: "ring" }),
  P("rim", "Rim", "torus", [1.68, 0.05], [0, 1.02, 0], [0, 0, 0], ["wheel rim", "wheel"], [0, 0, 0], { look: "ring" }),
  P("rim_tape", "Rim tape", "torus", [1.74, 0.012], [0, 1.02, 0], [0, 0, 0.35], ["rim strip"], [0, 0, 0], { look: "ring" }),
  P("spokes", "Spokes", "cylinder", [1.62, 1.62, 0.2], [0, 1.02, 0], [0, 0, 0], ["spoke"], FLAT, { look: "spokes" }),
  P("hub", "Hub", "cylinder", [0.16, 0.16, 0.3], [0, 1.02, 0], [0, 0, 0], [], FLAT),
  P("axle", "Axle", "cylinder", [0.05, 0.05, 0.6], [0, 1.02, 0], [0, 0, -0.9], ["quick release", "skewer", "quick release lever"], FLAT, { look: "can" }),
  P("axle_nuts", "Axle nuts", "cylinder", [0.11, 0.11, 0.06], [0, 1.02, 0.27], [0, 0, 1.9], ["axle nut", "wheel nut", "nut"], FLAT, { look: "gear" }),
  P("valve", "Valve", "cylinder", [0.035, 0.035, 0.24], [0, 0.29, 0], [0, 0, 0.75], ["valve stem", "stem"], [0, 0, 0], { look: "can" }),
  P("valve_cap", "Valve cap", "cylinder", [0.055, 0.055, 0.07], [0, 0.43, 0], [0, 0.35, 0.2], ["dust cap"], [0, 0, 0], { look: "knob" }),
  P("tyre_levers", "Tyre levers", "box", [0.07, 0.42, 0.03], [0.5, 1.8, 0.12], [0.4, 0.3, 0.5], ["tyre lever", "tire lever", "lever"], [0.5, 0, -0.5], { look: "panel" }),
];
const generic = [
  P("front_cover", "Front cover", "box", [1.8, 1.2, 0.08], [0, 0.7, 0.42], [0, 0, 0.9], ["front panel", "front", "cover", "lid"]),
  P("body", "Body", "box", [1.8, 1.2, 0.7], [0, 0.7, 0], [0, 0, 0], ["case", "housing", "casing", "device", "unit"]),
  P("switch", "Switch", "box", [0.2, 0.12, 0.1], [0.55, 1.1, 0.5], [0.2, 0.3, 0.6], ["power button", "button", "power switch"]),
  P("board", "Circuit board", "box", [1.2, 0.7, 0.05], [-0.1, 0.75, 0.1], [-0.2, 0.9, 0.1], ["pcb", "control board", "main board"]),
  P("motor", "Moving part", "cylinder", [0.36, 0.36, 0.3], [0.5, 0.42, 0], [0.9, 0, 0], ["motor", "pump", "fan", "mechanism"], FLAT),
  P("fuse", "Fuse", "cylinder", [0.07, 0.07, 0.24], [-0.6, 0.42, 0.15], [-0.7, 0, 0.3], [], SIDE),
  P("battery", "Battery", "box", [0.6, 0.24, 0.2], [-0.35, 0.28, -0.2], [0, -0.6, -0.3], ["batteries", "cell"]),
  P("back_cover", "Back cover", "box", [1.8, 1.2, 0.08], [0, 0.7, -0.42], [0, 0, -0.9], ["rear cover", "back panel", "rear panel"]),
  P("screws", "Screws", "cylinder", [0.09, 0.09, 0.18], [0, 0.7, -0.48], [0, 0, -1.25], ["screw"], [-Math.PI / 2, 0, 0], { copies: [[-0.8, 0, -0.5], [0.8, 0, -0.5], [-0.8, 0, 0.5], [0.8, 0, 0.5]] }),
  P("power_plug", "Power cable", "box", [0.16, 0.12, 0.3], [0, 0.2, -0.62], [0, -0.2, -1.3], ["plug", "power cord", "mains lead", "wall", "power supply", "charger"]),
];

const FAMILIES: [string, RegExp, HoloPart[]][] = [
  ["laptop", /\b(laptop|notebook|macbook|chromebook|thinkpad)\b/, laptop],
  ["record player", /\b(turntable|record player|vinyl)\b/, turntable],
  ["washing machine", /\b(washing machine|washer|dryer|dishwasher)\b/, washer],
  ["phone", /\b(phone|smartphone|iphone|mobile phone|tablet|ipad)\b/, phone],
  ["circuit board", /\b(circuit board|pcb|motherboard|arduino|esp32|raspberry pi|breadboard)\b/, board],
  ["bicycle wheel", /^(?!.*\b(motor|engine|steering|exercise)\b).*\b(bicycle|bike|cycle|tyre|tire|inner tube|tube|puncture|wheel)s?\b/, wheel],
  ["fan", /\b(desk|table|ceiling|pedestal|stand|standing|wall|exhaust|tower)?\s*fan\b(?! (heater|oven))/, fan],
];

/** The closest general shape for a device, always one: an unknown device gets a plain box with the usual insides. */
export function generalModel(device: string): HoloModel & { family: string } {
  const d = device.toLowerCase();
  const hit = FAMILIES.find(([, re]) => re.test(d));
  return { name: device, source: "general", family: hit ? hit[0] : "", parts: hit ? hit[2] : generic };
}

/** Shown on the repair screen before a call, marked as an example. */
export const EXAMPLE = {
  device: "Record player",
  title: "Record player: worn drive belt",
  steps: [
    { id: "e1", text: "Switch it off and unplug the power cable from the wall." },
    { id: "e2", text: "Take the mat off, then lift the platter straight up." },
    { id: "e3", text: "Remove the old drive belt." },
    { id: "e4", text: "Loop the new belt round the sub-platter, then pull it over the motor pulley." },
    { id: "e5", text: "Refit the platter, then put the mat back." },
  ],
};
