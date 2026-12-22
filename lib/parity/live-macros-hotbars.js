// Live Macros, 24-Slot Toolbar, Pet Toolbar & Slash Parser runtime.
// Wired directly to lib/parity/controller-messages.js (CM_commandQueueEnqueue,
// encodeObjControllerMessage) and lib/parity/ui-mediators.js (ToolbarSlotModel).
// Pure ESM, zero DOM globals, zero external dependencies, deterministic.

import { opcode } from '../login.js';
import {
  CM_CODES,
  CM_FLAGS,
  encodeObjControllerMessage,
} from './controller-messages.js';
import {
  HudCooldownTracker,
  ToolbarSlotModel,
  SWG_TOOLBAR_LIMITS,
} from './ui-mediators.js';

export const TOOLBAR_SLOT_COUNT = 24;
export const MAX_MACRO_DEPTH = 8;

const TOOLBAR_ROW_SIZE = 12;
const PET_TOOLBAR_SLOT_COUNT = 9;
const DEFAULT_MAX_STEPS = 128;
const MAX_ALLOWED_STEPS = 1024;
const DEFAULT_MAX_MACROS = 64;
const DEFAULT_MAX_SCRIPT_LENGTH = 4096;
const DEFAULT_MAX_HISTORY = 32;
const MAX_PAUSE_SECONDS = 600;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const SAFE_MACRO_NAME_RE = /^[a-z0-9_.-]{1,64}$/i;
const SAFE_COMMAND_RE = /^[a-z0-9_]{1,64}$/i;
const SAFE_ACTION_ID_RE = /^[a-z0-9_.:-]{1,64}$/i;
const SAFE_KEY_RE = /^[a-z0-9_-]{1,64}$/i;
const DECIMAL_ID_RE = /^-?\d{1,20}$/;
const CONTROL_CHAR_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;

function clampInt(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(Math.trunc(value), max));
}

function isForbiddenKey(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return FORBIDDEN_KEYS.has(value) || FORBIDDEN_KEYS.has(trimmed) || FORBIDDEN_KEYS.has(trimmed.toLowerCase());
}

function isSafeMacroName(name) {
  if (typeof name !== 'string') return false;
  if (isForbiddenKey(name)) return false;
  return SAFE_MACRO_NAME_RE.test(name);
}

function sanitizeLineText(input, maxLength = DEFAULT_MAX_SCRIPT_LENGTH) {
  if (typeof input !== 'string') return '';
  const cleaned = input.toWellFormed().replace(CONTROL_CHAR_RE, '');
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

function normalizeTargetId(value, allowZero = true) {
  if (value === undefined || value === null || value === '') {
    return allowZero ? '0' : null;
  }
  if (typeof value === 'bigint') {
    if (value < -9223372036854775808n || value > 9223372036854775807n) return null;
    return value.toString();
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) return null;
    return String(value);
  }
  if (typeof value === 'string' && DECIMAL_ID_RE.test(value.trim())) {
    const trimmed = value.trim();
    const big = BigInt(trimmed);
    if (big < -9223372036854775808n || big > 9223372036854775807n) return null;
    return big.toString();
  }
  return null;
}

function normalizeCommandName(cmd) {
  if (typeof cmd !== 'string') return null;
  const stripped = cmd.trim().replace(/^\/+/, '');
  if (!stripped || isForbiddenKey(stripped) || !SAFE_COMMAND_RE.test(stripped)) return null;
  return stripped;
}

function normalizeParams(params) {
  if (params === undefined || params === null) return '';
  if (typeof params === 'string') return sanitizeLineText(params, 1024);
  if (typeof params === 'number' || typeof params === 'boolean' || typeof params === 'bigint') {
    return String(params);
  }
  return '';
}

function splitMacroStatements(text) {
  const statements = [];
  let current = '';
  let inQuote = null;
  let escaped = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\' && inQuote !== null) {
      current += ch;
      escaped = true;
      continue;
    }
    if (ch === '"' || ch === "'") {
      if (inQuote === ch) inQuote = null;
      else if (inQuote === null) inQuote = ch;
      current += ch;
      continue;
    }
    if ((ch === ';' || ch === '\n' || ch === '\r') && inQuote === null) {
      const trimmed = current.trim();
      if (trimmed) statements.push(trimmed);
      current = '';
      continue;
    }
    current += ch;
  }

  const tail = current.trim();
  if (tail) statements.push(tail);
  return statements;
}

