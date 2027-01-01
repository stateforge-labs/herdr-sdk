// Role: every string and number of the herdr-core client in one place: names, environment variables, timings, wire fields, kinds, states and messages.
// Informs HERDR-ADR-0020 (the herdr-core client) and HERDR-ADR-0021 (strings centralized, kinds as objects). Plain data: it imports types only, so the kernel and the errors can import it.
import type { Count, Duration, NonEmptyText, Text } from './kernel.ts';

export const HC_SOCKET_ENV = 'HC_SOCKET' as NonEmptyText;
export const HC_RUNTIME_ENV = 'XDG_RUNTIME_DIR' as NonEmptyText;
export const HC_SESSION_ENV = 'HC_SESSION' as NonEmptyText;
export const HC_DEFAULT_SESSION = 'default' as NonEmptyText;
export const HC_SOCKET_FOLDER = 'herdr-core' as NonEmptyText;
export const HC_RUN_ROOT = '/run/user' as NonEmptyText;
export const HC_SOCKET_SUFFIX = '.sock' as NonEmptyText;
export const HC_GENERATION = 1 as Count;
export const HC_HELLO_METHOD = 'hello' as NonEmptyText;
export const HC_SUBSCRIBE_METHOD = 'events.subscribe' as NonEmptyText;
export const HC_LIST_METHOD = 'terminal.list' as NonEmptyText;
export const HC_GET_METHOD = 'terminal.get' as NonEmptyText;
export const HC_READ_METHOD = 'terminal.read' as NonEmptyText;
export const HC_SEND_METHOD = 'terminal.send' as NonEmptyText;
export const HC_KEYS_METHOD = 'terminal.keys' as NonEmptyText;
export const HC_WAIT_METHOD = 'terminal.wait' as NonEmptyText;
export const HC_RUN_METHOD = 'terminal.run' as NonEmptyText;
export const HC_KILL_METHOD = 'terminal.kill' as NonEmptyText;
export const HC_RM_METHOD = 'terminal.rm' as NonEmptyText;
export const HC_KEEP_METHOD = 'terminal.keep' as NonEmptyText;
export const HC_LABEL_METHOD = 'terminal.label' as NonEmptyText;
export const HC_INTERRUPT_METHOD = 'terminal.interrupt' as NonEmptyText;
export const HC_TEMPLATES_LIST_METHOD = 'templates.list' as NonEmptyText;
export const HC_SERVER_STATUS_METHOD = 'server.status' as NonEmptyText;
export const HC_MACHINE_LIST_METHOD = 'machine.list' as NonEmptyText;
export const HC_MACHINE_EXEC_METHOD = 'machine.exec' as NonEmptyText;
export const HC_FILE_READ_METHOD = 'file.read' as NonEmptyText;
export const HC_FILE_WRITE_METHOD = 'file.write' as NonEmptyText;
export const HC_FILE_EDIT_METHOD = 'file.edit' as NonEmptyText;
export const HC_PUT_METHOD = 'terminal.put' as NonEmptyText;
export const HC_MACHINE_ADD_METHOD = 'machine.add' as NonEmptyText;
export const HC_MACHINE_CONNECT_METHOD = 'machine.connect' as NonEmptyText;
export const HC_MACHINE_RENAME_METHOD = 'machine.rename' as NonEmptyText;
export const HC_MACHINE_RM_METHOD = 'machine.rm' as NonEmptyText;
export const HC_DOC_GET_METHOD = 'doc.get' as NonEmptyText;
export const HC_DOC_SET_METHOD = 'doc.set' as NonEmptyText;
// The JSON-RPC code of a fault for a row the core does not hold (the recorded frame error:-32000:not_found).
export const HC_RPC_NOT_FOUND = -32000;
export const HC_HELLO_TIMEOUT = 5000 as Duration;
export const HC_BACKOFF_BASE = 500 as Duration;
export const HC_BACKOFF_CAP = 15_000 as Duration;
export const HC_BACKOFF_MAX_DOUBLINGS = 20;
export const HC_HEARTBEAT_EVERY = 15_000 as Duration;
export const HC_HEARTBEAT_MISSES = 2 as Count;
export const HC_CALL_TIMEOUT = 10_000 as Duration;
export const HC_DEFAULT_WAIT_SECONDS = 180;
export const HC_DEFAULT_EXEC_SECONDS = 60;
export const HC_DEFAULT_INTERRUPT_SECONDS = 10;
export const HC_SEND_DELIVERY_MS = 65_000;
export const MILLISECONDS_PER_SECOND = 1_000;
export const MAX_TIMER_MS = 2_147_483_647;
export const HC_DOC_MAX_BYTES = 1_048_576;
export const HC_LINE_CAP = 33_554_432 as Count;
export const HC_JSONRPC_VERSION = '2.0';
export const HC_LINE_SEPARATOR = '\n';
export const EMPTY_TEXT = '' as Text;
export const UTF8 = 'utf8';
export const FIRST_CALL_ID = 1;

