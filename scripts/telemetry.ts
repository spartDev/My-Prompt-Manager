/**
 * npm run alan: runs `claude --agent alan` with Claude Code's telemetry switched on for that one
 * process, receives it on this machine and, when the session ends, prints where its tokens went:
 * by role (the main session, each developer agent, the reviewer), by model and by effort, then
 * by subagent run; then its tool calls by role and tool, with the commands each Bash call chains,
 * since a harness can reach the same result in fewer turns and tokens (fewer tools, chained calls).
 *
 * Claude Code ignores the telemetry variables in a repository's .claude/settings.json, so nothing
 * checked in can switch it on: this script sets them in the environment of the process it starts.
 * The events go to a receiver it opens on 127.0.0.1, unless Claude Code's user or managed settings
 * name a collector of their own: a settings file wins over the environment, so the session's
 * events go to that collector, with the tool details this script asks for, and the report says
 * that no event came. It keeps one line per API request (time, session, role, subagent run, model,
 * effort, token counts, estimated cost) and one per tool call (time, session, role, subagent run,
 * tool name, success, how many commands a Bash call chained) in .telemetry/<start time>.jsonl,
 * which git ignores, and writes nothing else of what it receives: no prompt, no tool input or
 * command, no account.
 *
 *   npm run alan                                        Alan, then the report
 *   npm run alan -- --resume                            the same, with more arguments for claude
 *   npm run telemetry -- run -- claude                  any other session, measured the same way
 *   npm run telemetry -- report                         the last session's report again
 *   npm run telemetry -- report .telemetry/*.jsonl      several sessions as one
 *
 * The cost is Claude Code's estimate at API prices: on a subscription it is a weight, not a bill.
 * TELEMETRY_DIR=<directory> keeps the session files somewhere else. For macOS and Linux, like the
 * repository's shell scripts: the command is started without a shell, which the .cmd shim of a
 * Windows install needs (WSL runs it), and `ps` says whether a terminal's Ctrl-C reaches it.
 */

import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { constants } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const TELEMETRY_DIR = process.env.TELEMETRY_DIR || path.join(ROOT, '.telemetry');

const USAGE = 'Usage: telemetry.ts run -- <command> [arguments]  |  telemetry.ts report [file ...]\n';

/** One API request of a session as this script keeps it: labels and counts, no content. */
export type ApiRequest = {
  at: string;
  session: string;
  /** The agent that made the request: `main` for the session itself, else the subagent's type, else the subsystem (`compact`…) */
  role: string;
  /** The subagent run that made the request, empty for the main session: two reviewer rounds are two runs */
  run: string;
  model: string;
  effort: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  costUsd: number;
};

type Scalar = string | number | boolean;
type Attributes = Record<string, Scalar>;

/** A log record of Claude Code's telemetry: its event name without the `claude_code.` prefix, and its attributes */
export type TelemetryEvent = { name: string; attributes: Attributes };

type Totals = Pick<ApiRequest, 'input' | 'output' | 'cacheRead' | 'cacheWrite' | 'costUsd'> & { requests: number };

/** The requests that share a key (a role, model and effort, or a subagent run), added up */
export type Group = Totals & { key: string[] };

/**
 * What switches telemetry on in the process this script starts, and sends it to the receiver on
 * `port`. Events only: each API request is one, so no metric is needed. OTEL_LOG_TOOL_DETAILS is
 * what makes Claude Code name this repository's agents (`reviewer`, `dev-content`) instead of
 * `custom`; it also adds tool inputs to other events, which the receiver does not write.
 */
export function telemetryEnv(port: number): Record<string, string> {
  return {
    CLAUDE_CODE_ENABLE_TELEMETRY: '1',
    OTEL_LOGS_EXPORTER: 'otlp',
    OTEL_METRICS_EXPORTER: 'none',
    OTEL_TRACES_EXPORTER: 'none',
    OTEL_EXPORTER_OTLP_PROTOCOL: 'http/json',
    OTEL_EXPORTER_OTLP_ENDPOINT: `http://127.0.0.1:${port}`,
    OTEL_LOG_TOOL_DETAILS: '1'
  };
}

/**
 * The telemetry settings of Claude Code whose names do not start with OTEL_. The detailed beta
 * tracing pair sends the logs and traces to its own endpoint instead of the exporters', which
 * would take this session's events, tool inputs included, off this machine.
 */