export function parseMacroScript(text) {
  if (typeof text !== 'string') {
    return Object.freeze({
      ok: false,
      error: 'invalid_script',
      steps: Object.freeze([]),
      count: 0,
      warnings: Object.freeze(['Script must be a string']),
    });
  }

  const cleaned = sanitizeLineText(text, DEFAULT_MAX_SCRIPT_LENGTH);
  const rawStatements = splitMacroStatements(cleaned);
  const steps = [];
  const warnings = [];

  for (let i = 0; i < rawStatements.length; i += 1) {
    const raw = rawStatements[i];
    if (!raw || raw.startsWith('#') || raw.startsWith('//')) continue;

    if (!raw.startsWith('/')) {
      steps.push(Object.freeze({
        type: 'say',
        raw,
        command: 'say',
        text: raw,
        params: raw,
      }));
      continue;
    }

    const spaceIdx = raw.search(/\s/);
    const commandToken = (spaceIdx === -1 ? raw.slice(1) : raw.slice(1, spaceIdx)).toLowerCase();
    const rest = spaceIdx === -1 ? '' : raw.slice(spaceIdx + 1).trim();

    if (!commandToken || isForbiddenKey(commandToken) || !SAFE_COMMAND_RE.test(commandToken)) {
      warnings.push(`Invalid command token at statement ${i + 1}: ${commandToken || raw}`);
      steps.push(Object.freeze({
        type: 'invalid',
        raw,
        command: commandToken,
        reason: 'invalid_command',
      }));
      continue;
    }

    if (commandToken === 'pause') {
      const parsed = rest === '' ? NaN : Number(rest);
      let seconds = parsed;
      if (!Number.isFinite(parsed) || parsed < 0) {
        warnings.push(`Invalid pause duration "${rest}", clamped to 0s`);
        seconds = 0;
      } else if (parsed > MAX_PAUSE_SECONDS) {
        warnings.push(`Pause duration ${parsed}s exceeds max ${MAX_PAUSE_SECONDS}s, clamped`);
        seconds = MAX_PAUSE_SECONDS;
      }
      const durationMs = Math.round(seconds * 1000);
      steps.push(Object.freeze({
        type: 'pause',
        raw,
        command: 'pause',
        seconds,
        durationMs,
      }));
      continue;
    }

    if (commandToken === 'ui') {
      const parts = rest ? rest.split(/\s+/) : [];
      const subcommand = (parts[0] ?? '').toLowerCase();
      if (subcommand === 'action') {
        const action = parts[1] ?? '';
        if (!action || isForbiddenKey(action) || !SAFE_ACTION_ID_RE.test(action)) {
          warnings.push(`Invalid /ui action name: ${action}`);
          steps.push(Object.freeze({
            type: 'invalid',
            raw,
            command: 'ui',
            subcommand: 'action',
            reason: 'invalid_ui_action',
          }));
          continue;
        }
        const args = Object.freeze(parts.slice(2));
        steps.push(Object.freeze({
          type: 'uiAction',
          raw,
          command: 'ui',
          subcommand: 'action',
          action,
          args,
        }));
      } else {
        steps.push(Object.freeze({
          type: 'uiAction',
          raw,
          command: 'ui',
          subcommand,
          action: subcommand,
          args: Object.freeze(parts.slice(1)),
        }));
      }
      continue;
    }

    if (commandToken === 'target') {
      const target = rest;
      if (!target || isForbiddenKey(target)) {
        warnings.push(`Invalid /target specifier: ${target}`);
        steps.push(Object.freeze({
          type: 'invalid',
          raw,
          command: 'target',
          reason: 'invalid_target',
        }));
        continue;
      }
      steps.push(Object.freeze({
        type: 'target',
        raw,
        command: 'target',
        target,
        params: target,
      }));
      continue;
    }

    if (commandToken === 'attack') {
      steps.push(Object.freeze({
        type: 'attack',
        raw,
        command: 'attack',
        args: rest,
        params: rest,
      }));
      continue;
    }

    if (commandToken === 'say') {
      let message = rest;
      if (
        message.length >= 2 &&
        ((message.startsWith('"') && message.endsWith('"')) ||
          (message.startsWith("'") && message.endsWith("'")))
      ) {
        message = message.slice(1, -1);
      }
      steps.push(Object.freeze({
        type: 'say',
        raw,
        command: 'say',
        text: message,
        params: message,
      }));
      continue;
    }

    if (commandToken === 'macro') {
      const macroName = rest.split(/\s+/)[0] ?? '';
      if (!isSafeMacroName(macroName)) {
        warnings.push(`Rejected unsafe macro name: ${macroName}`);
        steps.push(Object.freeze({
          type: 'invalid',
          raw,
          command: 'macro',
          macroName,
          reason: 'invalid_macro_name',
        }));
        continue;
      }
      steps.push(Object.freeze({
        type: 'macro',
        raw,
        command: 'macro',
        macroName,
      }));
      continue;
    }

    steps.push(Object.freeze({
      type: 'command',
      raw,
      command: commandToken,
      params: rest,
    }));
  }

  return Object.freeze({
    ok: true,
    steps: Object.freeze(steps),
    count: steps.length,
    warnings: Object.freeze(warnings),
  });
}