// The messages the core client puts in an Unknown or an error.
export const CoreText = {
  NoConnection: 'no connection' as Text,
  Closed: 'link closed' as Text,
  Dropped: 'connection dropped' as Text,
  Down: 'the core is down; reconnecting' as Text,
  Connecting: 'connecting' as Text,
  HelloUnreadable: 'hello reply' as Text,
  OddResult: 'a result that is not an object' as Text,
  OddListing: 'terminal.list answered with an unexpected shape' as Text,
  OddTerminal: 'terminal reply answered with an unexpected shape' as Text,
  OddScreen: 'terminal.read answered with no text' as Text,
  OddSend: 'terminal.send answered with an unexpected shape',
  OddKeys: 'terminal.keys answered with an unexpected shape',
  OddWait: 'terminal.wait answered with an unexpected shape',
  OddRun: 'terminal.run answered with an unexpected shape',
  OddRemove: 'terminal.rm answered with an unexpected shape',
  OddInterrupt: 'terminal.interrupt answered with an unexpected shape',
  OddTemplates: 'templates.list answered with an unexpected shape',
  OddStatus: 'server.status answered with an unexpected shape',
  OddMachines: 'machine.list answered with an unexpected shape',
  OddExec: 'machine.exec answered with an unexpected shape',
  OddFileRead: 'file.read answered with an unexpected shape',
  OddFileWrite: 'file.write answered with an unexpected shape',
  OddFileEdit: 'file.edit answered with an unexpected shape',
  OddPut: 'terminal.put answered with an unexpected shape',
  OddMachine: 'machine reply answered with an unexpected shape',
  OddDoc: 'the document reply has an unexpected shape',
  InvalidDoc: 'document value must be JSON and at most 1 MiB, and its version must be a non-negative safe integer',
  InvalidWaitTimeout: 'timeout must be a finite, non-negative duration in seconds supported by the client timer',
  EncodeFailed: 'the request could not be encoded as JSON',
  Generation: (generation: Count): Text => `generation ${generation}` as Text,
  Fault: (reason: Text, message: Text): Text => `${reason}: ${message}` as Text,
  Invariant: (detail: string): string => `a load-time constant was refused: ${detail}`,
} as const;

export const JsType = { Object: 'object', Number: 'number', String: 'string', Boolean: 'boolean' } as const;

export const ResultKind = { Ok: 'ok', Err: 'err' } as const;

export type ResultKind = (typeof ResultKind)[keyof typeof ResultKind];

export const ParseFailureKind = {
  NotAString: 'not-a-string',
  NotANumber: 'not-a-number',
  Empty: 'empty',
  NotAnInteger: 'not-an-integer',
  NotARow: 'not-a-row',
  NotABoolean: 'not-a-boolean',
  OutOfRange: 'out-of-range',
} as const;

export type ParseFailureKind = (typeof ParseFailureKind)[keyof typeof ParseFailureKind];

export const CoreErrorName = { Invariant: 'CoreInvariantError' } as const;

export const UnknownWhy = {
  Timeout: 'timeout',
  Unreadable: 'unreadable',
  Unreachable: 'unreachable',
  NotFound: 'not-found',
  Failed: 'failed',
} as const;

export type UnknownWhy = (typeof UnknownWhy)[keyof typeof UnknownWhy];

// What a call settled as: an answer from the core, or Unknown.
export const OutcomeKind = { Answer: 'answer', Unknown: 'unknown' } as const;

export type OutcomeKind = (typeof OutcomeKind)[keyof typeof OutcomeKind];

// The kinds of a parsed message and of a feed item.
export const HcKind = {
  Reply: 'reply',
  Odd: 'odd',
  Fault: 'fault',
  Event: 'event',
  Heartbeat: 'heartbeat',
  Missed: 'missed',
  Snapshot: 'snapshot',
} as const;

export type HcKind = (typeof HcKind)[keyof typeof HcKind];

// The notification methods the core pushes on a subscription.
export const HcNotificationMethod = { Event: 'event', Heartbeat: 'heartbeat', Missed: 'missed' } as const;

export type HcNotificationMethod = (typeof HcNotificationMethod)[keyof typeof HcNotificationMethod];