const TELEMETRY_SWITCHES = ['ENABLE_BETA_TRACING_DETAILED', 'BETA_TRACING_ENDPOINT', 'CLAUDE_CODE_ENHANCED_TELEMETRY_BETA', 'ENABLE_ENHANCED_TELEMETRY_BETA'];

/**
 * The environment of the measured process: `env` without the telemetry settings it may hold (a
 * signal's own endpoint would win over the receiver's, the beta tracing endpoint over both), then
 * the receiver's. What Claude Code's user or managed settings set is out of its reach: see the
 * header.
 */
export function childEnv(env: NodeJS.ProcessEnv, port: number): NodeJS.ProcessEnv {
  const kept = Object.entries(env).filter(([name]) => !name.startsWith('OTEL_') && !TELEMETRY_SWITCHES.includes(name));
  return { ...Object.fromEntries(kept), ...telemetryEnv(port) };
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const listOf = (value: unknown, key: string): unknown[] => {
  const list = isRecord(value) ? value[key] : undefined;
  return Array.isArray(list) ? list : [];
};

const isScalar = (value: unknown): value is Scalar => ['string', 'number', 'boolean'].includes(typeof value);

/** The value of an OTLP `AnyValue` ({ stringValue } | { intValue } | { doubleValue } | { boolValue }); lists and maps are left out */
const scalarOf = (value: unknown): Scalar | undefined =>
  isRecord(value) ? [value.stringValue, value.intValue, value.doubleValue, value.boolValue].find(isScalar) : undefined;

const attributesOf = (record: unknown): Attributes =>
  Object.fromEntries(
    listOf(record, 'attributes').flatMap((attribute): [string, Scalar][] => {
      const value = isRecord(attribute) ? scalarOf(attribute.value) : undefined;
      return isRecord(attribute) && typeof attribute.key === 'string' && value !== undefined ? [[attribute.key, value]] : [];
    })
  );

/** The events of one OTLP/HTTP JSON logs export (the body of a POST to /v1/logs), whatever its shape: a body that is not one holds none. */
export function eventsOf(payload: unknown): TelemetryEvent[] {
  return listOf(payload, 'resourceLogs')
    .flatMap((resource) => listOf(resource, 'scopeLogs'))
    .flatMap((scope) => listOf(scope, 'logRecords'))
    .map((record) => {
      const attributes = attributesOf(record);
      const name = attributes['event.name'] ?? (isRecord(record) ? scalarOf(record.body) : undefined) ?? '';
      return { name: String(name).replace(/^claude_code\./, ''), attributes };
    });
}

/** Claude Code sends some counts as numbers and some as digit strings */
const numberOf = (value: Scalar | undefined): number => {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
};

const textOf = (value: Scalar | undefined): string => (value === undefined ? '' : String(value));

/** `query_source` of a request the session itself made: interactive, then `claude -p` */
const MAIN_SOURCES = ['repl_main_thread', 'sdk'];

/** Who made a request: the subagent's type when Claude Code names one, else the subsystem that issued it, the session's own being `main` */
function roleOf(attributes: Attributes): string {
  const source = textOf(attributes.query_source);
  return textOf(attributes['agent.name']) || (MAIN_SOURCES.includes(source) ? 'main' : source || 'unknown');
}

/** The API request an `api_request` event describes; any other event is none */
export function apiRequestOf({ name, attributes }: TelemetryEvent): ApiRequest | undefined {
  if (name !== 'api_request') {
    return undefined;
  }
  return {
    at: textOf(attributes['event.timestamp']),
    session: textOf(attributes['session.id']),
    role: roleOf(attributes),
    run: textOf(attributes.agent_id),
    model: textOf(attributes.model),
    effort: textOf(attributes.effort),
    input: numberOf(attributes.input_tokens),
    output: numberOf(attributes.output_tokens),
    cacheRead: numberOf(attributes.cache_read_tokens),
    cacheWrite: numberOf(attributes.cache_creation_tokens),
    costUsd: attributes.cost_usd === undefined ? numberOf(attributes.cost_usd_micros) / 1e6 : numberOf(attributes.cost_usd)
  };
}

/** One tool call of a session as this script keeps it: which tool, by whom, and how many commands a Bash call chained, never its input */
export type ToolCall = {
  kind: 'tool';
  at: string;
  session: string;
  /** The agent that called it, when the event names one: empty for a subagent the event does not name, which the report finds by its run */
  role: string;
  run: string;
  tool: string;
  success: boolean;
  /** The commands a Bash call ran, chained with `&&`, `||`, `;`, `|` or a new line; 0 for any other tool */
  commands: number;
};

const HEREDOC = /^<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1/;

/**
 * The text of `command` as the shell splits it into commands: the inside of quoted strings, the
 * bodies of heredocs and comments left out, a line continued with a backslash joined to the next.
 * It reads from left to right as the shell does: an apostrophe inside double quotes opens nothing,
 * a backslash outside single quotes escapes the next character, and only a `<<` or a `#` outside
 * quotes opens a heredoc or a comment.
 */
function shellSkeleton(command: string): string {
  const out: string[] = [];
  const ends: string[] = [];
  let quote: "'" | '"' | undefined;
  for (const line of command.split('\n')) {
    if (quote === undefined && ends.length > 0) {
      if (line.replace(/^\t+/, '').trimEnd() === ends[0]) {
        ends.shift();
      }
      continue;
    }
    let continued = false;
    for (let at = 0; at < line.length; at += 1) {
      const char = line[at] ?? '';
      /* `<<<` is a here-string, whose word is on its own line already */
      const heredoc = quote === undefined && line[at - 1] !== '<' && line[at + 2] !== '<' ? HEREDOC.exec(line.slice(at)) : null;
      if (heredoc !== null) {
        ends.push(heredoc[2] ?? '');
        out.push('<<');
        at += heredoc[0].length - 1;
      } else if (quote === undefined && char === '#' && (at === 0 || /\s/.test(line[at - 1] ?? ''))) {
        break;
      } else if (quote !== "'" && char === '\\') {
        continued = quote === undefined && at === line.length - 1;
        out.push(quote === undefined && !continued ? '_' : '');
        at += 1;
      } else if (quote === undefined && (char === "'" || char === '"')) {
        quote = char;
        out.push(char);
      } else if (char === quote) {
        quote = undefined;
        out.push(char);
      } else if (quote === undefined) {
        out.push(char);
      }
    }
    out.push(continued || quote !== undefined ? ' ' : '\n');
  }
  return out.join('');
}

/**
 * How many commands one Bash call ran: the pieces its `&&`, `||`, `;`, `|` and new lines separate,
 * outside quotes and heredoc bodies, empty pieces and comment lines left out. An estimate, as the
 * shell's grammar is wider, good enough to tell a call that chains its steps from one per turn.
 */
export function commandsIn(command: string): number {
  return shellSkeleton(command)
    .split(/&&|\|\||;|\||\n/)
    .map((piece) => piece.trim())
    .filter((piece) => piece !== '').length;
}

/** The `bash_command` of a Bash call's `tool_parameters`, which Claude Code sends as a JSON string */
function bashCommandOf(parameters: Scalar | undefined): string | undefined {
  const value = typeof parameters === 'string' ? parsed(parameters) : undefined;
  return isRecord(value) && typeof value.bash_command === 'string' ? value.bash_command : undefined;
}

/** The tool call a `tool_result` event describes; any other event is none */
export function toolCallOf({ name, attributes }: TelemetryEvent): ToolCall | undefined {
  if (name !== 'tool_result') {
    return undefined;
  }
  const run = textOf(attributes.agent_id);
  const tool = textOf(attributes.tool_name);
  const command = tool === 'Bash' ? bashCommandOf(attributes.tool_parameters) : undefined;
  return {
    kind: 'tool',
    at: textOf(attributes['event.timestamp']),
    session: textOf(attributes['session.id']),
    role: textOf(attributes['agent.name']) || (run === '' ? 'main' : ''),
    run,
    tool,
    success: textOf(attributes.success) !== 'false',
    commands: command === undefined ? 0 : Math.max(commandsIn(command), 1)
  };
}

const NOTHING: Totals = { requests: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0 };

const plus = (totals: Totals, request: Totals): Totals => ({
  requests: totals.requests + request.requests,
  input: totals.input + request.input,
  output: totals.output + request.output,
  cacheRead: totals.cacheRead + request.cacheRead,
  cacheWrite: totals.cacheWrite + request.cacheWrite,
  costUsd: totals.costUsd + request.costUsd
});

const tokensOf = (totals: Totals): number => totals.input + totals.output + totals.cacheRead + totals.cacheWrite;

/** The requests added up by `keyOf`, the most expensive group first (the one with the most tokens when no cost came) */
export function groupBy(requests: ApiRequest[], keyOf: (request: ApiRequest) => string[]): Group[] {
  const groups = requests.reduce<Record<string, Group>>((all, request) => {
    const key = keyOf(request);
    const id = JSON.stringify(key);
    return { ...all, [id]: { key, ...plus(all[id] ?? NOTHING, { ...request, requests: 1 }) } };
  }, {});
  return Object.values(groups).sort(
    (a, b) => b.costUsd - a.costUsd || tokensOf(b) - tokensOf(a) || JSON.stringify(a.key).localeCompare(JSON.stringify(b.key))
  );
}

const count = (value: number): string => value.toLocaleString('en-US');
const dollars = (value: number): string => `$${value.toFixed(2)}`;

/** Rows as aligned columns: the first `labels` columns flush left, the numbers flush right */
function table(rows: string[][], labels: number): string {
  const widths = rows.reduce<number[]>((all, row) => row.map((cell, column) => Math.max(all[column] ?? 0, cell.length)), []);
  return rows
    .map((row) =>
      row
        .map((cell, column) => (column < labels ? cell.padEnd(widths[column] ?? 0) : cell.padStart(widths[column] ?? 0)))
        .join('  ')
        .trimEnd()
    )
    .join('\n');
}

const NUMBERS = ['requests', 'input', 'output', 'cache read', 'cache write', 'cost', 'share'];

function numbersOf(totals: Totals, all: Totals): string[] {
  const share = all.costUsd > 0 ? totals.costUsd / all.costUsd : tokensOf(totals) / Math.max(tokensOf(all), 1);
  return [
    count(totals.requests),
    count(totals.input),
    count(totals.output),
    count(totals.cacheRead),
    count(totals.cacheWrite),
    dollars(totals.costUsd),
    `${Math.round(share * 100)}%`
  ];
}

const perCall = (commands: number, calls: number): string => (calls === 0 ? '-' : (commands / calls).toFixed(1));

/**
 * The tool calls by role and tool, the most called first, with the commands per Bash call: the
 * fewer turns a task takes, the fewer times the whole context is sent again. A subagent's call the
 * event does not name takes the role of its run's requests.
 */
function toolSection(requests: ApiRequest[], tools: ToolCall[]): string {
  const roleOfRun = new Map(requests.filter((request) => request.run !== '').map((request) => [request.run, request.role]));
  const named = tools.map((call) => ({ ...call, role: call.role || roleOfRun.get(call.run) || 'subagent' }));
  const groups = Object.values(
    named.reduce<Record<string, { key: [string, string]; calls: number; failed: number; commands: number }>>((all, call) => {
      const id = JSON.stringify([call.role, call.tool]);
      const group = all[id] ?? { key: [call.role, call.tool], calls: 0, failed: 0, commands: 0 };
      return { ...all, [id]: { ...group, calls: group.calls + 1, failed: group.failed + (call.success ? 0 : 1), commands: group.commands + call.commands } };
    }, {})
  ).sort((a, b) => b.calls - a.calls || a.key.join().localeCompare(b.key.join()));
  const bash = named.filter((call) => call.tool === 'Bash');
  const bashCommands = bash.reduce((total, call) => total + call.commands, 0);
  const summary = `${count(named.length)} tool call${named.length === 1 ? '' : 's'} in ${count(requests.length)} API requests, ${perCall(bashCommands, bash.length)} commands per Bash call`;
  const rows = [
    ['role', 'tool', 'calls', 'failed', 'commands/call'],
    ...groups.map((group) => [...group.key, count(group.calls), count(group.failed), group.key[1] === 'Bash' ? perCall(group.commands, group.calls) : '-'])
  ];
  return `Tool calls: ${summary}\n${table(rows, 2)}\n`;
}

/**
 * The report of a session's requests: one line of totals, the requests by role, model and effort,
 * then by subagent run when subagents ran, then the tool calls when `tools` holds any. `share` is
 * the share of the cost, or of the tokens when Claude Code sent no cost.
 */
export function formatReport(requests: ApiRequest[], tools: ToolCall[] = []): string {
  if (requests.length === 0) {
    return 'No API request recorded.\n';
  }
  const all = requests.reduce<Totals>((totals, request) => plus(totals, { ...request, requests: 1 }), NOTHING);
  const section = (title: string, labels: string[], groups: Group[]): string =>
    `${title}\n${table(
      [
        [...labels, ...NUMBERS],
        ...groups.map((group) => [...group.key.map((label) => label || '-'), ...numbersOf(group, all)]),
        ...(groups.length > 1 ? [['total', ...labels.slice(1).map(() => ''), ...numbersOf(groups.reduce<Totals>(plus, NOTHING), all)]] : [])
      ],
      labels.length
    )}\n`;

  const runs = groupBy(
    requests.filter((request) => request.run !== ''),
    (request) => [request.role, request.run]
  );
  return [
    `${count(all.requests)} API request${all.requests === 1 ? '' : 's'}, ${count(tokensOf(all))} tokens, ${dollars(all.costUsd)} (Claude Code's estimate at API prices)\n`,
    section('By role', ['role', 'model', 'effort'], groupBy(requests, (request) => [request.role, request.model, request.effort])),
    ...(runs.length > 0 ? [section('By subagent run', ['role', 'run'], runs)] : []),
    ...(tools.length > 0 ? [toolSection(requests, tools)] : []),
    ...(requests.some((request) => request.role === 'custom')
      ? ['`custom` is every agent this repository defines: Claude Code names them from v2.1.273 on.\n']
      : [])
  ].join('\n');
}

/** How long a closing receiver waits for the connections still open: Claude Code itself gives the answer to its last export about that long before it leaves */
const CLOSE_GRACE_MS = 2000;

/**
 * How long a closing receiver goes on listening before it counts the connections still open. The
 * system can tell it of a connection after the end of the command that made it, and closing would
 * then reset that connection, its export lost: measured on macOS, a turn of the event loop later
 * as a rule, 12 ms at most under a load of 110.
 */
const CLOSE_LISTEN_MS = 100;

/** A receiver of Claude Code's telemetry on this machine */
export type Sink = {
  port: number;
  /** How many events of each name it has received, the ones it did not keep included */
  received: () => Record<string, number>;
  /** Why it could not write to its file, the first time it could not; undefined while every write worked */
  failure: () => string | undefined;
  close: () => Promise<void>;
};

/** How a receiver writes its lines and how long it closes, unless a test says otherwise */
export type SinkOptions = {
  append?: (file: string, text: string) => void;
  /** How long closing waits for the connections still open once it has counted them, `CLOSE_GRACE_MS` by default */
  graceMs?: number;
  /** How long closing goes on listening before it counts them, `CLOSE_LISTEN_MS` by default: 0 for a command that waits for the answer to each export */
  listenMs?: number;
};

/**
 * Listens on 127.0.0.1, on a port the system picks, for OTLP/HTTP JSON exports, and appends to
 * `file` one line per API request and one per tool call. It answers every export with success, so
 * that Claude Code never retries or logs an error, and keeps nothing of the other events. The file
 * is there from the start, empty: a session that made no request is still the last session. A
 * write that fails is remembered, not thrown: the session it measures goes on, and the write
 * after it starts on a new line, since the failed one may have left part of a line. Each
 * connection carries one export. Closing listens on for `listenMs`, then waits for the
 * connections still open to end, `graceMs` at most: an export the command sent just before it
 * ended is kept, even when the system tells the receiver of its connection only afterwards.
 */
export function startSink(file: string, options: SinkOptions = {}): Promise<Sink> {
  const { append = appendFileSync, graceMs = CLOSE_GRACE_MS, listenMs = CLOSE_LISTEN_MS } = options;
  const received = new Map<string, number>();
  const failures: string[] = [];
  const state = { torn: false };
  const keep = (text: string): void => {
    try {
      append(file, state.torn ? `\n${text}` : text);
      state.torn = false;
    } catch (error) {
      state.torn = true;
      failures.push(error instanceof Error ? error.message : String(error));
    }
  };
  keep('');
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
    });
    request.on('end', () => {
      if (request.method === 'POST' && request.url?.endsWith('/v1/logs')) {
        const events = eventsOf(parsed(Buffer.concat(chunks).toString('utf8')));
        for (const event of events) {
          received.set(event.name, (received.get(event.name) ?? 0) + 1);
        }
        const lines = events.flatMap((event) => apiRequestOf(event) ?? toolCallOf(event) ?? []).map((kept) => `${JSON.stringify(kept)}\n`);
        if (lines.length > 0) {
          keep(lines.join(''));
        }
      }
      response.writeHead(200, { 'content-type': 'application/json', connection: 'close' });
      response.end('{}');
    });
  });
  const open = new Set<Socket>();
  const whenNoneIsOpen: Array<() => void> = [];
  server.on('connection', (socket) => {
    open.add(socket);
    socket.once('close', () => {
      open.delete(socket);
      if (open.size === 0) {
        for (const done of whenNoneIsOpen.splice(0)) {
          done();
        }
      }
    });
  });
  /**
   * No connection is open any more, or `graceMs` have passed since they were counted. They are
   * counted `listenMs` after closing began, then one turn of the event loop later: a timer comes
   * before the connections of its turn, and the turn takes them in.
   */
  const drained = async (): Promise<void> => {
    await new Promise((listened) => {
      setTimeout(listened, listenMs);
    });
    await new Promise((turn) => {
      setImmediate(turn);
    });
    if (open.size === 0) {
      return;
    }
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, graceMs);
      whenNoneIsOpen.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  };
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      resolve({
        port: (server.address() as AddressInfo).port,
        received: () => Object.fromEntries(received),
        failure: () => failures[0],
        close: async () => {
          await drained();
          await new Promise<void>((closed) => {
            server.close(() => {
              closed();
            });
            server.closeAllConnections();
          });
        }
      });
    });
  });
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

