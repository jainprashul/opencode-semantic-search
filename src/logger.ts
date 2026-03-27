export type LogLevel = "debug" | "info" | "warn" | "error";

interface AppLogClient {
  app?: {
    log?: (entry: {
      body: {
        service: string;
        level: LogLevel;
        message: string;
        extra?: Record<string, unknown>;
      };
    }) => Promise<unknown>;
  };
}

interface LoggerOptions {
  enabled: boolean;
  level: LogLevel;
  verbosePaths?: string[];
  client?: AppLogClient;
}

interface LogPayload {
  message: string;
  extra?: Record<string, unknown>;
}

const levelWeight: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40
};

function normalizeError(error: unknown): { name?: string; message: string; stack?: string } {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
      stack: error.stack
    };
  }
  if (typeof error === "string") return { message: error };
  return { message: "Unknown error", stack: JSON.stringify(error) };
}

function pickPath(extra?: Record<string, unknown>): string | undefined {
  const candidate = extra?.filePath ?? extra?.path;
  return typeof candidate === "string" ? candidate : undefined;
}

export interface Logger {
  debug(scope: string, payload: LogPayload): Promise<void>;
  info(scope: string, payload: LogPayload): Promise<void>;
  warn(scope: string, payload: LogPayload): Promise<void>;
  error(scope: string, payload: LogPayload & { error?: unknown }): Promise<void>;
}

export function createLogger(options: LoggerOptions): Logger {
  const verbosePaths = options.verbosePaths ?? [];
  const appRef = options.client?.app;
  const emitAppLog = appRef?.log?.bind(appRef);

  function shouldLog(level: LogLevel, extra?: Record<string, unknown>): boolean {
    if (!options.enabled) return false;
    if (levelWeight[level] < levelWeight[options.level]) return false;
    if (level !== "debug" || verbosePaths.length === 0) return true;
    const path = pickPath(extra);
    if (!path) return true;
    return verbosePaths.some((prefix) => path.startsWith(prefix));
  }

  async function emit(level: LogLevel, scope: string, payload: LogPayload & { error?: unknown }): Promise<void> {
    const errorDetails = payload.error ? normalizeError(payload.error) : undefined;
    const extra = {
      scope,
      ...(payload.extra ?? {}),
      ...(errorDetails ? { error: errorDetails } : {})
    };

    if (!shouldLog(level, extra)) return;

    const message = `[${scope}] ${payload.message}`;
    if (emitAppLog) {
      await emitAppLog({
        body: {
          service: "opencode-semantic-search",
          level,
          message,
          extra
        }
      });
      return;
    }

    const sink = level === "error" ? console.error : level === "warn" ? console.warn : console.log;
    sink(JSON.stringify({ service: "opencode-semantic-search", level, message, extra }));
  }

  return {
    debug: (scope, payload) => emit("debug", scope, payload),
    info: (scope, payload) => emit("info", scope, payload),
    warn: (scope, payload) => emit("warn", scope, payload),
    error: (scope, payload) => emit("error", scope, payload)
  };
}

export const noopLogger: Logger = {
  async debug() {},
  async info() {},
  async warn() {},
  async error() {}
};