// The JSON fields of the core's wire.
export const HcField = {
  JsonRpc: 'jsonrpc',
  Id: 'id',
  Method: 'method',
  Params: 'params',
  Result: 'result',
  Error: 'error',
  Seq: 'seq',
  Terminals: 'terminals',
  Terminal: 'terminal',
  Generation: 'generation',
  Version: 'version',
  Methods: 'methods',
  Code: 'code',
  Message: 'message',
  Data: 'data',
  Kind: 'kind',
  Type: 'type',
  Labels: 'labels',
  All: 'all',
  ChildrenOf: 'children_of',
  Docs: 'docs',
  Caller: 'caller',
  Text: 'text',
  Keys: 'keys',
  If: 'if',
  Wait: 'wait',
  Force: 'force',
  Timeout: 'timeout',
  Children: 'children',
  Output: 'output',
  Started: 'started',
  Turn: 'turn',
  Ended: 'ended',
  Reason: 'reason',
  Status: 'status',
  From: 'from',
  ExitCode: 'exit_code',
  Signal: 'signal',
  Name: 'name',
  On: 'on',
  Value: 'value',
  Argv: 'argv',
  Cwd: 'cwd',
  DieWithParent: 'die_with_parent',
  Display: 'display',
  Env: 'env',
  Keep: 'keep',
  Line: 'line',
  NoNotify: 'no_notify',
  NoParent: 'no_parent',
  OutliveParent: 'outlive_parent',
  Parent: 'parent',
  Rm: 'rm',
  Size: 'size',
  Removed: 'removed',
  Key: 'key',
  Outcome: 'outcome',
  Templates: 'templates',
  Description: 'description',
  Command: 'command',
  Core: 'core',
  Live: 'live',
  Finished: 'finished',
  Holder: 'holder',
  Holders: 'holders',
  InstalledBy: 'installed_by',
  KeepsRunningAfterLogout: 'keeps_running_after_logout',
  LogoutLingerUser: 'logout_linger_user',
  Pid: 'pid',
  UptimeMs: 'uptime_ms',
  Instance: 'instance',
  Current: 'current',
  Machines: 'machines',
  Host: 'host',
  Session: 'session',
  SinceMs: 'since_ms',
  State: 'state',
  Target: 'target',
  Temporary: 'temporary',
  Via: 'via',
  Why: 'why',
  Input: 'input',
  Ms: 'ms',
  Stderr: 'stderr',
  Stdout: 'stdout',
  TimedOut: 'timed_out',
  Truncated: 'truncated',
  Path: 'path',
  Limit: 'limit',
  Offset: 'offset',
  First: 'first',
  Last: 'last',
  Lines: 'lines',
  Bytes: 'bytes',
  Edits: 'edits',
  Old: 'old',
  New: 'new',
  Cols: 'cols',
  Rows: 'rows',
  Bg: 'bg',
  Cell: 'cell',
  Cursor: 'cursor',
  Fg: 'fg',
  Address: 'address',
  Machine: 'machine',
  NewName: 'new_name',
} as const;

export const HcCoreFailureKind = {
  AlreadyAdded: 'already_added',
  Config: 'config',
  EditFailed: 'edit_failed',
  Finished: 'finished',
  HcMissing: 'hc_missing',
  Incompatible: 'incompatible',
  Internal: 'internal',
  InvalidParams: 'invalid_params',
  InvalidTemplate: 'invalid_template',
  Io: 'io',
  Live: 'live',
  MachineUnknown: 'machine_unknown',
  NameTaken: 'name_taken',
  NeedsUpdate: 'needs_update',
  NotFound: 'not_found',
  NotText: 'not_text',
  SpawnFailed: 'spawn_failed',
  Unavailable: 'unavailable',
  Unreachable: 'unreachable',
} as const;
export type HcCoreFailureKind = (typeof HcCoreFailureKind)[keyof typeof HcCoreFailureKind];

export const HcInterruptOutcome = {
  Stopped: 'stopped',
  Exited: 'exited',
  StillWorking: 'still_working',
  Unknown: 'unknown',
} as const;
export type HcInterruptOutcome = (typeof HcInterruptOutcome)[keyof typeof HcInterruptOutcome];

export const HcMachineState = {
  Connecting: 'connecting',
  Connected: 'connected',
  NeedsLogin: 'needs_login',
  Unreachable: 'unreachable',
} as const;
export type HcMachineState = (typeof HcMachineState)[keyof typeof HcMachineState];

export const HcSendCondition = { Idle: 'idle', Working: 'working' } as const;
export type HcSendCondition = (typeof HcSendCondition)[keyof typeof HcSendCondition];

export const HcWaitChildren = { Any: 'any', All: 'all' } as const;
export type HcWaitChildren = (typeof HcWaitChildren)[keyof typeof HcWaitChildren];

export const HcWaitReason = {
  Status: 'status',
  Exit: 'exit',
  Output: 'output',
  Timeout: 'timeout',
  NotStarted: 'not_started',
  Children: 'children',
  Message: 'message',
  Running: 'running',
} as const;
export type HcWaitReason = (typeof HcWaitReason)[keyof typeof HcWaitReason];