const LABELS = ['at', 'session', 'role', 'run', 'model', 'effort'] as const;
const COUNTS = ['input', 'output', 'cacheRead', 'cacheWrite', 'costUsd'] as const;

/** A kept line read back: every label a string and every count a finite number, or the report would add up to NaN */
const isApiRequest = (value: unknown): value is ApiRequest =>
  isRecord(value) && LABELS.every((label) => typeof value[label] === 'string') && COUNTS.every((name) => Number.isFinite(value[name]));

/** The API requests kept in session files; a line that is not one is skipped */
export function readRequests(files: string[]): ApiRequest[] {
  return files
    .flatMap((file) => readFileSync(file, 'utf8').split('\n'))
    .map(parsed)
    .filter(isApiRequest);
}

const isToolCall = (value: unknown): value is ToolCall =>
  isRecord(value) &&
  value.kind === 'tool' &&
  ['at', 'session', 'role', 'run', 'tool'].every((label) => typeof value[label] === 'string') &&
  typeof value.success === 'boolean' &&
  Number.isFinite(value.commands);

/** The tool calls kept in session files; a line that is not one is skipped */
export function readToolCalls(files: string[]): ToolCall[] {
  return files
    .flatMap((file) => readFileSync(file, 'utf8').split('\n'))
    .map(parsed)
    .filter(isToolCall);
}

