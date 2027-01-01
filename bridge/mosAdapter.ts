import net from 'node:net';

/**
 * Safe, zero-dependency MOS 2.8.x Protocol TCP Adapter for NRCS newsrooms
 * (Octopus / iNEWS / ENPS).
 *
 * Security design:
 *  - Disabled unless `MOS_ENABLED=1`
 *  - Strict XML frame size cap (`256 KB`) and max pending rundowns cap (`20`)
 *  - Zero external XML parser (immune to XXE / entity expansion attacks)
 *  - Human-in-the-loop: incoming rundowns are queued for operator approval before air
 */

export interface MosCueItem {
  id: string;
  title: string;
  note?: string;
}

export interface MosRundownPacket {
  id: string;
  roId: string;
  roSlug: string;
  receivedAt: string;
  action: 'create' | 'replace' | 'story' | 'delete';
  stories: MosCueItem[];
}

export interface MosAdapterOptions {
  host: string;
  port: number;
  maxPending?: number;
  onRundown?: (packet: MosRundownPacket) => void;
  onLog?: (level: 'info' | 'warn', message: string) => void;
}

const MAX_MOS_BUFFER_BYTES = 262_144; // 256 KB per TCP connection
const DEFAULT_MAX_PENDING = 20;

function stripControls(raw: string, maxLen = 160): string {
  return raw
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function extractTag(xml: string, tag: string): string {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const m = re.exec(xml);
  return m ? stripControls(m[1].replace(/<[^>]+>/g, ' ')) : '';
}

function extractAllBlocks(xml: string, tag: string): string[] {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'gi');
  const blocks: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(xml)) !== null) {
    blocks.push(match[1]);
    if (blocks.length >= 200) break;
  }
  return blocks;
}

/**
 * Pure MOS XML message parser (rejects DTD/ENTITY declarations safely).
 */