export const HcSendFailureKind = {
  NotFound: 'not_found',
  MachineUnknown: 'machine_unknown',
  Finished: 'finished',
  Unavailable: 'unavailable',
  Blocked: 'blocked',
  StatusMismatch: 'status_mismatch',
  InvalidParams: 'invalid_params',
  Config: 'config',
  Cancelled: 'cancelled',
} as const;
export type HcSendFailureKind = (typeof HcSendFailureKind)[keyof typeof HcSendFailureKind];

export const HcDocConflictKind = 'conflict';

export const LinkState = { Idle: 'idle', Connecting: 'connecting', Ready: 'ready', Backoff: 'backoff', Closed: 'closed' } as const;

export type LinkState = (typeof LinkState)[keyof typeof LinkState];

export const EventsPhase = { Waiting: 'waiting', Subscribed: 'subscribed' } as const;

export type EventsPhase = (typeof EventsPhase)[keyof typeof EventsPhase];

export const Life = { Open: 'open', Closed: 'closed' } as const;

export type Life = (typeof Life)[keyof typeof Life];

export const RetryPhase = { Idle: 'idle', Waiting: 'waiting' } as const;

export type RetryPhase = (typeof RetryPhase)[keyof typeof RetryPhase];

// Whether a retry timer keeps the process alive.
export const TimerHold = { HoldsProcess: 'holds-process', LetsProcessEnd: 'lets-process-end' } as const;

export type TimerHold = (typeof TimerHold)[keyof typeof TimerHold];

export const SocketEvent = { Data: 'data', Error: 'error', Close: 'close', Connect: 'connect' } as const;

// The labels herdr puts on a terminal: the tab and the workspace it belongs to.
export const HcLabel = { Tab: 'herdr.tab', Workspace: 'herdr.space' } as const;

// The fields of a terminal row. The status object reuses State for the agent's own state, as the wire does.
export const HcTerminalField = {
  Address: 'address',
  Labels: 'labels',
  State: 'state',
  Status: 'status',
  App: 'app',
  Foreground: 'foreground',
  Pid: 'pid',
  Cwd: 'cwd',
  Title: 'title',
} as const;

// The live state of a terminal row: a finished terminal keeps its row but is no longer live.
export const HcTerminalState = { Live: 'live', Finished: 'finished' } as const;

export type HcTerminalState = (typeof HcTerminalState)[keyof typeof HcTerminalState];

// The types of the core's terminal events. Created, restarted and removed add or drop a row; the others patch one.
export const HcEventType = {
  Created: 'created',
  Restarted: 'restarted',
  Removed: 'removed',
  Foreground: 'foreground',
  Labels: 'labels',
  Title: 'title',
  Status: 'status',
  Keep: 'keep',
  Size: 'size',
  Finished: 'finished',
  Lost: 'lost',
  Turn: 'turn',
  Doc: 'doc',
} as const;

export type HcEventType = (typeof HcEventType)[keyof typeof HcEventType];

// The fields an event's data carries and a row takes over when it is patched.
export const HcPatchField = {
  Foreground: 'foreground',
  Labels: 'labels',
  Title: 'title',
  Status: 'status',
  Reported: 'reported',
  Records: 'records',
  Keep: 'keep',
  Cols: 'cols',
  Rows: 'rows',
  ExitCode: 'exit_code',
  FinishedMs: 'finished_ms',
  Reason: 'reason',
  Signal: 'signal',
  State: 'state',
} as const;

export type HcPatchField = (typeof HcPatchField)[keyof typeof HcPatchField];

// How one delta of a roster step changes the table.
export const RosterChange = { Added: 'added', Changed: 'changed', Removed: 'removed' } as const;

export type RosterChange = (typeof RosterChange)[keyof typeof RosterChange];

// The fields of a terminal.read reply and of its parameters. `lines` is the history above the screen; 0 is the visible screen only.
export const HcReadField = {
  Terminal: 'terminal',
  Lines: 'lines',
  Text: 'text',
  Complete: 'complete',
  How: 'how',
  Why: 'why',
  HiddenFinished: 'hidden_finished',
} as const;

// How terminal.read got its text: the screen, the history, or both stitched (a full-screen app read by scrolling it).
export const HcReadHow = { Screen: 'screen', History: 'history', Stitched: 'stitched' } as const;

export type HcReadHow = (typeof HcReadHow)[keyof typeof HcReadHow];

// Why terminal.read gave only the screen: the agent is working or blocked, or the read failed.
export const HcReadWhy = { Working: 'working', Blocked: 'blocked', Error: 'error' } as const;

export type HcReadWhy = (typeof HcReadWhy)[keyof typeof HcReadWhy];