/** The newest session file of `dir` (their names are their start times), if it holds any */
export function latestFile(dir: string): string | undefined {
  const names = existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith('.jsonl')).sort() : [];
  const last = names.at(-1);
  return last === undefined ? undefined : path.join(dir, last);
}

const STOP_SIGNALS = ['SIGINT', 'SIGTERM'] as const;

/**
 * Whether a signal that reached this process is passed on to the command. SIGTERM always: it is
 * sent to one process. SIGINT only when no terminal has this process in its foreground: a
 * terminal's Ctrl-C goes to every process in the foreground, the command included, and passing it
 * on would deliver it a second time, which a program may read as "quit now". The price: a SIGINT
 * aimed at this process alone while it is in a terminal's foreground cannot be told from a
 * Ctrl-C, so it is not passed on. SIGTERM, which `kill` sends by default, is.
 */
export const passesOn = (signal: NodeJS.Signals, terminal: boolean): boolean => signal !== 'SIGINT' || !terminal;

/**
 * Whether a terminal has this process in its foreground, read from what `ps -o pgid= -o tpgid=`
 * says of it: its process group, then the group its terminal sends Ctrl-C to. The command is in
 * the same group, so the Ctrl-C reaches it too, wherever the standard streams go. Undefined when
 * that is not two numbers.
 */