export function parseMosXmlMessage(
  rawXml: string,
  nowIso = new Date().toISOString(),
): { packet: MosRundownPacket | null; messageId: string; ackStatus: 'ACK' | 'NACK' } {
  if (!rawXml || rawXml.length > MAX_MOS_BUFFER_BYTES) {
    return { packet: null, messageId: '0', ackStatus: 'NACK' };
  }
  // Explicitly reject DTD / ENTITY declarations (XXE defense-in-depth)
  if (/<!(?:DOCTYPE|ENTITY)/i.test(rawXml)) {
    return { packet: null, messageId: '0', ackStatus: 'NACK' };
  }

  const messageId = extractTag(rawXml, 'messageID') || '0';
  if (/<heartbeat\b/i.test(rawXml)) {
    return { packet: null, messageId, ackStatus: 'ACK' };
  }

  const isCreate = /<roCreate\b/i.test(rawXml);
  const isReplace = /<roReplace\b/i.test(rawXml);
  const isStory = /<roStorySend\b/i.test(rawXml);
  const isDelete = /<roDelete\b/i.test(rawXml);

  if (!isCreate && !isReplace && !isStory && !isDelete) {
    return { packet: null, messageId, ackStatus: 'ACK' };
  }

  const roId = extractTag(rawXml, 'roID') || `RO-${Date.now()}`;
  const roSlug = extractTag(rawXml, 'roSlug') || roId;
  const storyBlocks = extractAllBlocks(rawXml, 'story');

  const stories: MosCueItem[] = storyBlocks
    .map((block, idx) => {
      const id = extractTag(block, 'storyID') || `story-${idx + 1}`;
      const title =
        extractTag(block, 'storySlug') ||
        extractTag(block, 'itemSlug') ||
        `فقرة ${idx + 1}`;
      const note = extractTag(block, 'storyBody') || extractTag(block, 'itemEdDur');
      return {
        id,
        title,
        ...(note ? { note: note.slice(0, 240) } : {}),
      };
    })
    .filter((s) => s.title.length > 0);

  // Fallback for single roStorySend without wrapping <story> tag
  if (isStory && stories.length === 0) {
    const slug = extractTag(rawXml, 'storySlug');
    if (slug) {
      stories.push({
        id: extractTag(rawXml, 'storyID') || `story-1`,
        title: slug,
        ...(extractTag(rawXml, 'storyBody') ? { note: extractTag(rawXml, 'storyBody').slice(0, 240) } : {}),
      });
    }
  }

  const action: MosRundownPacket['action'] = isDelete
    ? 'delete'
    : isReplace
      ? 'replace'
      : isStory
        ? 'story'
        : 'create';

  return {
    messageId,
    ackStatus: 'ACK',
    packet: {
      id: `mos-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      roId,
      roSlug,
      receivedAt: nowIso,
      action,
      stories,
    },
  };
}

export function buildMosAckXml(roId: string, messageId: string, status: 'ACK' | 'NACK' = 'ACK'): string {
  const safeRo = roId.replace(/[<>&"']/g, '');
  const safeMsg = messageId.replace(/[<>&"']/g, '');
  return `<mos><mosID>SPLITER.NRCS</mosID><ncsID>NRCS</ncsID><messageID>${safeMsg}</messageID><roAck><roID>${safeRo}</roID><roStatus>${status}</roStatus></roAck></mos>\r\n`;
}

export class MosTcpAdapter {
  private server: net.Server | null = null;
  private readonly pending: MosRundownPacket[] = [];
  private readonly maxPending: number;
  public listening = false;
  public lastError: string | null = null;
  public receivedCount = 0;

  constructor(private readonly options: MosAdapterOptions) {
    this.maxPending = options.maxPending ?? DEFAULT_MAX_PENDING;
  }

  public start(): void {
    if (this.server) return;
    try {
      const srv = net.createServer((socket) => {
        let buffer = '';
        socket.setTimeout(30_000);

        socket.on('data', (chunk: Buffer) => {
          buffer += chunk.toString('utf8');
          if (buffer.length > MAX_MOS_BUFFER_BYTES) {
            this.options.onLog?.('warn', 'MOS TCP frame exceeded 256KB limit; closing connection');
            socket.destroy();
            return;
          }

          let endIdx = buffer.toLowerCase().indexOf('</mos>');
          while (endIdx !== -1) {
            const frame = buffer.slice(0, endIdx + 6);
            buffer = buffer.slice(endIdx + 6);
            const result = parseMosXmlMessage(frame);
            const roId = result.packet?.roId ?? '0';
            if (result.packet) {
              this.receivedCount += 1;
              this.pending.unshift(result.packet);
              if (this.pending.length > this.maxPending) {
                this.pending.length = this.maxPending;
              }
              this.options.onRundown?.(result.packet);
            }
            socket.write(buildMosAckXml(roId, result.messageId, result.ackStatus));
            endIdx = buffer.toLowerCase().indexOf('</mos>');
          }
        });

        socket.on('error', () => {
          socket.destroy();
        });
        socket.on('timeout', () => {
          socket.destroy();
        });
      });

      srv.on('error', (err) => {
        this.listening = false;
        this.lastError = err.message;
        this.options.onLog?.('warn', `MOS TCP error (${this.options.host}:${this.options.port}): ${err.message}`);
      });

      srv.listen(this.options.port, this.options.host, () => {
        this.listening = true;
        this.lastError = null;
        this.options.onLog?.('info', `MOS TCP listener bound to tcp://${this.options.host}:${this.options.port}`);
      });

      this.server = srv;
    } catch (err) {
      this.listening = false;
      this.lastError = err instanceof Error ? err.message : String(err);
      this.options.onLog?.('warn', `MOS TCP failed to start: ${this.lastError}`);
    }
  }

  public stop(): void {
    if (!this.server) return;
    try {
      this.server.close();
    } catch {
      // Ignore close race
    }
    this.server = null;
    this.listening = false;
  }

  public getPending(): MosRundownPacket[] {
    return this.pending.map((p) => ({ ...p, stories: p.stories.map((s) => ({ ...s })) }));
  }

  public dismiss(id: string): boolean {
    const idx = this.pending.findIndex((p) => p.id === id);
    if (idx === -1) return false;
    this.pending.splice(idx, 1);
    return true;
  }

  public getStatus() {
    return {
      listening: this.listening,
      host: this.options.host,
      port: this.options.port,
      receivedCount: this.receivedCount,
      pendingCount: this.pending.length,
      lastError: this.lastError,
    };
  }
}
