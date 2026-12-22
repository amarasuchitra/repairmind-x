// Laptop access: the page sends the action and its arguments apart, and the web server passes on who is asking.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { argMap } from "../src/workspace/tools.ts";

test("the dev server tells the API which device a request came from", async () => {
  const cfg = readFileSync(new URL("../vite.config.ts", import.meta.url), "utf8");
  assert.match(cfg, /xfwd: true/); // without it, a phone on the Wi-Fi would look like the laptop itself
});

test("the approval id never reaches the assistant", () => {
  const src = readFileSync(new URL("../src/workspace/Workspace.tsx", import.meta.url), "utf8");
  const body = src.slice(src.indexOf('case "use_laptop"'), src.indexOf("default:", src.indexOf('case "use_laptop"')));
  assert.match(body, /return r\.data\.text;/);
  assert.doesNotMatch(body, /ask\.id|laptop\/answer|laptop\/switch|JSON\.stringify/);
  assert.deepEqual(argMap([{ key: "action", value: " git_status " }]), { action: "git_status" });
});