export const inForeground = (groups: string): boolean | undefined => {
  const [group, foreground, ...more] = groups.trim().split(/\s+/).map(Number);
  return group === undefined || foreground === undefined || more.length > 0 || !Number.isInteger(group) || !Number.isInteger(foreground)
    ? undefined
    : group > 0 && group === foreground;
};

/** What `ps` says of this process's groups, nothing when it cannot be asked */
function ownGroups(): string {
  try {
    return execFileSync('ps', ['-o', 'pgid=', '-o', 'tpgid=', '-p', String(process.pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000 });
  } catch {
    return '';
  }
}

/** Whether a terminal's Ctrl-C reaches the command by itself: `ps` says so, and when it says nothing, one of the standard streams being a terminal does. */
const inTerminal = (): boolean => inForeground(ownGroups()) ?? [process.stdin, process.stdout, process.stderr].some((stream) => stream.isTTY === true);

/** The command as a process, or why it cannot be one: spawn throws at once on a name it cannot take, an empty one for instance */
function started(program: string, args: string[], env: NodeJS.ProcessEnv): ChildProcess | Error {
  try {
    return spawn(program, args, { stdio: 'inherit', env });
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
}

/**
 * Runs `command` to its end with `env`, the terminal passed through, and resolves with its exit
 * code: 127 when it cannot start, 128 plus the signal's number when a signal ended it. A signal
 * that asks this process to stop is passed on to the command when `passesOn` says so, and this
 * process still waits for the command to end: stopping the wrapper stops the session, and the
 * report comes all the same. A signal it may not pass on (EPERM: the command runs as another
 * user, for instance) is warned of, and the wait goes on: only an error that comes while the
 * command has no pid is a failed start. It stops listening and resolves before it warns of one.
 *
 * It listens for those signals before it starts the command. The command can show that it runs
 * before this process has run the line after spawn(), a loaded system holding this process
 * meanwhile, and a signal that came then would stop this process at once: no report, and the
 * command left running. A signal caught that early is handled once this function has returned,
 * the command known by then. In a terminal, a Ctrl-C that comes before the command exists does
 * nothing: this process catches it and does not pass it on, and the terminal sent it to the
 * foreground before the command was there to get it.
 */
function exitCodeOf(command: string[], env: NodeJS.ProcessEnv, warn: (text: string) => void): Promise<number> {
  const [program = '', ...args] = command;
  return new Promise<number>((resolve) => {
    const running: { child?: ChildProcess } = {};
    const forward = (signal: NodeJS.Signals): void => {
      if (running.child !== undefined && passesOn(signal, signal === 'SIGINT' && inTerminal())) {
        running.child.kill(signal);
      }
    };
    const settle = (code: number): void => {
      for (const signal of STOP_SIGNALS) {
        process.off(signal, forward);
      }
      resolve(code);
    };
    for (const signal of STOP_SIGNALS) {
      process.on(signal, forward);
    }
    const child = started(program, args, env);
    if (child instanceof Error) {
      settle(127);
      warn(`Could not start ${program}: ${child.message}\n`);
      return;
    }
    running.child = child;
    /* Every error, not the first only: one that comes with no listener throws, here out of `forward`, and would end this process */
    child.on('error', (error) => {
      if (child.pid === undefined) {
        settle(127);
        warn(`Could not start ${program}: ${error.message}\n`);
        return;
      }
      warn(`Could not pass the signal on to ${program}, which goes on running: ${error.message}\n`);
    });
    child.once('close', (code, signal) => {
      settle(code ?? 128 + (signal === null ? 0 : constants.signals[signal]));
    });
  });
}

/** Where a run keeps its file and writes its report, how its receiver writes to the file and how long it listens on as it closes: the repository's .telemetry, the terminal, `appendFileSync` and `CLOSE_LISTEN_MS`, unless a test says otherwise */
export type RunOptions = Pick<SinkOptions, 'append' | 'listenMs'> & {
  dir?: string;
  now?: Date;
  write?: (text: string) => void;
  /** Where a run writes its warnings. A run drops an error this throws: see `neverThrowing` */
  warn?: (text: string) => void;
};

const toStdout = (text: string): void => {
  process.stdout.write(text);
};

const toStderr = (text: string): void => {
  process.stderr.write(text);
};

/**
 * `warn`, its errors dropped: a warning that cannot be written is lost, and the run goes on to its
 * report and its exit code. Thrown from the command's 'error' event, its error would end this
 * process with no report written, and leave the command running when the error was the refusal
 * (EPERM) of the signal it tried to pass on; after a failed start there is no command. Thrown in
 * run(), it would leave the session without its report. This catches a throw only: an error that a
 * write reports later comes to the 'error' listener the command line gives each stream. It drops
 * every error of stderr, and a closed pipe's EPIPE on stdout: the report is then lost, nothing can
 * deliver it, and the exit code is still the command's, 127 when it could not start. Another error
 * of stdout it says on stderr, and a 0 becomes 1.
 */
const neverThrowing =
  (warn: (text: string) => void) =>
  (text: string): void => {
    try {
      warn(text);
    } catch {
      /* dropped: the warning is lost, the run goes on */
    }
  };

/** The file of a session started at `now` by the process `pid`: the time first, so that names sort by start, then the pid, which two runs started in the same millisecond do not share */
export const sessionFileName = (now: Date, pid: number): string => `${now.toISOString().replace(/[:.]/g, '-')}-${pid}.jsonl`;

/** What the report says came when nothing did, with the two causes this script cannot tell apart */
const NONE = 'none. If the command is Claude Code, either it sent none or a collector named in its user or managed settings got them';

/** What a session file holds, none when it cannot be read: after a write that failed, the report is of what was kept */
function savedRequests(file: string): ApiRequest[] {
  try {
    return readRequests([file]);
  } catch {
    return [];
  }
}

/** The tool calls a session file holds, none when it cannot be read */
function savedToolCalls(file: string): ToolCall[] {
  try {
    return readToolCalls([file]);
  } catch {
    return [];
  }
}

/**
 * Runs `command` with telemetry on, then writes the report of what it did. Resolves with the
 * command's exit code. When no API request came, the report says what did, which tells a session
 * that made none from a Claude Code that sent nothing.
 */
export async function run(command: string[], options: RunOptions = {}): Promise<number> {
  const { dir = TELEMETRY_DIR, now = new Date(), write = toStdout, append, listenMs } = options;
  const warn = neverThrowing(options.warn ?? toStderr);
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, sessionFileName(now, process.pid));
  const sink = await startSink(file, { append, listenMs });
  const code = await exitCodeOf(command, childEnv(process.env, sink.port), warn);
  await sink.close();

  const failure = sink.failure();
  if (failure !== undefined) {
    warn(`Could not keep every request of this session, so its report is incomplete: ${failure}\n`);
  }
  const requests = savedRequests(file);
  const events = Object.entries(sink.received())
    .map(([name, times]) => `${name} x${times}`)
    .join(', ');
  write(`\n${formatReport(requests, savedToolCalls(file))}`);
  write(requests.length > 0 ? `\nKept in ${path.relative(process.cwd(), file)}\n` : `Events received: ${events || NONE}.\n`);
  return code;
}

/** The command line: `run [--] <command>` measures a command, `report [file ...]` prints the report of the files, or of the last session. Resolves with the exit code. */
export async function main(argv: string[], options: RunOptions = {}): Promise<number> {
  const { dir = TELEMETRY_DIR, write = toStdout, warn = toStderr } = options;
  const [action, ...rest] = argv;
  const command = rest[0] === '--' ? rest.slice(1) : rest;
  if (action === 'run' && command.length > 0) {
    const code = await run(command, options);
    return code;
  }
  if (action === 'report') {
    const files = rest.length > 0 ? rest : [latestFile(dir)].flatMap((file) => file ?? []);
    write(files.length > 0 ? formatReport(readRequests(files), readToolCalls(files)) : 'No session recorded yet: npm run alan records one.\n');
    return 0;
  }
  warn(USAGE);
  return 2;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  /*
   * A write to stdout or stderr returns, and an error it meets comes after, as an 'error' event of
   * the stream. With no listener that event would end this process with code 1 and print
   * "Unhandled 'error' event" on stderr.
   *
   * On stdout, a closed pipe's EPIPE says only that the reader is gone: the report is lost, nothing
   * can deliver it, and this process ends with its own code, the command's, 127 when it could not
   * start, 0 after a report. The session file still holds the requests that came, which
   * `npm run telemetry -- report` prints. Any other error of stdout (a full disk's ENOSPC) is said
   * on stderr, and a 0 becomes 1: a report that could not be written is no success. A command's
   * other codes are kept. The two writes of a report come in one turn of the event loop, and a
   * failing stream reports one error for both.
   *
   * On stderr every error is dropped, as in `neverThrowing`, since there is nowhere to say it: the
   * usage text, main()'s error message, or a warning, after which the run goes on to its report, is
   * lost, and the exit code stays this process's own. With no listener the 1 would come before the
   * report when the warning came first (a failed start; a signal it could not pass on, the command
   * then left running), after it when the requests could not be kept, and in place of the 2 of the
   * usage text or of main()'s error message.
   *
   * `on`, not `once`: a write in a later turn of the event loop fails anew, as the warning of each
   * signal the command may not be sent does. The 0 becomes 1 as this process exits, when main() has
   * ended and every error of stdout has come, whichever came first: Node reads the exit code again
   * after its 'exit' listeners.
   */
  let reportFailed = false;
  process.stderr.on('error', () => {
    /* dropped: there is nowhere to say it, and the exit code stays this process's own */
  });
  process.stdout.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code !== 'EPIPE') {
      reportFailed = true;
      process.stderr.write(`Could not write the report: ${error.message}\n`);
    }
  });
  process.on('exit', (code) => {
    if (reportFailed && code === 0) {
      process.exitCode = 1;
    }
  });
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (err: unknown) => {
      process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
      process.exitCode = 2;
    }
  );
}