function freezeBinding(binding) {
  if (!binding) return null;
  return Object.freeze({ ...binding });
}

export function createMacrosHotbarsRuntime(opts = {}) {
  const options = opts && typeof opts === 'object' && !Array.isArray(opts) ? opts : {};
  const paneCount = clampInt(options.paneCount, SWG_TOOLBAR_LIMITS.defaultPaneCount, 1, SWG_TOOLBAR_LIMITS.maxPaneCount);
  const defaultMaxDepth = clampInt(options.maxDepth, MAX_MACRO_DEPTH, 1, MAX_MACRO_DEPTH);
  const defaultMaxSteps = clampInt(options.maxSteps, DEFAULT_MAX_STEPS, 1, MAX_ALLOWED_STEPS);
  const maxMacros = clampInt(options.maxMacros, DEFAULT_MAX_MACROS, 1, 256);
  const maxHistory = clampInt(options.maxHistory, DEFAULT_MAX_HISTORY, 1, 128);
  const playerId = normalizeTargetId(options.playerId, true) ?? '0';
  const defaultTargetId = normalizeTargetId(options.targetId, true) ?? '0';

  let currentNowMs = typeof options.initialNowMs === 'number' && Number.isFinite(options.initialNowMs)
    ? options.initialNowMs
    : 0;

  function readClockMs() {
    if (typeof options.clock === 'function') {
      const value = options.clock();
      if (typeof value === 'number' && Number.isFinite(value)) return value;
    }
    return currentNowMs;
  }

  const cooldowns = new HudCooldownTracker({ clock: readClockMs });
  let toolbar = new ToolbarSlotModel({
    paneCount,
    slotsPerPane: TOOLBAR_SLOT_COUNT,
    cooldowns,
    maxMacroLength: DEFAULT_MAX_SCRIPT_LENGTH,
  });
  let petToolbar = new ToolbarSlotModel({
    paneCount: 1,
    slotsPerPane: PET_TOOLBAR_SLOT_COUNT,
    cooldowns,
    maxMacroLength: DEFAULT_MAX_SCRIPT_LENGTH,
  });

  const macros = new Map();
  const macroMeta = new Map(); // key `${pane}:${slot}` -> macroName for UI convenience
  const petMeta = new Map(); // key `${slot}` -> macroName
  const listeners = new Set();
  let history = [];
  let lastRun = null;
  let lastTrigger = null;
  let activeTargetId = defaultTargetId;
  let nextSeq = 1;

  function pushHistory(entry) {
    history.push(Object.freeze(entry));
    if (history.length > maxHistory) {
      history = history.slice(history.length - maxHistory);
    }
  }

  function buildCommandPacket(cmd, targetId = activeTargetId, params = '') {
    const commandName = normalizeCommandName(cmd);
    if (!commandName) {
      throw new TypeError(`Invalid command name: ${String(cmd)}`);
    }
    const normalizedTarget = normalizeTargetId(targetId, true);
    if (normalizedTarget === null) {
      throw new TypeError(`Invalid targetId: ${String(targetId)}`);
    }
    const normalizedParams = normalizeParams(params);
    const sequenceId = nextSeq >>> 0;
    nextSeq = nextSeq >= 0xffffffff ? 1 : nextSeq + 1;
    const commandHash = opcode(commandName) >>> 0;

    return encodeObjControllerMessage({
      flags: CM_FLAGS.SEND | CM_FLAGS.RELIABLE | CM_FLAGS.DEST_AUTH_SERVER,
      code: CM_CODES.CM_commandQueueEnqueue,
      target: playerId,
      value: 0,
      payload: {
        sequenceId,
        commandHash,
        targetId: normalizedTarget,
        params: normalizedParams,
      },
    });
  }

  function normalizeSlotEntry(entry) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      return { ok: false, code: 'invalid_binding', error: 'Slot entry must be an object.' };
    }

    const kind = entry.kind ?? (entry.macroName ? 'macro' : entry.actionId ? 'action' : entry.itemKey ? 'item' : entry.text ? 'macro' : null);

    if (kind === 'action') {
      if (typeof entry.actionId !== 'string' || isForbiddenKey(entry.actionId) || !SAFE_ACTION_ID_RE.test(entry.actionId)) {
        return { ok: false, code: 'invalid_action_id', error: 'Action ID is invalid or forbidden.' };
      }
      return {
        ok: true,
        macroName: null,
        binding: {
          kind: 'action',
          actionId: entry.actionId,
          label: entry.label ?? entry.actionId,
          icon: entry.icon ?? null,
          cooldownGroup: entry.cooldownGroup ?? null,
          cooldownGroup2: entry.cooldownGroup2 ?? null,
          includeGlobalCooldown: entry.includeGlobalCooldown,
        },
      };
    }

    if (kind === 'item') {
      if (typeof entry.itemKey !== 'string' || isForbiddenKey(entry.itemKey) || !SAFE_KEY_RE.test(entry.itemKey)) {
        return { ok: false, code: 'invalid_item_key', error: 'Item key is invalid or forbidden.' };
      }
      return {
        ok: true,
        macroName: null,
        binding: {
          kind: 'item',
          itemKey: entry.itemKey,
          label: entry.label ?? entry.itemKey,
          icon: entry.icon ?? null,
          cooldownGroup: entry.cooldownGroup ?? null,
          cooldownGroup2: entry.cooldownGroup2 ?? null,
          includeGlobalCooldown: entry.includeGlobalCooldown,
        },
      };
    }

    if (kind === 'macro') {
      let macroName = null;
      let text = typeof entry.text === 'string' ? entry.text : '';
      if (entry.macroName !== undefined && entry.macroName !== null) {
        if (!isSafeMacroName(entry.macroName)) {
          return { ok: false, code: 'invalid_macro_name', error: 'Macro name is invalid or forbidden.' };
        }
        macroName = entry.macroName;
        if (!text) text = `/macro ${macroName}`;
      }
      if (!text || !text.trim()) {
        return { ok: false, code: 'empty_macro', error: 'Macro binding requires text or macroName.' };
      }
      return {
        ok: true,
        macroName,
        binding: {
          kind: 'macro',
          text,
          label: entry.label ?? macroName ?? 'Macro',
          icon: entry.icon ?? null,
          cooldownGroup: entry.cooldownGroup ?? null,
          cooldownGroup2: entry.cooldownGroup2 ?? null,
          includeGlobalCooldown: entry.includeGlobalCooldown,
        },
      };
    }

    return { ok: false, code: 'invalid_kind', error: 'Unsupported toolbar binding kind.' };
  }

  function buildSnapshot() {
    const currentPane = toolbar.getCurrentPane();
    const rawPane = toolbar.getPaneSnapshot(currentPane, { now: readClockMs() });
    const slots = rawPane.map((entry) => {
      const macroName = macroMeta.get(`${entry.pane}:${entry.slot}`) ?? null;
      return Object.freeze({
        pane: entry.pane,
        slot: entry.slot,
        row: Math.floor(entry.slot / TOOLBAR_ROW_SIZE),
        col: entry.slot % TOOLBAR_ROW_SIZE,
        cmCode: entry.slot < TOOLBAR_ROW_SIZE ? CM_CODES.CM_uiToolbarSlot0 + entry.slot : null,
        binding: freezeBinding(entry.binding),
        macroName,
        cooldown: entry.cooldown,
      });
    });

    const rawPet = petToolbar.getPaneSnapshot(0, { now: readClockMs() });
    const petSlots = rawPet.map((entry) => Object.freeze({
      slot: entry.slot,
      cmCode: CM_CODES.CM_petToolbarSlot0 + entry.slot,
      binding: freezeBinding(entry.binding),
      macroName: petMeta.get(`${entry.slot}`) ?? null,
      cooldown: entry.cooldown,
    }));

    const macroList = [...macros.values()]
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
      .map((m) => Object.freeze({
        name: m.name,
        script: m.script,
        stepCount: m.stepCount,
        warnings: m.warnings,
      }));

    return Object.freeze({
      slotCount: TOOLBAR_SLOT_COUNT,
      rowSize: TOOLBAR_ROW_SIZE,
      rowCount: Math.ceil(TOOLBAR_SLOT_COUNT / TOOLBAR_ROW_SIZE),
      maxMacroDepth: MAX_MACRO_DEPTH,
      paneCount: toolbar.paneCount,
      currentPane,
      targetId: activeTargetId,
      slots: Object.freeze(slots),
      petSlotCount: PET_TOOLBAR_SLOT_COUNT,
      petSlots: Object.freeze(petSlots),
      macros: Object.freeze(macroList),
      lastRun,
      lastTrigger,
      sequence: nextSeq,
      history: Object.freeze([...history]),
    });
  }

  function notify() {
    if (listeners.size === 0) return;
    const snap = buildSnapshot();
    for (const fn of [...listeners]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so runtime invariants remain intact.
      }
    }
  }

  function executeSteps(rootLabel, initialSteps, runOpts = {}) {
    const maxDepth = clampInt(runOpts.maxDepth, defaultMaxDepth, 1, MAX_MACRO_DEPTH);
    const maxSteps = clampInt(runOpts.maxSteps, defaultMaxSteps, 1, MAX_ALLOWED_STEPS);
    const startMs = typeof runOpts.nowMs === 'number' && Number.isFinite(runOpts.nowMs)
      ? runOpts.nowMs
      : readClockMs();

    let cursorMs = startMs;
    let simTargetId = normalizeTargetId(runOpts.targetId ?? activeTargetId, true) ?? activeTargetId;
    let maxDepthReached = 0;
    let aborted = false;
    let abortReason = null;
    const plan = [];
    const packets = [];
    const warnings = [];
    const callStack = new Set(rootLabel ? [rootLabel] : []);

    function emitStep(step, depth, macroName) {
      if (aborted) return;
      if (plan.length >= maxSteps) {
        aborted = true;
        abortReason = 'max_steps_exceeded';
        warnings.push(`Step count cap (${maxSteps}) reached`);
        return;
      }

      if (depth > maxDepthReached) maxDepthReached = depth;

      if (step.type === 'invalid') {
        warnings.push(`Skipped invalid step (${step.reason ?? 'unknown'}): ${step.raw}`);
        plan.push(Object.freeze({
          index: plan.length,
          depth,
          macroName,
          type: 'invalid',
          command: step.command,
          reason: step.reason,
          raw: step.raw,
          atMs: cursorMs,
          packet: null,
        }));
        return;
      }

      if (step.type === 'pause') {
        const atMs = cursorMs;
        cursorMs += step.durationMs;
        plan.push(Object.freeze({
          index: plan.length,
          depth,
          macroName,
          type: 'pause',
          command: 'pause',
          seconds: step.seconds,
          durationMs: step.durationMs,
          atMs,
          nextAtMs: cursorMs,
          packet: null,
        }));
        return;
      }

      if (step.type === 'uiAction') {
        plan.push(Object.freeze({
          index: plan.length,
          depth,
          macroName,
          type: 'uiAction',
          command: 'ui',
          subcommand: step.subcommand,
          action: step.action,
          args: step.args,
          atMs: cursorMs,
          packet: null,
        }));
        return;
      }

      if (step.type === 'target') {
        const parsedId = normalizeTargetId(step.target, false);
        if (parsedId !== null) simTargetId = parsedId;
        const packet = buildCommandPacket('target', simTargetId, step.target);
        packets.push(packet);
        plan.push(Object.freeze({
          index: plan.length,
          depth,
          macroName,
          type: 'target',
          command: 'target',
          target: step.target,
          targetId: simTargetId,
          atMs: cursorMs,
          packet,
        }));
        return;
      }

      if (step.type === 'attack') {
        const packet = buildCommandPacket('attack', simTargetId, step.params);
        packets.push(packet);
        plan.push(Object.freeze({
          index: plan.length,
          depth,
          macroName,
          type: 'attack',
          command: 'attack',
          targetId: simTargetId,
          params: step.params,
          atMs: cursorMs,
          packet,
        }));
        return;
      }

      if (step.type === 'say') {
        const packet = buildCommandPacket('say', simTargetId, step.text);
        packets.push(packet);
        plan.push(Object.freeze({
          index: plan.length,
          depth,
          macroName,
          type: 'say',
          command: 'say',
          text: step.text,
          targetId: simTargetId,
          params: step.text,
          atMs: cursorMs,
          packet,
        }));
        return;
      }

      if (step.type === 'macro') {
        const targetName = step.macroName;
        if (!isSafeMacroName(targetName)) {
          warnings.push(`Rejected unsafe macro call: ${targetName}`);
          return;
        }
        if (callStack.has(targetName)) {
          aborted = true;
          abortReason = 'recursion_detected';
          warnings.push(`Recursion detected calling macro "${targetName}"`);
          return;
        }
        if (depth + 1 >= maxDepth) {
          aborted = true;
          abortReason = 'max_depth_exceeded';
          warnings.push(`Max macro depth (${maxDepth}) exceeded calling "${targetName}"`);
          return;
        }
        const nested = macros.get(targetName);
        if (!nested) {
          warnings.push(`Missing nested macro "${targetName}"`);
          plan.push(Object.freeze({
            index: plan.length,
            depth,
            macroName,
            type: 'missingMacro',
            command: 'macro',
            targetMacro: targetName,
            atMs: cursorMs,
            packet: null,
          }));
          return;
        }
        callStack.add(targetName);
        for (const nestedStep of nested.parsed.steps) {
          emitStep(nestedStep, depth + 1, targetName);
          if (aborted) break;
        }
        callStack.delete(targetName);
        return;
      }

      if (step.type === 'command') {
        const packet = buildCommandPacket(step.command, simTargetId, step.params);
        packets.push(packet);
        plan.push(Object.freeze({
          index: plan.length,
          depth,
          macroName,
          type: 'command',
          command: step.command,
          targetId: simTargetId,
          params: step.params,
          atMs: cursorMs,
          packet,
        }));
      }
    }

    for (const step of initialSteps) {
      emitStep(step, 0, rootLabel);
      if (aborted) break;
    }

    const totalDurationMs = cursorMs - startMs;
    const summary = Object.freeze({
      ok: !aborted,
      executed: true,
      macroName: rootLabel,
      stepCount: plan.length,
      packetCount: packets.length,
      totalDurationMs,
      maxDepthReached,
      aborted,
      abortReason,
      warnings: Object.freeze(warnings),
      plan: Object.freeze(plan.map((p) => Object.freeze({
        index: p.index,
        depth: p.depth,
        macroName: p.macroName,
        type: p.type,
        command: p.command,
        seconds: p.seconds,
        durationMs: p.durationMs,
        action: p.action,
        subcommand: p.subcommand,
        args: p.args,
        target: p.target,
        targetId: p.targetId,
        text: p.text,
        params: p.params,
        reason: p.reason,
        targetMacro: p.targetMacro,
        atMs: p.atMs,
        nextAtMs: p.nextAtMs,
      }))),
    });

    lastRun = summary;
    activeTargetId = simTargetId;
    pushHistory({
      kind: 'macroRun',
      macroName: rootLabel,
      stepCount: plan.length,
      packetCount: packets.length,
      totalDurationMs,
      aborted,
      abortReason,
      atMs: startMs,
    });
    notify();

    return Object.freeze({
      ok: !aborted,
      executed: true,
      macroName: rootLabel,
      plan: Object.freeze(plan),
      packets: Object.freeze(packets),
      stepCount: plan.length,
      totalDurationMs,
      maxDepthReached,
      aborted,
      abortReason,
      warnings: Object.freeze(warnings),
    });
  }

  function setSlot(pane, slot, entry) {
    if (!Number.isInteger(pane) || pane < 0 || pane >= toolbar.paneCount ||
        !Number.isInteger(slot) || slot < 0 || slot >= TOOLBAR_SLOT_COUNT) {
      return Object.freeze({ ok: false, code: 'out_of_bounds', error: 'Toolbar pane or slot index is out of bounds.' });
    }
    const normalized = normalizeSlotEntry(entry);
    if (!normalized.ok) return Object.freeze(normalized);
    const res = toolbar.setSlot(pane, slot, normalized.binding);
    if (!res.ok) return res;
    if (normalized.macroName) macroMeta.set(`${pane}:${slot}`, normalized.macroName);
    else macroMeta.delete(`${pane}:${slot}`);
    notify();
    return Object.freeze({
      ok: true,
      pane,
      slot,
      binding: freezeBinding(res.binding),
      macroName: normalized.macroName,
    });
  }

  function clearSlot(pane, slot) {
    if (!Number.isInteger(pane) || pane < 0 || pane >= toolbar.paneCount ||
        !Number.isInteger(slot) || slot < 0 || slot >= TOOLBAR_SLOT_COUNT) {
      return false;
    }
    const cleared = toolbar.clearSlot(pane, slot);
    macroMeta.delete(`${pane}:${slot}`);
    if (cleared) notify();
    return cleared;
  }

  function setPetSlot(slot, entry) {
    if (!Number.isInteger(slot) || slot < 0 || slot >= PET_TOOLBAR_SLOT_COUNT) {
      return Object.freeze({ ok: false, code: 'out_of_bounds', error: 'Pet toolbar slot index is out of bounds.' });
    }
    if (entry === null || entry === undefined) {
      const cleared = petToolbar.clearSlot(0, slot);
      petMeta.delete(`${slot}`);
      if (cleared) notify();
      return Object.freeze({ ok: true, slot, cleared, binding: null, cmCode: CM_CODES.CM_petToolbarSlot0 + slot });
    }
    const normalized = normalizeSlotEntry(entry);
    if (!normalized.ok) return Object.freeze(normalized);
    const res = petToolbar.setSlot(0, slot, normalized.binding);
    if (!res.ok) return res;
    if (normalized.macroName) petMeta.set(`${slot}`, normalized.macroName);
    else petMeta.delete(`${slot}`);
    notify();
    return Object.freeze({
      ok: true,
      slot,
      cmCode: CM_CODES.CM_petToolbarSlot0 + slot,
      binding: freezeBinding(res.binding),
      macroName: normalized.macroName,
    });
  }

  function triggerSlot(pane, slot) {
    if (!Number.isInteger(pane) || pane < 0 || pane >= toolbar.paneCount ||
        !Number.isInteger(slot) || slot < 0 || slot >= TOOLBAR_SLOT_COUNT) {
      return Object.freeze({ ok: false, code: 'out_of_bounds', triggered: false });
    }
    const binding = toolbar.getSlot(pane, slot);
    if (!binding) {
      return Object.freeze({ ok: false, code: 'empty_slot', triggered: false, pane, slot });
    }
    const cd = toolbar.getSlotCooldown(pane, slot, { now: readClockMs() });
    if (!cd.ready) {
      return Object.freeze({ ok: false, code: 'on_cooldown', triggered: false, pane, slot, cooldown: cd });
    }

    if (binding.kind === 'macro') {
      const parsed = parseMacroScript(binding.text);
      let runResult;
      if (parsed.steps.length === 1 && parsed.steps[0].type === 'macro') {
        runResult = runMacro(parsed.steps[0].macroName);
      } else {
        runResult = executeSteps(`slot:${pane}:${slot}`, parsed.steps);
      }
      lastTrigger = Object.freeze({
        pane,
        slot,
        kind: 'macro',
        label: binding.label,
        ok: runResult.ok,
        atMs: readClockMs(),
      });
      notify();
      return Object.freeze({
        ok: runResult.ok,
        triggered: true,
        pane,
        slot,
        kind: 'macro',
        binding: freezeBinding(binding),
        runResult,
      });
    }

    if (binding.kind === 'action') {
      const packet = buildCommandPacket(binding.actionId, activeTargetId, '');
      const atMs = readClockMs();
      lastTrigger = Object.freeze({
        pane,
        slot,
        kind: 'action',
        actionId: binding.actionId,
        label: binding.label,
        ok: true,
        atMs,
      });
      pushHistory({
        kind: 'slotTrigger',
        pane,
        slot,
        bindingKind: 'action',
        actionId: binding.actionId,
        atMs,
      });
      notify();
      return Object.freeze({
        ok: true,
        triggered: true,
        pane,
        slot,
        kind: 'action',
        binding: freezeBinding(binding),
        packet,
      });
    }

    if (binding.kind === 'item') {
      const packet = buildCommandPacket('useItem', activeTargetId, binding.itemKey);
      const atMs = readClockMs();
      lastTrigger = Object.freeze({
        pane,
        slot,
        kind: 'item',
        itemKey: binding.itemKey,
        label: binding.label,
        ok: true,
        atMs,
      });
      pushHistory({
        kind: 'slotTrigger',
        pane,
        slot,
        bindingKind: 'item',
        itemKey: binding.itemKey,
        atMs,
      });
      notify();
      return Object.freeze({
        ok: true,
        triggered: true,
        pane,
        slot,
        kind: 'item',
        binding: freezeBinding(binding),
        packet,
      });
    }

    return Object.freeze({ ok: false, code: 'invalid_kind', triggered: false, pane, slot });
  }

  function saveMacro(name, script) {
    if (!isSafeMacroName(name)) {
      return Object.freeze({ ok: false, code: 'invalid_macro_name', error: 'Macro name is invalid or forbidden.' });
    }
    if (typeof script !== 'string') {
      return Object.freeze({ ok: false, code: 'invalid_script', error: 'Macro script must be a string.' });
    }
    const cleanedScript = sanitizeLineText(script, DEFAULT_MAX_SCRIPT_LENGTH);
    if (!cleanedScript.trim()) {
      return Object.freeze({ ok: false, code: 'empty_script', error: 'Macro script is empty.' });
    }
    if (!macros.has(name) && macros.size >= maxMacros) {
      return Object.freeze({ ok: false, code: 'macro_limit_reached', error: `Maximum macro count (${maxMacros}) reached.` });
    }
    const parsed = parseMacroScript(cleanedScript);
    const record = {
      name,
      script: cleanedScript,
      parsed,
      stepCount: parsed.count,
      warnings: parsed.warnings,
    };
    macros.set(name, record);
    notify();
    return Object.freeze({
      ok: true,
      macro: Object.freeze({
        name: record.name,
        script: record.script,
        stepCount: record.stepCount,
        warnings: record.warnings,
      }),
    });
  }

  function deleteMacro(name) {
    if (!isSafeMacroName(name)) {
      return Object.freeze({ ok: false, code: 'invalid_macro_name', deleted: false, error: 'Macro name is invalid or forbidden.' });
    }
    const deleted = macros.delete(name);
    if (deleted) notify();
    return Object.freeze({ ok: true, name, deleted });
  }

  function runMacro(name, runOpts = {}) {
    if (!isSafeMacroName(name)) {
      return Object.freeze({
        ok: false,
        code: 'invalid_macro_name',
        executed: false,
        macroName: typeof name === 'string' ? name : '',
        plan: Object.freeze([]),
        packets: Object.freeze([]),
        stepCount: 0,
        totalDurationMs: 0,
        maxDepthReached: 0,
        aborted: true,
        abortReason: 'invalid_macro_name',
        warnings: Object.freeze(['Macro name is invalid or forbidden.']),
      });
    }
    const record = macros.get(name);
    if (!record) {
      return Object.freeze({
        ok: false,
        code: 'macro_not_found',
        executed: false,
        macroName: name,
        plan: Object.freeze([]),
        packets: Object.freeze([]),
        stepCount: 0,
        totalDurationMs: 0,
        maxDepthReached: 0,
        aborted: true,
        abortReason: 'missing_macro',
        warnings: Object.freeze([`Macro "${name}" not found.`]),
      });
    }
    return executeSteps(name, record.parsed.steps, runOpts && typeof runOpts === 'object' ? runOpts : {});
  }

  function getSnapshot() {
    return buildSnapshot();
  }

  const maxSubscribers = 64;

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe requires a function');
    }
    if (!listeners.has(fn) && listeners.size >= maxSubscribers) {
      throw new RangeError(`Subscriber cap reached (${maxSubscribers})`);
    }
    listeners.add(fn);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      listeners.delete(fn);
    };
  }

  function reset() {
    cooldowns.reset();
    toolbar = new ToolbarSlotModel({
      paneCount,
      slotsPerPane: TOOLBAR_SLOT_COUNT,
      cooldowns,
      maxMacroLength: DEFAULT_MAX_SCRIPT_LENGTH,
    });
    petToolbar = new ToolbarSlotModel({
      paneCount: 1,
      slotsPerPane: PET_TOOLBAR_SLOT_COUNT,
      cooldowns,
      maxMacroLength: DEFAULT_MAX_SCRIPT_LENGTH,
    });
    macros.clear();
    macroMeta.clear();
    petMeta.clear();
    history = [];
    lastRun = null;
    lastTrigger = null;
    activeTargetId = defaultTargetId;
    nextSeq = 1;
    currentNowMs = typeof options.initialNowMs === 'number' && Number.isFinite(options.initialNowMs)
      ? options.initialNowMs
      : 0;
    notify();
  }

  return Object.freeze({
    setSlot,
    clearSlot,
    setPetSlot,
    triggerSlot,
    saveMacro,
    deleteMacro,
    runMacro,
    buildCommandPacket,
    getSnapshot,
    subscribe,
    reset,
  });
}
