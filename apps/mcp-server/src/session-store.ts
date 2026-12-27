import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';

export interface McpSessionEntry {
  sessionId: string;
  userId: string;
  transport: StreamableHTTPServerTransport;
  server: McpServer;
  bearerTokenRef: { current: string };
  lastSeenAt: number;
}

export class McpSessionStore {
  private readonly sessions = new Map<string, McpSessionEntry>();

  constructor(private readonly ttlMs: number) {}

  set(entry: McpSessionEntry): void {
    this.pruneExpired();
    this.sessions.set(entry.sessionId, entry);
  }

  get(sessionId: string): McpSessionEntry | undefined {
    const entry = this.sessions.get(sessionId);
    if (!entry) return undefined;
    if (Date.now() - entry.lastSeenAt > this.ttlMs) {
      void this.delete(sessionId);
      return undefined;
    }
    entry.lastSeenAt = Date.now();
    return entry;
  }

  async delete(sessionId: string): Promise<void> {
    const entry = this.sessions.get(sessionId);
    if (!entry) return;
    this.sessions.delete(sessionId);
    try {
      await entry.transport.close();
    } catch {
      // ignore close errors on already-closed transport
    }
    try {
      await entry.server.close();
    } catch {
      // ignore close errors
    }
  }

  async closeAll(): Promise<void> {
    const ids = Array.from(this.sessions.keys());
    await Promise.all(ids.map((id) => this.delete(id)));
  }

  private pruneExpired(): void {
    const now = Date.now();
    for (const [id, entry] of this.sessions.entries()) {
      if (now - entry.lastSeenAt > this.ttlMs) {
        void this.delete(id);
      }
    }
  }

  size(): number {
    return this.sessions.size;
  }
}
