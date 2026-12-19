// Development only. Run with node --test and luau-web 1.5.1 available.
import { readFileSync } from "node:fs";
import test from "node:test";
import { LuauState } from "luau-web";

test("IPC never assigns a new session to an old message ID", async t => {
  const vm = await LuauState.createAsync();
  t.after(() => vm.destroy());
  const service = readFileSync(new URL("../service.luau", import.meta.url), "utf8");
  const source = `
local queued, failed
local function noop() end
local function yes() return true end
local noctalia = {
  string = { trim = tostring }, tr = tostring, commandExists = yes,
  getConfig = function(key) if key == "show_trash" then return true end end,
  json = { decode = function(x) return x end, encode = function(x) queued = x return "{}" end },
  notifyError = function() failed = true end,
  getenv = noop, expandPath = tostring, pluginDir = noop, fileExists = noop,
  fileInfo = noop, readFile = noop, mkdirAll = noop, state = {watch = noop, set = noop},
  writeFile = yes, renameFile = yes,
}
${service}
assert(BRIDGE_DIR:match("/thunderbird%-companion/v2$"))
state.session = "current"
state.status = "online"
state.messages = {{id = 22, accountId = "A", folderPath = "/Inbox", headerMessageId = "H"}}
for _, op in ipairs({"archive", "trash", "mark_read", "mark_all_read", "reply", "open_message"}) do
  local command = {op = op}
  if op ~= "mark_all_read" then command.id = 22 end
  queued, failed = nil, false
  onIpc("cmd", table.clone(command))
  assert(failed and not queued)
  failed = false
  command.session = "old"
  onIpc("cmd", table.clone(command))
  assert(failed and not queued)
  failed = false
  command.session = state.session
  onIpc("cmd", command)
  assert(not failed and queued.op == op and queued.session == "current" and queued.queuedAt)
end
`;
  await vm.loadstring(source, "ipc", true)();
});
