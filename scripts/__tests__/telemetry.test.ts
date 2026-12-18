// @vitest-environment node
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { appendFileSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { type AddressInfo, connect, createServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import {
  type ApiRequest,
  apiRequestOf,
  childEnv,
  commandsIn,
  eventsOf,
  formatReport,
  groupBy,
  inForeground,
  latestFile,
  main,
  passesOn,
  readRequests,
  readToolCalls,
  run,
  sessionFileName,
  startSink,
  type ToolCall,
  telemetryEnv,
  toolCallOf
} from '../telemetry';

type Value = string | number | boolean;

const anyValue = (value: Value) => {
  if (typeof value === 'string') {
    return { stringValue: value };
  }
  if (typeof value === 'boolean') {
    return { boolValue: value };
  }
  return Number.isInteger(value) ? { intValue: value } : { doubleValue: value };
};

/** A log record as Claude Code sends one: the prefixed name in the body, the bare one in `event.name`, the standard attributes first. */
const record = (event: string, attributes: Record<string, Value> = {}) => ({
  timeUnixNano: '1796582526210000000',
  observedTimeUnixNano: '1796582526210000000',
  body: { stringValue: `claude_code.${event}` },
  attributes: Object.entries({
    'user.id': 'f00d',
    'session.id': 'session-1',
    'terminal.type': 'iTerm.app',
    'event.name': event,
    'event.timestamp': '2026-12-06T18:42:06.210Z',
    ...attributes
  }).map(([key, value]) => ({ key, value: anyValue(value) }))
});

/**
 * The body of a POST to /v1/logs, in the shape Claude Code 2.1.337 sent with
 * OTEL_EXPORTER_OTLP_PROTOCOL=http/json: one resource, one scope, the records.
 */
const exportOf = (...logRecords: unknown[]) => ({
  resourceLogs: [
    {
      resource: { attributes: [{ key: 'service.name', value: { stringValue: 'claude-code' } }] },
      scopeLogs: [{ scope: { name: 'com.anthropic.claude_code.events', version: '2.1.337' }, logRecords }]
    }
  ]
});

/** The attributes of an `api_request` event, as the monitoring reference lists them. */
const apiRequest = (attributes: Record<string, Value> = {}) =>
  record('api_request', {
    model: 'claude-opus-5-5',
    cost_usd: 1.5,
    duration_ms: 4200,
    input_tokens: 1200,
    output_tokens: 800,
    cache_read_tokens: 250000,
    cache_creation_tokens: 30000,
    speed: 'normal',
    query_source: 'repl_main_thread',
    effort: 'xhigh',
    ...attributes
  });

const request = (
  role: string,
  runId: string,
  model: string,
  effort: string,
  [input, output, cacheRead, cacheWrite, costUsd]: [number, number, number, number, number]
): ApiRequest => ({ at: '2026-12-06T18:42:06.210Z', session: 'session-1', role, run: runId, model, effort, input, output, cacheRead, cacheWrite, costUsd });

const OPUS = 'claude-opus-5-5';

const SCRIPT = path.resolve(__dirname, '..', 'telemetry.ts');

/** What a run writes when no event came */
const NOTHING_CAME =
  '\nNo API request recorded.\nEvents received: none. If the command is Claude Code, either it sent none or a collector named in its user or managed settings got them.\n';

const SESSION: ApiRequest[] = [
  request('main', '', OPUS, 'xhigh', [1200, 800, 250000, 30000, 1.5]),
  request('reviewer', 'a1f2', OPUS, 'max', [500, 4000, 60000, 20000, 3]),
  request('main', '', OPUS, 'xhigh', [300, 200, 100000, 0, 0.5]),
  request('dev-content', 'c3d4', OPUS, 'xhigh', [100, 2000, 40000, 5000, 1]),
  request('reviewer', 'b2e3', OPUS, 'max', [400, 3000, 50000, 10000, 2]),
  request('compact', '', 'claude-haiku-5-5', '', [50, 100, 0, 0, 0.01])
];

describe('telemetryEnv', () => {
  it('switches telemetry on and sends the events, as JSON, to the receiver', () => {
    expect(telemetryEnv(4321)).toEqual({
      CLAUDE_CODE_ENABLE_TELEMETRY: '1',
      OTEL_LOGS_EXPORTER: 'otlp',
      OTEL_METRICS_EXPORTER: 'none',
      OTEL_TRACES_EXPORTER: 'none',
      OTEL_EXPORTER_OTLP_PROTOCOL: 'http/json',
      OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:4321',
      OTEL_LOG_TOOL_DETAILS: '1'
    });
  });
});

describe('childEnv', () => {
  it('keeps the environment, without the telemetry settings it held', () => {
    const env = childEnv({ PATH: '/usr/bin', OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: 'https://elsewhere.example/v1/logs', OTEL_LOG_USER_PROMPTS: '1' }, 4321);

    expect(env.PATH).toBe('/usr/bin');
    expect(env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT).toBeUndefined();
    expect(env.OTEL_LOG_USER_PROMPTS).toBeUndefined();
    expect(env.OTEL_EXPORTER_OTLP_ENDPOINT).toBe('http://127.0.0.1:4321');
  });

  it('drops the beta tracing settings, whose endpoint would take the events elsewhere', () => {
    const env = childEnv(
      {
        HOME: '/home/owner',
        ENABLE_BETA_TRACING_DETAILED: '1',
        BETA_TRACING_ENDPOINT: 'https://elsewhere.example',
        CLAUDE_CODE_ENHANCED_TELEMETRY_BETA: '1',
        ENABLE_ENHANCED_TELEMETRY_BETA: '1'
      },
      4321
    );

    expect(Object.keys(env).filter((name) => name.includes('BETA'))).toEqual([]);
    expect(env).toMatchObject({ HOME: '/home/owner', OTEL_TRACES_EXPORTER: 'none', CLAUDE_CODE_ENABLE_TELEMETRY: '1' });
  });
});

describe('passesOn', () => {
  it('passes SIGTERM on always, and SIGINT only when there is no terminal to have sent it to the command already', () => {
    expect([passesOn('SIGTERM', true), passesOn('SIGTERM', false), passesOn('SIGINT', false), passesOn('SIGINT', true)]).toEqual([true, true, true, false]);
  });
});

describe('inForeground', () => {
  it("reads from `ps` whether this process's group is the one its terminal sends Ctrl-C to", () => {
    expect([inForeground(' 4242  4242\n'), inForeground(' 4242   977\n'), inForeground(' 4242    -1\n'), inForeground('4242 0')]).toEqual([true, false, false, false]);
  });

  it('says nothing when `ps` did not answer with two numbers', () => {
    expect([inForeground(''), inForeground('4242'), inForeground('PGID TPGID')]).toEqual([undefined, undefined, undefined]);
  });
});

describe('eventsOf', () => {
  it('reads each record: its name without the prefix, its attributes as plain values', () => {
    const events = eventsOf(exportOf(record('user_prompt', { prompt_length: '30' }), apiRequest()));

    expect(events.map((event) => event.name)).toEqual(['user_prompt', 'api_request']);
    expect(events[0]?.attributes).toMatchObject({ 'session.id': 'session-1', prompt_length: '30' });
    expect(events[1]?.attributes).toMatchObject({ model: 'claude-opus-5-5', cost_usd: 1.5, input_tokens: 1200 });
  });

  it('takes the name from the body when the record has no event.name', () => {
    const bare = { body: { stringValue: 'claude_code.api_request' }, attributes: [{ key: 'model', value: { stringValue: 'claude-opus-5-5' } }] };

    expect(eventsOf(exportOf(bare))).toEqual([{ name: 'api_request', attributes: { model: 'claude-opus-5-5' } }]);
  });

  it('leaves out the attributes that are lists', () => {
    const listed = {
      body: { stringValue: 'claude_code.managed_settings_resolved' },
      attributes: [
        { key: 'managed_settings.sources', value: { arrayValue: { values: [] } } },
        { key: 'custom_base_url', value: { boolValue: false } }
      ]
    };

    expect(eventsOf(exportOf(listed))[0]?.attributes).toEqual({ custom_base_url: false });
  });

  it.each([undefined, null, 'text', 42, {}, { resourceLogs: 'none' }, { resourceLogs: [{ scopeLogs: [{ logRecords: 'none' }] }] }])(
    'finds no event in %j',
    (payload) => {
      expect(eventsOf(payload)).toEqual([]);
    }
  );
});

describe('apiRequestOf', () => {
  const only = (logRecord: unknown) => {
    const [event] = eventsOf(exportOf(logRecord));
    return event === undefined ? undefined : apiRequestOf(event);
  };

  it("keeps the counts and labels of the session's own request, as `main`", () => {
    expect(only(apiRequest())).toEqual({
      at: '2026-12-06T18:42:06.210Z',
      session: 'session-1',
      role: 'main',
      run: '',
      model: 'claude-opus-5-5',
      effort: 'xhigh',
      input: 1200,
      output: 800,
      cacheRead: 250000,
      cacheWrite: 30000,
      costUsd: 1.5
    });
  });

  it('calls `claude -p`, whose requests come from `sdk`, `main` too', () => {
    expect(only(apiRequest({ query_source: 'sdk' }))?.role).toBe('main');
  });

  it("names a subagent's request by its type, and keeps its run", () => {
    const reviewer = only(apiRequest({ 'agent.name': 'reviewer', agent_id: 'a3f2c1b4d5e6f7a80', query_source: 'agent:custom', effort: 'max' }));

    expect(reviewer).toMatchObject({ role: 'reviewer', run: 'a3f2c1b4d5e6f7a80', effort: 'max' });
  });

  it('names any other request by the subsystem that made it', () => {
    expect(only(apiRequest({ query_source: 'compact' }))?.role).toBe('compact');
    expect(only(record('api_request'))?.role).toBe('unknown');
  });

  it('reads counts sent as digit strings, and the cost in millionths when that is the one sent', () => {
    const strings = only(record('api_request', { input_tokens: '1200', output_tokens: '800', cost_usd_micros: 1500000 }));

    expect(strings).toMatchObject({ input: 1200, output: 800, cacheRead: 0, cacheWrite: 0, costUsd: 1.5 });
  });

  it('counts a value that is not a number as none', () => {
    expect(only(record('api_request', { input_tokens: 'many' }))?.input).toBe(0);
  });

  it('is none for another event', () => {
    expect(only(record('api_error', { model: 'claude-opus-5-5' }))).toBeUndefined();
  });
});

describe('commandsIn', () => {
  it('counts the commands a Bash call chains with &&, ||, ;, | and new lines', () => {
    expect(commandsIn('npm test')).toBe(1);
    expect(commandsIn('bd label add x agent:ui && bd update x --claim && bd update x --append-notes "a; b && c"')).toBe(3);
    expect(commandsIn("git status; git diff main...HEAD | head -50 || echo 'none | here'")).toBe(4);
    expect(commandsIn('cd repo\n# a comment\n\nnpm run lint')).toBe(2);
  });

  it('reads the quotes from left to right, so an apostrophe inside double quotes hides no separator', () => {
    expect(commandsIn('echo "don\'t" && git status && echo "it\'s done"')).toBe(3);
    expect(commandsIn('echo "a \\" ; b" && echo \\; && echo \'x"y\' | wc')).toBe(4);
  });

  it('leaves out the body of a heredoc and a line continued with a backslash', () => {
    expect(commandsIn("scripts/pr-review.sh reply 12 - <<'EOF'\nFixed; see a && b\nEOF\ngit push")).toBe(2);
    expect(commandsIn('gh pr view 1 \\\n  --json headRefOid')).toBe(1);
  });

  it('opens a heredoc or a comment only outside quotes', () => {
    expect(commandsIn("rg '<<EOF' scripts\ngit status\ngit diff")).toBe(3);
    expect(commandsIn('echo "# not a comment" && git status # a comment; not a command')).toBe(2);
    expect(commandsIn("cat <<-EOF > a\n\tbody; more\n\tEOF\ncat <<\"END\"\nx && y\nEND\nls")).toBe(3);
    expect(commandsIn('grep x <<< "$text"\ngit status')).toBe(2);
  });
});

describe('toolCallOf', () => {
  const event = (attributes: Record<string, Value>) => eventsOf(exportOf(record('tool_result', attributes)))[0] ?? { name: '', attributes: {} };

  it('keeps the tool, who called it and how many commands a Bash call chained, never the command', () => {
    const call = toolCallOf(event({ tool_name: 'Bash', success: 'true', tool_parameters: JSON.stringify({ bash_command: 'git status && git diff' }) }));

    expect(call).toEqual({ kind: 'tool', at: '2026-12-06T18:42:06.210Z', session: 'session-1', role: 'main', run: '', tool: 'Bash', success: true, commands: 2 });
    expect(JSON.stringify(call)).not.toContain('git');
  });

  it('leaves the role of a subagent the event does not name to its run, and counts no command for another tool', () => {
    expect(toolCallOf(event({ tool_name: 'Read', success: 'false', agent_id: 'a1f2' }))).toMatchObject({ role: '', run: 'a1f2', success: false, commands: 0 });
    expect(toolCallOf(event({ tool_name: 'Edit', 'agent.name': 'dev-ui', agent_id: 'c3d4' }))).toMatchObject({ role: 'dev-ui', commands: 0 });
  });

  it('counts no command for a Bash call whose parameters did not come, and one for an empty command', () => {
    expect(toolCallOf(event({ tool_name: 'Bash' }))?.commands).toBe(0);
    expect(toolCallOf(event({ tool_name: 'Bash', tool_parameters: '{"bash_command":""}' }))?.commands).toBe(1);
  });

  it('is none for another event', () => {
    expect(toolCallOf({ name: 'api_request', attributes: {} })).toBeUndefined();
  });
});

describe('groupBy', () => {
  it('adds up the requests of a key, the most expensive group first', () => {
    const roles = groupBy(SESSION, (each) => [each.role]);

    expect(roles.map((group) => [group.key[0], group.requests, group.costUsd])).toEqual([
      ['reviewer', 2, 5],
      ['main', 2, 2],
      ['dev-content', 1, 1],
      ['compact', 1, 0.01]
    ]);
    expect(roles[0]).toMatchObject({ input: 900, output: 7000, cacheRead: 110000, cacheWrite: 30000 });
  });

  it('puts the group with the most tokens first when no cost came', () => {
    const free = [request('main', '', OPUS, 'xhigh', [10, 10, 0, 0, 0]), request('reviewer', 'a1f2', OPUS, 'max', [10, 500, 0, 0, 0])];

    expect(groupBy(free, (each) => [each.role]).map((group) => group.key[0])).toEqual(['reviewer', 'main']);
  });
});

describe('formatReport', () => {
  it('says so when there is nothing to report', () => {
    expect(formatReport([])).toBe('No API request recorded.\n');
  });

  it('gives the totals, the requests by role, model and effort, then by subagent run', () => {
    expect(formatReport(SESSION)).toBe(
      [
        "6 API requests, 577,650 tokens, $8.01 (Claude Code's estimate at API prices)",
        '',
        'By role',
        'role         model             effort  requests  input  output  cache read  cache write   cost  share',
        'reviewer     claude-opus-5-5   max            2    900   7,000     110,000       30,000  $5.00    62%',
        'main         claude-opus-5-5   xhigh          2  1,500   1,000     350,000       30,000  $2.00    25%',
        'dev-content  claude-opus-5-5   xhigh          1    100   2,000      40,000        5,000  $1.00    12%',
        'compact      claude-haiku-5-5  -              1     50     100           0            0  $0.01     0%',
        'total                                         6  2,550  10,100     500,000       65,000  $8.01   100%',
        '',
        'By subagent run',
        'role         run   requests  input  output  cache read  cache write   cost  share',
        'reviewer     a1f2         1    500   4,000      60,000       20,000  $3.00    37%',
        'reviewer     b2e3         1    400   3,000      50,000       10,000  $2.00    25%',
        'dev-content  c3d4         1    100   2,000      40,000        5,000  $1.00    12%',
        'total                     3  1,000   9,000     150,000       35,000  $6.00    75%',
        ''
      ].join('\n')
    );
  });

  it('has no subagent section for a session that ran none, and no total under a single line', () => {
    expect(formatReport(SESSION.slice(0, 1))).toBe(
      [
        "1 API request, 282,000 tokens, $1.50 (Claude Code's estimate at API prices)",
        '',
        'By role',
        'role  model            effort  requests  input  output  cache read  cache write   cost  share',
        'main  claude-opus-5-5  xhigh          1  1,200     800     250,000       30,000  $1.50   100%',
        ''
      ].join('\n')
    );
  });

  it('shares out the tokens when no cost came', () => {
    const free = [request('main', '', OPUS, 'xhigh', [100, 100, 0, 0, 0]), request('reviewer', 'a1f2', OPUS, 'max', [100, 500, 0, 0, 0])];

    expect(formatReport(free)).toMatch(/^reviewer .* 75%$/m);
  });

  it('adds the tool calls by role and tool, with the commands per Bash call, the role of an unnamed subagent call taken from its run', () => {
    const call = (role: string, runId: string, tool: string, commands: number, success = true): ToolCall => ({
      kind: 'tool',
      at: '2026-12-06T18:42:06.210Z',
      session: 'session-1',
      role,
      run: runId,
      tool,
      success,
      commands
    });
    const tools = [call('main', '', 'Bash', 3), call('main', '', 'Bash', 1), call('', 'a1f2', 'Bash', 4), call('', 'a1f2', 'Read', 0, false), call('', 'zz99', 'Read', 0), call('main', '', 'Agent', 0)];

    expect(formatReport(SESSION, tools).split('\nTool calls: ')[1]).toBe(
      [
        '6 tool calls in 6 API requests, 2.7 commands per Bash call',
        'role      tool   calls  failed  commands/call',
        'main      Bash       2       0            2.0',
        'main      Agent      1       0              -',
        'reviewer  Bash       1       0            4.0',
        'reviewer  Read       1       1              -',
        'subagent  Read       1       0              -',
        ''
      ].join('\n')
    );
    expect(formatReport(SESSION)).not.toContain('Tool calls');
  });

  it('explains `custom`, the name an older Claude Code gives the agents of this repository', () => {
    const hidden = formatReport([request('custom', 'a1f2', OPUS, 'max', [10, 20, 0, 0, 0])]);

    expect(hidden).toContain('`custom` is every agent this repository defines');
    expect(formatReport(SESSION)).not.toContain('`custom`');
  });
});

describe('with a directory', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'telemetry-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  /** What a run or the command line wrote, kept for the test to read */
  const written = () => {
    const texts: string[] = [];
    return {
      write: (text: string) => {
        texts.push(text);
      },
      text: () => texts.join('')
    };
  };

  /** A request to the receiver, over node:http: the test setup replaces the global fetch with a mock. */
  const post = (port: number, route: string, body: string, method = 'POST') =>
    new Promise<{ status: number | undefined; body: string }>((resolve, reject) => {
      const sent = httpRequest({ host: '127.0.0.1', port, path: route, method, headers: { 'content-type': 'application/json' } }, (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => {
          chunks.push(chunk);
        });
        response.on('end', () => {
          resolve({ status: response.statusCode, body: Buffer.concat(chunks).toString('utf8') });
        });
      });
      sent.on('error', reject);
      sent.end(body);
    });

  /** An export as the bytes of its POST, for a test that writes them on a socket itself */
  const rawPost = (body: string): string =>
    `POST /v1/logs HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`;

  /** For a test whose exports are all answered before the receiver closes: none can still be on its way, so closing need not listen on */
  const ANSWERED = { listenMs: 0 };

  /** A command that connects to the receiver on the port of its first argument, sends the bytes of its second and ends without waiting for the answer */
  const SENDS_AND_LEAVES = `const socket = require('node:net').connect(Number(process.argv[1]), '127.0.0.1', () => { socket.end(process.argv[2], () => process.exit(0)); }); socket.on('error', () => process.exit(8));`;

  /**
   * Waits the 30 ms after which a test's export reaches a closing receiver, and says whether the timer came
   * on time, less than 60 ms late. An event loop held up across this timer and the end of the receiver's
   * listening, 100 ms, fires both in the same turn: the export then reaches the receiver as its listening
   * ends, later than the system was ever seen to tell of a connection, and may be lost.
   */
  const waited30msOnTime = async (): Promise<boolean> => {
    const started = performance.now();
    await new Promise((later) => {
      setTimeout(later, 30);
    });
    return performance.now() - started < 90;
  };

  /** What a test says when its last attempt's 30 ms came late too */
  const LATE_THRICE = 'the 30 ms came 60 ms late or more in each of three attempts: the event loop was held up';

  /** Runs `tryOnce` again while its 30 ms came late, three attempts at most, and resolves with what the last attempt gave */
  const untilOnTime = async <Attempt extends { onTime: boolean }>(tryOnce: (attempt: number) => Promise<Attempt>): Promise<Attempt> => {
    let last = await tryOnce(1);
    for (let attempt = 2; attempt <= 3 && !last.onTime; attempt += 1) {
      last = await tryOnce(attempt);
    }
    return last;
  };

  describe('startSink', () => {
    it('keeps one line per API request and per tool call, and nothing of the other events nor of the tool input', async () => {
      const file = path.join(dir, 'session.jsonl');
      const sink = await startSink(file, ANSWERED);
      const sent = exportOf(
        record('user_prompt', { prompt: 'a prompt that must not be kept' }),
        apiRequest(),
        record('tool_result', { tool_name: 'Bash', tool_parameters: '{"bash_command":"a command that must not be kept"}' }),
        apiRequest({ 'agent.name': 'reviewer', agent_id: 'a1f2', effort: 'max' })
      );

      const response = await post(sink.port, '/v1/logs', JSON.stringify(sent));
      await sink.close();

      expect(response).toEqual({ status: 200, body: '{}' });
      expect(sink.received()).toEqual({ user_prompt: 1, api_request: 2, tool_result: 1 });
      const kept = readFileSync(file, 'utf8');
      expect(kept).not.toContain('must not be kept');
      expect(kept).not.toContain('f00d');
      expect(readRequests([file]).map((each) => each.role)).toEqual(['main', 'reviewer']);
      expect(readToolCalls([file])).toMatchObject([{ tool: 'Bash', commands: 1 }]);
    });

    it('appends the exports of a session one after the other', async () => {
      const file = path.join(dir, 'session.jsonl');
      const sink = await startSink(file, ANSWERED);

      await post(sink.port, '/v1/logs', JSON.stringify(exportOf(apiRequest())));
      await post(sink.port, '/v1/logs', JSON.stringify(exportOf(apiRequest({ query_source: 'compact' }))));
      await sink.close();

      expect(readRequests([file]).map((each) => each.role)).toEqual(['main', 'compact']);
    });

    it('has its file from the start, empty', async () => {
      const file = path.join(dir, 'session.jsonl');
      const sink = await startSink(file, ANSWERED);
      await sink.close();

      expect(readFileSync(file, 'utf8')).toBe('');
      expect(sink.failure()).toBeUndefined();
    });

    it('remembers the first write that failed, and goes on answering', async () => {
      const file = path.join(dir, 'session.jsonl');
      const full = () => {
        throw new Error('disk full');
      };
      const sink = await startSink(file, { ...ANSWERED, append: full });

      const response = await post(sink.port, '/v1/logs', JSON.stringify(exportOf(apiRequest())));
      await sink.close();

      expect(response.status).toBe(200);
      expect(sink.failure()).toBe('disk full');
      expect(sink.received()).toEqual({ api_request: 1 });
    });

    it('answers success to what it does not keep, and leaves its file empty', async () => {
      const file = path.join(dir, 'session.jsonl');
      const sink = await startSink(file, ANSWERED);

      const statuses = [
        await post(sink.port, '/v1/metrics', JSON.stringify({ resourceMetrics: [] })),
        await post(sink.port, '/v1/logs', 'not json'),
        await post(sink.port, '/v1/logs', JSON.stringify(exportOf(record('api_error')))),
        await post(sink.port, '/v1/logs', '', 'GET')
      ].map((response) => response.status);
      await sink.close();

      expect(statuses).toEqual([200, 200, 200, 200]);
      expect(sink.received()).toEqual({ api_error: 1 });
      expect(readFileSync(file, 'utf8')).toBe('');
    });

    it('starts on a new line after a write that failed part way, so that the next export is read whole', async () => {
      const file = path.join(dir, 'session.jsonl');
      const calls: string[] = [];
      /* The file's creation is written, the first export only its first 20 characters, the second export whole */
      const fullOnce = (target: string, text: string) => {
        calls.push(text);
        if (calls.length === 2) {
          appendFileSync(target, text.slice(0, 20));
          throw new Error('disk full');
        }
        appendFileSync(target, text);
      };
      const sink = await startSink(file, { ...ANSWERED, append: fullOnce });

      await post(sink.port, '/v1/logs', JSON.stringify(exportOf(apiRequest())));
      await post(sink.port, '/v1/logs', JSON.stringify(exportOf(apiRequest({ query_source: 'compact' }), apiRequest({ 'agent.name': 'reviewer' }))));
      await sink.close();

      expect(sink.failure()).toBe('disk full');
      expect(readRequests([file]).map((each) => each.role)).toEqual(['compact', 'reviewer']);
    });

    it('keeps the export a command sent just before it ended, without waiting for the answer', async () => {
      const file = path.join(dir, 'session.jsonl');
      const sink = await startSink(file);

      await new Promise<void>((sent) => {
        const socket = connect(sink.port, '127.0.0.1', () => {
          socket.end(rawPost(JSON.stringify(exportOf(apiRequest()))), sent);
        });
        socket.on('error', () => undefined);
        socket.resume();
      });
      await sink.close();

      expect(readRequests([file]).map((each) => each.role)).toEqual(['main']);
    });

    it('keeps the export of a connection it hears of only after the command ended', async () => {
      /* The system can tell the receiver of a connection after the end of the command that made it reached the receiver, a turn of its event loop later as a rule, 12 ms at most as measured: here the connection comes 30 ms after closing has begun, well within the default listening */
      const { onTime, roles } = await untilOnTime(async (attempt) => {
        const file = path.join(dir, `session-${attempt}.jsonl`);
        const sink = await startSink(file);

        const closed = sink.close();
        const inTime = await waited30msOnTime();
        const socket = connect(sink.port, '127.0.0.1');
        socket.on('error', () => undefined);
        socket.resume();
        socket.end(rawPost(JSON.stringify(exportOf(apiRequest()))));
        await closed;

        return { onTime: inTime, roles: readRequests([file]).map((each) => each.role) };
      });

      expect(roles, onTime ? undefined : LATE_THRICE).toEqual(['main']);
    });

    it('takes in, once its listening is over, a connection the system told it of while its event loop was held up', async () => {
      const file = path.join(dir, 'session.jsonl');
      const sink = await startSink(file, { listenMs: 0 });
      /* The test goes on from a timers phase, a phase before the check phase, as is the one run() closes from: the listening that closing sets from there cannot end before the command below holds the event loop up in this turn's check phase, and the turn the receiver takes after its listening comes a turn later, once the connection is taken in. This start keeps the receiver as it is green; it is not what fails a receiver that takes its turn before its listening, which fails from any start. From a check phase, as after a setImmediate, the listening can end in the next timers phase, before the command, and its turn then comes right after the command, before the connection is taken in: the export is lost on a slow run */
      await new Promise((tick) => {
        setTimeout(tick, 0);
      });

      /* A command sends its export and ends while the receiver's event loop is held up past the end of the listening: when the loop goes on, the listening ends before the receiver has taken the connection in, and only a turn after the listening takes it in */
      const closed = sink.close();
      await new Promise<void>((held, failed) => {
        setImmediate(() => {
          try {
            execFileSync(process.execPath, ['-e', SENDS_AND_LEAVES, String(sink.port), rawPost(JSON.stringify(exportOf(apiRequest())))], { timeout: 10_000 });
            held();
          } catch (error) {
            failed(error);
          }
        });
      });
      await closed;

      expect(readRequests([file]).map((each) => each.role)).toEqual(['main']);
    });

    it('keeps the export still arriving after it has counted the open connections, within its grace', async () => {
      const file = path.join(dir, 'session.jsonl');
      const sink = await startSink(file, { listenMs: 100, graceMs: 2000 });
      const socket = connect(sink.port, '127.0.0.1');
      socket.on('error', () => undefined);
      socket.resume();
      await once(socket, 'connect');
      const sent = rawPost(JSON.stringify(exportOf(apiRequest())));

      /* The export's last bytes come 300 ms after closing began: once the receiver has listened on and counted the connection, before its grace is over */
      socket.write(sent.slice(0, -10));
      const closed = sink.close();
      await new Promise((later) => {
        setTimeout(later, 300);
      });
      socket.end(sent.slice(-10));
      await closed;

      expect(readRequests([file]).map((each) => each.role)).toEqual(['main']);
    });

    it('waits no longer than its grace for a connection that never finishes its export', async () => {
      const file = path.join(dir, 'session.jsonl');
      const sink = await startSink(file, { graceMs: 50 });
      const socket = connect(sink.port, '127.0.0.1');
      socket.on('error', () => undefined);
      await once(socket, 'connect');
      const gone = new Promise<void>((resolve) => {
        socket.once('close', () => {
          resolve();
        });
      });
      socket.write(rawPost(JSON.stringify(exportOf(apiRequest()))).slice(0, -10));

      await sink.close();
      await gone;

      expect(readFileSync(file, 'utf8')).toBe('');
    });
  });

  describe('readRequests and latestFile', () => {
    it('reads the requests of several files, skipping the lines that are not one', () => {
      const [first, second] = [path.join(dir, 'a.jsonl'), path.join(dir, 'b.jsonl')];
      writeFileSync(first, `${JSON.stringify(SESSION[0])}\nnot json\n{"role":"main","model":"m","input":1}\n${JSON.stringify({ ...SESSION[0], output: null })}\n\n`);
      writeFileSync(second, `${JSON.stringify(SESSION[1])}\n`);

      expect(readRequests([first, second])).toEqual([SESSION[0], SESSION[1]]);
    });

    it('reads the tool calls apart from the requests, skipping the lines that are not one', () => {
      const file = path.join(dir, 'a.jsonl');
      const call: ToolCall = { kind: 'tool', at: 'now', session: 'session-1', role: 'main', run: '', tool: 'Bash', success: true, commands: 2 };
      writeFileSync(file, `${JSON.stringify(SESSION[0])}\n${JSON.stringify(call)}\n${JSON.stringify({ ...call, commands: 'two' })}\n`);

      expect(readToolCalls([file])).toEqual([call]);
      expect(readRequests([file])).toEqual([SESSION[0]]);
    });

    it('finds the newest session file by its name', () => {
      writeFileSync(path.join(dir, '2026-12-06T18-42-06-210Z-977.jsonl'), '');
      writeFileSync(path.join(dir, '2026-12-07T09-00-00-000Z-12.jsonl'), '');
      writeFileSync(path.join(dir, 'notes.txt'), '');

      expect(latestFile(dir)).toBe(path.join(dir, '2026-12-07T09-00-00-000Z-12.jsonl'));
    });

    it('reports the files named on the command line as one session', async () => {
      const [first, second, output] = [path.join(dir, 'a.jsonl'), path.join(dir, 'b.jsonl'), written()];
      writeFileSync(first, `${JSON.stringify(SESSION[0])}\n`);
      writeFileSync(second, `${JSON.stringify(SESSION[1])}\n`);

      expect(await main(['report', first, second], { dir, write: output.write })).toBe(0);
      expect(output.text()).toContain('2 API requests, 366,500 tokens, $4.50');
    });

    it('reports the files named without looking for the last session', async () => {
      const [named, notADirectory, output] = [path.join(dir, 'a.jsonl'), path.join(dir, 'file'), written()];
      writeFileSync(named, `${JSON.stringify(SESSION[0])}\n`);
      writeFileSync(notADirectory, '');

      expect(await main(['report', named], { dir: notADirectory, write: output.write })).toBe(0);
      expect(output.text()).toContain('1 API request, 282,000 tokens, $1.50');
    });

    it('reports the last session when no file is named, and says so when there is none', async () => {
      const [none, last] = [written(), written()];

      expect(await main(['report'], { dir, write: none.write })).toBe(0);
      writeFileSync(path.join(dir, '2026-12-06T18-42-06-210Z-977.jsonl'), `${JSON.stringify(SESSION[0])}\n`);
      writeFileSync(path.join(dir, '2026-12-07T09-00-00-000Z-12.jsonl'), `${JSON.stringify(SESSION[1])}\n`);
      expect(await main(['report'], { dir, write: last.write })).toBe(0);

      expect(none.text()).toBe('No session recorded yet: npm run alan records one.\n');
      expect(last.text()).toContain('1 API request, 84,500 tokens, $3.00');
    });

    it.each([[[]], [['run']], [['run', '--']], [['measure']]])('prints the usage and exits 2 for %j', async (argv) => {
      const warnings = written();

      expect(await main(argv, { dir, warn: warnings.write })).toBe(2);
      expect(warnings.text()).toMatch(/^Usage: /);
    });

    it('finds none in a directory without one, or that does not exist', () => {
      expect(latestFile(dir)).toBeUndefined();
      expect(latestFile(path.join(dir, 'missing'))).toBeUndefined();
    });
  });

  describe('run', () => {
    const NOW = new Date('2026-12-06T18:42:06.210Z');
    const FILE = sessionFileName(NOW, process.pid);

    it('names the file of a session by its start, then by the process that runs it', () => {
      expect(sessionFileName(NOW, 4242)).toBe('2026-12-06T18-42-06-210Z-4242.jsonl');
    });
    const ENV = ['TELEMETRY_TEST_EXPORT', 'OTEL_EXPORTER_OTLP_LOGS_ENDPOINT', 'TELEMETRY_TEST_WATCH_PORT'] as const;

    /** A stand-in for claude: it checks that no telemetry setting of the caller reached it, posts the export it was given to the receiver, and exits 3. */
    const POSTS = `
      if (process.env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT || process.env.CLAUDE_CODE_ENABLE_TELEMETRY !== '1') { process.exit(9); }
      fetch(process.env.OTEL_EXPORTER_OTLP_ENDPOINT + '/v1/logs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: process.env.TELEMETRY_TEST_EXPORT })
        .then(() => process.exit(3), () => process.exit(8));
    `;

    /** The same, posting its export twice, one request after the other. */
    const POSTS_TWICE = `
      const post = () => fetch(process.env.OTEL_EXPORTER_OTLP_ENDPOINT + '/v1/logs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: process.env.TELEMETRY_TEST_EXPORT });
      post().then(post).then(() => process.exit(3), () => process.exit(8));
    `;

    /** A stand-in for claude that writes its receiver's port on a connection to the port of TELEMETRY_TEST_WATCH_PORT, then exits 3: the connection closes as it ends */
    const TELLS_ITS_RECEIVER = `
      const socket = require('node:net').connect(Number(process.env.TELEMETRY_TEST_WATCH_PORT), '127.0.0.1', () => {
        socket.write(new URL(process.env.OTEL_EXPORTER_OTLP_ENDPOINT).port, () => process.exit(3));
      });
      socket.on('error', () => process.exit(8));
    `;

    afterEach(() => {
      for (const name of ENV) {
        delete process.env[name];
      }
    });

    /** How many listeners this process has for the signals a run passes on: a run that has ended leaves none of its own */
    const stopListeners = () => ({ SIGINT: process.listenerCount('SIGINT'), SIGTERM: process.listenerCount('SIGTERM') });

    /** How many listeners this process has for an error of its stdout and of its stderr: only the command line gives them one, see the closed pipe tests */
    const errorListeners = () => ({ stdout: process.stdout.listenerCount('error'), stderr: process.stderr.listenerCount('error') });

    /**
     * The launcher on the command line with `args`, its stdout a pipe or the file descriptor `stdout`, and its `closed` stream, if any, a
     * pipe whose reader is gone: the test closes its end right after spawn(), before the launcher has loaded its script, so that each
     * write the launcher makes there fails, with an EPIPE that comes after the write has returned, not a throw. Resolves, once the
     * launcher has ended and the stream the test reads is all read (stderr, or stdout when stderr is closed), with its exit code, the
     * signal that ended it, and what it wrote to that stream.
     */
    const onCommandLine = async (args: string[], { stdout = 'pipe', closed }: { stdout?: 'pipe' | number; closed?: 'stdout' | 'stderr' } = {}) => {
      const launcher = spawn(process.execPath, ['--import', 'tsx', SCRIPT, ...args], {
        cwd: path.dirname(path.dirname(SCRIPT)),
        env: { ...process.env, TELEMETRY_DIR: dir },
        stdio: ['ignore', stdout, 'pipe']
      });
      onTestFinished(() => {
        launcher.kill('SIGKILL');
      });
      const [shut, read] = closed === 'stderr' ? [launcher.stderr, launcher.stdout] : [closed === 'stdout' ? launcher.stdout : null, launcher.stderr];
      shut?.destroy();
      const chunks: Buffer[] = [];
      read?.on('data', (chunk: Buffer) => {
        chunks.push(chunk);
      });

      const [code, signal] = (await once(launcher, 'close')) as [number | null, NodeJS.Signals | null];

      return { code, signal, written: Buffer.concat(chunks).toString('utf8') };
    };

    const withClosed = (closed: 'stdout' | 'stderr', args: string[]) => onCommandLine(args, { closed });

    /** The launcher on the command line with `args`, its stdout the file `file` opened with `flags`, as `onCommandLine` resolves */
    const withStdoutTo = async (file: string, flags: 'r' | 'w', args: string[]) => {
      const fd = openSync(file, flags);
      try {
        return await onCommandLine(args, { stdout: fd });
      } finally {
        closeSync(fd);
      }
    };

    it('measures the command it runs, reports it, and passes its exit code on', async () => {
      process.env.TELEMETRY_TEST_EXPORT = JSON.stringify(exportOf(apiRequest(), apiRequest({ 'agent.name': 'reviewer', agent_id: 'a1f2', effort: 'max' })));
      process.env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT = 'http://127.0.0.1:9/v1/logs';
      const output = written();

      const code = await run([process.execPath, '-e', POSTS], { ...ANSWERED, dir: path.join(dir, 'made'), now: NOW, write: output.write });

      expect(code).toBe(3);
      expect(readRequests([path.join(dir, 'made', FILE)]).map((each) => each.role)).toEqual(['main', 'reviewer']);
      expect(output.text()).toContain('2 API requests, 564,000 tokens, $3.00');
      expect(output.text()).toContain('By subagent run');
      expect(output.text()).toContain(`Kept in ${path.relative(process.cwd(), path.join(dir, 'made', FILE))}`);
    });

    it('listens on once the command has ended, and keeps an export that reaches the receiver then', async () => {
      const watch = createServer();
      await new Promise<void>((listening) => {
        watch.listen(0, '127.0.0.1', listening);
      });
      process.env.TELEMETRY_TEST_WATCH_PORT = String((watch.address() as AddressInfo).port);

      try {
        const { onTime, roles, report } = await untilOnTime(async (attempt) => {
          /* The export reaches the receiver 30 ms after the command ended, as the system can tell the receiver of the command's last connection only then. The test's timer runs in the receiver's process, beside its listening: see waited30msOnTime for an event loop held up across both */
          const sentLate = (async () => {
            const [told] = (await once(watch, 'connection')) as [Socket];
            const port: Buffer[] = [];
            told.on('data', (chunk: Buffer) => {
              port.push(chunk);
            });
            told.on('error', () => undefined);
            await new Promise((closed) => {
              told.once('close', closed);
            });
            const inTime = await waited30msOnTime();
            const socket = connect(Number(Buffer.concat(port).toString('utf8')), '127.0.0.1');
            socket.on('error', () => undefined);
            socket.resume();
            socket.end(rawPost(JSON.stringify(exportOf(apiRequest()))));
            return inTime;
          })();
          const [output, runDir] = [written(), path.join(dir, String(attempt))];

          const code = await run([process.execPath, '-e', TELLS_ITS_RECEIVER], { dir: runDir, now: NOW, write: output.write });

          expect(code).toBe(3);
          return { onTime: await sentLate, roles: readRequests([path.join(runDir, FILE)]).map((each) => each.role), report: output.text() };
        });

        expect(roles, onTime ? undefined : LATE_THRICE).toEqual(['main']);
        expect(report).toContain('1 API request, 282,000 tokens, $1.50');
      } finally {
        watch.close();
      }
    });

    it('says what came when no API request did', async () => {
      process.env.TELEMETRY_TEST_EXPORT = JSON.stringify(exportOf(record('user_prompt'), record('api_error'), record('api_error')));
      const output = written();

      await run([process.execPath, '-e', POSTS], { ...ANSWERED, dir, now: NOW, write: output.write });

      expect(output.text()).toBe('\nNo API request recorded.\nEvents received: user_prompt x1, api_error x2.\n');
      expect(readFileSync(path.join(dir, FILE), 'utf8')).toBe('');
    });

    it('lets the command finish and says so when the requests cannot be kept', async () => {
      process.env.TELEMETRY_TEST_EXPORT = JSON.stringify(exportOf(apiRequest()));
      mkdirSync(path.join(dir, FILE));
      const [output, warnings] = [written(), written()];

      const code = await run([process.execPath, '-e', POSTS], { ...ANSWERED, dir, now: NOW, write: output.write, warn: warnings.write });

      expect(code).toBe(3);
      expect(warnings.text()).toMatch(/^Could not keep every request of this session, so its report is incomplete: EISDIR/);
      expect(output.text()).toBe('\nNo API request recorded.\nEvents received: api_request x1.\n');
    });

    it('still reports when the requests cannot be kept and its warning throws', async () => {
      process.env.TELEMETRY_TEST_EXPORT = JSON.stringify(exportOf(apiRequest()));
      mkdirSync(path.join(dir, FILE));
      const [output, tried] = [written(), written()];
      const throws = (text: string) => {
        tried.write(text);
        throw new Error('stderr is closed');
      };

      const code = await run([process.execPath, '-e', POSTS], { ...ANSWERED, dir, now: NOW, write: output.write, warn: throws });

      expect(tried.text()).toMatch(/^Could not keep every request of this session/);
      expect(code).toBe(3);
      expect(output.text()).toBe('\nNo API request recorded.\nEvents received: api_request x1.\n');
    });

    it('reports what it kept when a later write fails, and says the report is incomplete', async () => {
      process.env.TELEMETRY_TEST_EXPORT = JSON.stringify(exportOf(apiRequest()));
      const [output, warnings] = [written(), written()];
      const calls: string[] = [];
      /* The file's creation and the first export are written, the second export is not */
      const fillsUp = (file: string, text: string) => {
        calls.push(text);
        if (calls.length > 2) {
          throw new Error('disk full');
        }
        appendFileSync(file, text);
      };

      const code = await run([process.execPath, '-e', POSTS_TWICE], { ...ANSWERED, dir, now: NOW, write: output.write, warn: warnings.write, append: fillsUp });

      expect(code).toBe(3);
      expect(warnings.text()).toBe('Could not keep every request of this session, so its report is incomplete: disk full\n');
      expect(output.text()).toContain('1 API request, 282,000 tokens, $1.50');
    });

    it('makes a session without a request the last session, which `report` then shows', async () => {
      writeFileSync(path.join(dir, '2026-12-05T10-00-00-000Z-977.jsonl'), `${JSON.stringify(SESSION[0])}\n`);
      const [output, report] = [written(), written()];

      await run([process.execPath, '-e', ''], { ...ANSWERED, dir, now: NOW, write: output.write });

      expect(await main(['report'], { dir, write: report.write })).toBe(0);
      expect(report.text()).toBe('No API request recorded.\n');
    });

    it('exits 127 for a command name that cannot be one, the receiver closed and no signal listened for', async () => {
      const [output, warnings, listeners] = [written(), written(), stopListeners()];

      const code = await run([''], { ...ANSWERED, dir, now: NOW, write: output.write, warn: warnings.write });

      expect(code).toBe(127);
      expect(warnings.text()).toMatch(/^Could not start : /);
      expect(output.text()).toBe(NOTHING_CAME);
      expect(stopListeners()).toEqual(listeners);
    });

    it('listens for no signal after a command name that cannot be one, even when its warning throws, and still exits 127 with its report', async () => {
      const [output, listeners] = [written(), stopListeners()];
      const heard: Array<ReturnType<typeof stopListeners>> = [];
      const throws = () => {
        heard.push(stopListeners());
        throw new Error('stderr is closed');
      };

      const code = await run([''], { ...ANSWERED, dir, now: NOW, write: output.write, warn: throws });

      expect(heard).toEqual([listeners]);
      expect(stopListeners()).toEqual(listeners);
      expect(code).toBe(127);
      expect(output.text()).toBe(NOTHING_CAME);
    });

    it('says that nothing came from a command that sent nothing, and listens for no signal once it has ended, nor for an error of stdout or stderr', async () => {
      const [output, listeners, streamListeners] = [written(), stopListeners(), errorListeners()];

      const code = await run([process.execPath, '-e', ''], { ...ANSWERED, dir, now: NOW, write: output.write });

      expect(code).toBe(0);
      expect(output.text()).toBe(NOTHING_CAME);
      expect(stopListeners()).toEqual(listeners);
      /* Only the command line listens for them: see the closed pipe tests below */
      expect(errorListeners()).toEqual(streamListeners);
    });

    it('is what `run -- <command>` on the command line does, but for the listeners it gives stdout and stderr', async () => {
      process.env.TELEMETRY_TEST_EXPORT = JSON.stringify(exportOf(apiRequest()));
      const [output, streamListeners] = [written(), errorListeners()];

      const code = await main(['run', '--', process.execPath, '-e', POSTS], { ...ANSWERED, dir, now: NOW, write: output.write });

      expect(code).toBe(3);
      expect(output.text()).toContain('1 API request, 282,000 tokens, $1.50');
      expect(errorListeners()).toEqual(streamListeners);
    });

    it('gives stdout and stderr no listener when it is imported, nor when it writes to them: only the command line does', async () => {
      const streamListeners = errorListeners();
      const [stdout, stderr] = [vi.spyOn(process.stdout, 'write').mockReturnValue(true), vi.spyOn(process.stderr, 'write').mockReturnValue(true)];
      onTestFinished(() => {
        stdout.mockRestore();
        stderr.mockRestore();
      });
      writeFileSync(path.join(dir, 'a.jsonl'), `${JSON.stringify(SESSION[0])}\n`);

      /* A module imported anew runs its top level again: a listener given there would be one more for each importer, this test's worker included */
      vi.resetModules();
      const fresh = await import('../telemetry');
      /* Written through process.stdout and process.stderr themselves, as the command line writes, not through a test's write and warn */
      const codes = [await fresh.main(['report', path.join(dir, 'a.jsonl')], { dir }), await fresh.main([], { dir })];

      expect(codes).toEqual([0, 2]);
      expect(stdout.mock.calls.map(([text]) => String(text)).join('')).toContain('1 API request, 282,000 tokens, $1.50');
      expect(stderr.mock.calls.map(([text]) => String(text)).join('')).toContain('Usage: telemetry.ts run -- <command>');
      expect(errorListeners()).toEqual(streamListeners);
    });

    describe('stopped by a signal', () => {
      /** A stand-in for claude that says it runs by writing its pid, then waits. The files it writes are named in its environment, so that its code holds no value of the test's. */
      const WAITS = `require('node:fs').writeFileSync(process.env.TELEMETRY_TEST_PID_FILE, String(process.pid)); setTimeout(() => {}, 60000);`;

      /** The same, counting its interrupts first: it ends a moment after the first, so that a second one would be counted. */
      const COUNTS = `let seen = 0; process.on('SIGINT', () => { seen += 1; require('node:fs').writeFileSync(process.env.TELEMETRY_TEST_COUNT_FILE, String(seen)); setTimeout(() => process.exit(0), 500); }); ${WAITS}`;

      /** The same, ending by itself with code 5 once the launcher has been refused twice, or with 6 after a minute: no signal reaches it, see MAY_NOT_SIGNAL */
      const ENDS_AT_SECOND_REFUSAL = `const fs = require('node:fs'); const refused = process.env.TELEMETRY_TEST_REFUSED_FILE; fs.writeFileSync(process.env.TELEMETRY_TEST_PID_FILE, String(process.pid)); setInterval(() => { if (fs.existsSync(refused) && fs.readFileSync(refused, 'utf8') === '2') { process.exit(5); } }, 10); setTimeout(() => process.exit(6), 60000);`;

      /** How long a test waits for the command's pid file: the time a loaded system can take to start the command */
      const PID_FILE_WAIT_MS = 20000;

      /** How long HELD_AFTER_SPAWN holds the launcher at most: longer than the test waits for the pid file, so that a command that writes it just in time still gets its signal during the hold, and under the test's 30 s */
      const HOLD_MS = PID_FILE_WAIT_MS + 5000;

      /**
       * Imported in the launcher before its script: once spawn() has started the command, the launcher is held still, as a loaded system
       * can hold it, until the test has sent its signal, or for HOLD_MS by the clock: the hold starts after the test has begun to wait for
       * the pid file and outlasts that wait, so it lasts until the test sends its signal or has given up. The command writes its pid file
       * meanwhile, so the signal comes before the launcher has run the line after spawn(). The hold sleeps: it uses no CPU. Only spawn() is
       * replaced. When the test's sent file ends the hold, the launcher writes the command's pid in its held file, and only then: the file
       * says that the launcher started its command through spawn() and that the signal came during the hold, so that the window was forced.
       */
      const HELD_AFTER_SPAWN = `data:text/javascript,${encodeURIComponent(`
        import childProcess from 'node:child_process';
        import { existsSync, writeFileSync } from 'node:fs';
        import { syncBuiltinESMExports } from 'node:module';
        const spawn = childProcess.spawn;
        childProcess.spawn = (...args) => {
          const child = spawn(...args);
          const sleep = new Int32Array(new SharedArrayBuffer(4));
          const until = performance.now() + ${HOLD_MS};
          let sent = existsSync(process.env.TELEMETRY_TEST_SENT_FILE);
          while (!sent && performance.now() < until) {
            Atomics.wait(sleep, 0, 0, 10);
            sent = existsSync(process.env.TELEMETRY_TEST_SENT_FILE);
          }
          if (sent) {
            writeFileSync(process.env.TELEMETRY_TEST_HELD_FILE, String(child.pid));
          }
          return child;
        };
        syncBuiltinESMExports();
      `)}`;

      /**
       * Imported in the launcher before its script: the launcher may not signal the command it started, as when the command runs as
       * another user. Only the system call is replaced, to return libuv's EPERM (the negated errno on macOS and Linux): kill() runs as it
       * is and emits its 'error' with the command running. Each refusal is counted in the refused file before kill() emits that error, which
       * runs the launcher's listener at once: a command that ends on that file ends after the launcher has handled the refusal.
       */
      const MAY_NOT_SIGNAL = `data:text/javascript,${encodeURIComponent(`
        import childProcess from 'node:child_process';
        import { writeFileSync } from 'node:fs';
        import { syncBuiltinESMExports } from 'node:module';
        import { constants } from 'node:os';
        const spawn = childProcess.spawn;
        childProcess.spawn = (...args) => {
          const child = spawn(...args);
          let refused = 0;
          child._handle.kill = () => {
            refused += 1;
            writeFileSync(process.env.TELEMETRY_TEST_REFUSED_FILE, String(refused));
            return -constants.errno.EPERM;
          };
          return child;
        };
        syncBuiltinESMExports();
      `)}`;

      /** The pid that `file` holds: 0 until the command has written it */
      const pidIn = (file: string): number => (existsSync(file) ? Number(readFileSync(file, 'utf8')) : 0);

      /** Whether the process whose pid `file` holds runs: not while the file holds none, where `process.kill(0, 0)` would ask about the test's own process group */
      const runs = (file: string): boolean => {
        const pid = pidIn(file);
        if (!Number.isInteger(pid) || pid <= 0) {
          return false;
        }
        try {
          return process.kill(pid, 0);
        } catch {
          return false;
        }
      };

      /**
       * The launcher as its own process, running `command`, in a session of its own: no terminal sends it a Ctrl-C, wherever the tests run.
       * `preload` is imported in the launcher only. With `stderr` 'closed', the launcher's stderr is a pipe whose reader is gone before it
       * writes there: see `withClosed`. When the test ends, passed, failed or timed out, the launcher's process group is killed: the command
       * is in it, and stays in it when the launcher is gone.
       */
      const launched = (command: string, preload?: string, stderr: 'read' | 'closed' = 'read') => {
        const [pidFile, countFile, sentFile, heldFile, refusedFile] = [
          path.join(dir, 'pid'),
          path.join(dir, 'interrupts'),
          path.join(dir, 'sent'),
          path.join(dir, 'held'),
          path.join(dir, 'refused')
        ];
        const preloads = preload === undefined ? [] : ['--import', preload];
        const launcher = spawn(process.execPath, [...preloads, '--import', 'tsx', SCRIPT, 'run', '--', process.execPath, '-e', command], {
          cwd: path.dirname(path.dirname(SCRIPT)),
          env: {
            ...process.env,
            TELEMETRY_DIR: dir,
            TELEMETRY_TEST_PID_FILE: pidFile,
            TELEMETRY_TEST_COUNT_FILE: countFile,
            TELEMETRY_TEST_SENT_FILE: sentFile,
            TELEMETRY_TEST_HELD_FILE: heldFile,
            TELEMETRY_TEST_REFUSED_FILE: refusedFile
          },
          stdio: ['ignore', 'pipe', 'pipe'],
          detached: true
        });
        onTestFinished(() => {
          if (launcher.pid !== undefined) {
            try {
              process.kill(-launcher.pid, 'SIGKILL');
            } catch {
              /* both already gone, which is what the tests expect */
            }
          }
        });
        const [output, warnings]: Buffer[][] = [[], []];
        launcher.stdout.on('data', (chunk: Buffer) => {
          output.push(chunk);
        });
        if (stderr === 'closed') {
          launcher.stderr.destroy();
        } else {
          launcher.stderr.on('data', (chunk: Buffer) => {
            warnings.push(chunk);
          });
        }
        /* Listened for from the start: the launcher's output closes after it ends, once every process that shares it has ended too, the command included */
        const ended = new Promise<[number | null, NodeJS.Signals | null]>((resolve) => {
          launcher.once('exit', (code, signal) => {
            resolve([code, signal]);
          });
        });
        const closed = new Promise<void>((resolve) => {
          launcher.once('close', () => {
            resolve();
          });
        });
        const pidOf = (): number => pidIn(pidFile);
        /** Sends `signal` to the launcher once the command runs, then says so in a file, so that a hold the file ends is one the signal came in */
        const send = async (signal: NodeJS.Signals): Promise<void> => {
          await expect
            .poll(pidOf, { timeout: PID_FILE_WAIT_MS, message: `the command wrote no pid file in ${PID_FILE_WAIT_MS} ms: the launcher did not start it, or not in time` })
            .toBeGreaterThan(0);
          launcher.kill(signal);
          writeFileSync(sentFile, signal);
        };
        return {
          send,
          /** Sends `signal` as `send` does, and resolves with the launcher's exit code once its output is all read. Fails at once when the signal stopped the launcher itself. */
          stoppedBy: async (signal: NodeJS.Signals): Promise<number | null> => {
            await send(signal);
            const [code, killedBy] = await ended;
            expect(killedBy, `${signal} stopped the launcher itself: it was not listening for it, so it left its command running`).toBeNull();
            await closed;
            return code;
          },
          /** How the launcher ended, as soon as it has: its output can stay open after it, held by a command it left running */
          exited: async (): Promise<{ code: number | null; signal: NodeJS.Signals | null }> => {
            const [code, signal] = await ended;
            return { code, signal };
          },
          /** Resolves once the launcher's output is all read */
          outputRead: (): Promise<void> => closed,
          commandRuns: (): boolean => runs(pidFile),
          output: () => Buffer.concat(output).toString('utf8'),
          warnings: () => Buffer.concat(warnings).toString('utf8'),
          interrupts: () => readFileSync(countFile, 'utf8'),
          /** How many times MAY_NOT_SIGNAL has refused the launcher a signal: '0' until the first */
          refusals: (): string => (existsSync(refusedFile) ? readFileSync(refusedFile, 'utf8') : '0'),
          /** Whether the test's signal came while the launcher was held right after it started the command that wrote the pid file: see HELD_AFTER_SPAWN */
          signalledWhileHeld: (): boolean => existsSync(heldFile) && Number(readFileSync(heldFile, 'utf8')) === pidOf()
        };
      };

      it('says that the command runs only once its pid file names a process that runs', () => {
        const pidFile = path.join(dir, 'pid');

        expect(runs(pidFile)).toBe(false);
        writeFileSync(pidFile, '');
        expect(runs(pidFile)).toBe(false);
        writeFileSync(pidFile, String(process.pid));
        expect(runs(pidFile)).toBe(true);
      });

      it('passes SIGTERM on to the command, and still reports', async () => {
        const session = launched(WAITS);

        expect(await session.stoppedBy('SIGTERM')).toBe(143);
        expect(session.commandRuns()).toBe(false);
        expect(session.output()).toBe(NOTHING_CAME);
      }, 30000);

      it('passes SIGINT on once when it has no terminal, and still reports', async () => {
        const session = launched(COUNTS);

        expect(await session.stoppedBy('SIGINT')).toBe(0);
        expect(session.interrupts()).toBe('1');
        expect(session.output()).toBe(NOTHING_CAME);
      }, 30000);

      it('passes on a signal that comes before it has run the line after starting the command, and still reports', async () => {
        const session = launched(COUNTS, HELD_AFTER_SPAWN);

        expect(await session.stoppedBy('SIGINT')).toBe(0);
        expect(session.signalledWhileHeld(), 'the signal did not come while the launcher was held right after it started its command, so it did not come early').toBe(true);
        expect(session.interrupts()).toBe('1');
        expect(session.output()).toBe(NOTHING_CAME);
      }, 30000);

      it('goes on waiting for a command it may not pass a signal on to, says so each time, and exits with its code', async () => {
        const session = launched(ENDS_AT_SECOND_REFUSAL, MAY_NOT_SIGNAL);
        const refused = `Could not pass the signal on to ${process.execPath}, which goes on running: kill EPERM\n`;

        await session.send('SIGTERM');
        await expect.poll(session.warnings, { timeout: 5000, message: 'the launcher did not say that it could not pass the first SIGTERM on' }).toBe(refused);
        expect(await session.stoppedBy('SIGTERM')).toBe(5);
        expect(session.warnings()).toBe(`${refused}${refused}`);
        expect(session.output()).toBe(NOTHING_CAME);
      }, 30000);

      it('goes on waiting for a command it may not pass a signal on to when its stderr is a closed pipe, each warning lost, and exits with its code', async () => {
        const session = launched(ENDS_AT_SECOND_REFUSAL, MAY_NOT_SIGNAL, 'closed');

        await session.send('SIGTERM');
        /* Each refusal's warning fails with an EPIPE of its own: the second signal is sent once the first has been refused, as two sent at once can reach the launcher as one. The wait is the pid file's: a loaded system can hold the launcher that long */
        await expect.poll(session.refusals, { timeout: PID_FILE_WAIT_MS, message: 'the launcher was not refused the first SIGTERM' }).toBe('1');
        await session.send('SIGTERM');

        /* Read as soon as the launcher ends: one that an EPIPE ended early leaves its output open, held by the command */
        expect(await session.exited()).toEqual({ code: 5, signal: null });
        await session.outputRead();
        expect(session.refusals()).toBe('2');
        expect(session.commandRuns()).toBe(false);
        expect(session.output()).toBe(NOTHING_CAME);
      }, 30000);
    });

    it('exits 127 when the command cannot start, and listens for no signal then', async () => {
      const [output, warnings, listeners] = [written(), written(), stopListeners()];

      const code = await run([path.join(dir, 'no-such-program')], { ...ANSWERED, dir, now: NOW, write: output.write, warn: warnings.write });

      expect(code).toBe(127);
      expect(warnings.text()).toMatch(/^Could not start .*no-such-program: /);
      expect(stopListeners()).toEqual(listeners);
    });

    it('exits 127 with its report when the command cannot start, even when its warning throws, and listens for no signal then', async () => {
      const [output, tried, listeners] = [written(), written(), stopListeners()];
      const heard: Array<ReturnType<typeof stopListeners>> = [];
      const throws = (text: string) => {
        tried.write(text);
        heard.push(stopListeners());
        throw new Error('stderr is closed');
      };

      const code = await run([path.join(dir, 'no-such-program')], { ...ANSWERED, dir, now: NOW, write: output.write, warn: throws });

      expect(tried.text()).toMatch(/^Could not start .*no-such-program: /);
      expect(heard).toEqual([listeners]);
      expect(code).toBe(127);
      expect(stopListeners()).toEqual(listeners);
      expect(output.text()).toBe(NOTHING_CAME);
    });

    describe('on the command line, its stderr a closed pipe', () => {
      it('exits 127 with its report when the command cannot start', async () => {
        expect(await withClosed('stderr', ['run', '--', path.join(dir, 'no-such-program')])).toEqual({ code: 127, signal: null, written: NOTHING_CAME });
      }, 30000);

      it("exits 2 after main()'s error message, which is not one of the run's warnings, as after the usage text", async () => {
        /* main() rejects: the file named cannot be read. The command line writes its message to stderr itself */
        const [failed, usage] = await Promise.all([withClosed('stderr', ['report', path.join(dir, 'missing.jsonl')]), withClosed('stderr', [])]);

        expect(failed).toEqual({ code: 2, signal: null, written: '' });
        expect(usage).toEqual({ code: 2, signal: null, written: '' });
      }, 30000);
    });

    describe('on the command line, its stdout a closed pipe: its report is lost', () => {
      it("exits with the command's code, and prints nothing on stderr", async () => {
        expect(await withClosed('stdout', ['run', '--', process.execPath, '-e', 'process.exit(3)'])).toEqual({ code: 3, signal: null, written: '' });
      }, 30000);

      it('exits 127 when the command cannot start, and prints only its warning on stderr', async () => {
        const ended = await withClosed('stdout', ['run', '--', path.join(dir, 'no-such-program')]);

        expect({ code: ended.code, signal: ended.signal }).toEqual({ code: 127, signal: null });
        expect(ended.written).toMatch(/^Could not start [^\n]*no-such-program: [^\n]*ENOENT\n$/);
      }, 30000);

      it('exits 0 after the report of a file, and prints nothing on stderr', async () => {
        writeFileSync(path.join(dir, 'a.jsonl'), `${JSON.stringify(SESSION[0])}\n`);

        expect(await withClosed('stdout', ['report', path.join(dir, 'a.jsonl')])).toEqual({ code: 0, signal: null, written: '' });
      }, 30000);
    });

    describe('on the command line, its stdout failing with an error other than a closed pipe: its report is lost, and it says so', () => {
      /** A file the launcher gets as its stdout for reading only: each write to it fails with EBADF, on macOS as on Linux */
      const readOnly = (): string => {
        const file = path.join(dir, 'read-only');
        writeFileSync(file, '');
        return file;
      };

      const EBADF = 'Could not write the report: EBADF: bad file descriptor, write\n';

      it('exits 1 in place of the 0 of a report', async () => {
        writeFileSync(path.join(dir, 'a.jsonl'), `${JSON.stringify(SESSION[0])}\n`);

        expect(await withStdoutTo(readOnly(), 'r', ['report', path.join(dir, 'a.jsonl')])).toEqual({ code: 1, signal: null, written: EBADF });
      }, 30000);

      it("exits 1 in place of a command's 0, and keeps its other codes", async () => {
        const file = readOnly();

        const [zero, three] = await Promise.all([
          withStdoutTo(file, 'r', ['run', '--', process.execPath, '-e', '']),
          withStdoutTo(file, 'r', ['run', '--', process.execPath, '-e', 'process.exit(3)'])
        ]);

        expect(zero).toEqual({ code: 1, signal: null, written: EBADF });
        expect(three).toEqual({ code: 3, signal: null, written: EBADF });
      }, 30000);

      /* Only where the system has /dev/full, a device every write to which fails with ENOSPC: Linux, CI included */
      it.skipIf(!existsSync('/dev/full'))('says that the disk is full, and exits as it does for any such error', async () => {
        writeFileSync(path.join(dir, 'a.jsonl'), `${JSON.stringify(SESSION[0])}\n`);
        const ENOSPC = 'Could not write the report: ENOSPC: no space left on device, write\n';

        const [report, three] = await Promise.all([
          withStdoutTo('/dev/full', 'w', ['report', path.join(dir, 'a.jsonl')]),
          withStdoutTo('/dev/full', 'w', ['run', '--', process.execPath, '-e', 'process.exit(3)'])
        ]);

        expect(report).toEqual({ code: 1, signal: null, written: ENOSPC });
        expect(three).toEqual({ code: 3, signal: null, written: ENOSPC });
      }, 30000);
    });
  });
});
