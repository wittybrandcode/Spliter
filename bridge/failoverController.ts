/**
 * Pure Main / Backup CasparCG Failover Controller.
 * Tracks health across primary and hot-standby CasparCG instances, detects
 * split-brain divergence on command execution, and manages automatic or manual failover.
 */

export type CasparNodeId = 'main' | 'backup';
export type CasparNodeHealth = 'ONLINE' | 'DEGRADED' | 'OFFLINE';

export interface NodeSnapshot {
  id: CasparNodeId;
  host: string;
  port: number;
  connected: boolean;
  health: CasparNodeHealth;
  consecutiveFailures: number;
  lastAckAt: string | null;
  lastError: string | null;
}

export interface FailoverStatus {
  enabled: boolean;
  activeTarget: CasparNodeId;
  autoFailover: boolean;
  splitBrain: boolean;
  lastFailoverReason: string | null;
  lastFailoverAt: string | null;
  nodes: {
    main: NodeSnapshot;
    backup: NodeSnapshot | null;
  };
}

export interface FailoverControllerOptions {
  mainHost: string;
  mainPort: number;
  backupHost?: string | null;
  backupPort?: number;
  autoFailover?: boolean;
  failureThreshold?: number;
}

export class FailoverController {
  private readonly enabled: boolean;
  private readonly autoFailover: boolean;
  private readonly failureThreshold: number;
  private activeTarget: CasparNodeId = 'main';
  private splitBrain = false;
  private lastFailoverReason: string | null = null;
  private lastFailoverAt: string | null = null;
  private main: NodeSnapshot;
  private backup: NodeSnapshot | null;

  constructor(options: FailoverControllerOptions) {
    const cleanBackup = (options.backupHost ?? '').trim();
    this.enabled = cleanBackup.length > 0;
    this.autoFailover = Boolean(options.autoFailover);
    this.failureThreshold = Math.max(1, options.failureThreshold ?? 2);
    this.main = {
      id: 'main',
      host: options.mainHost,
      port: options.mainPort,
      connected: false,
      health: 'OFFLINE',
      consecutiveFailures: 0,
      lastAckAt: null,
      lastError: null,
    };
    this.backup = this.enabled
      ? {
          id: 'backup',
          host: cleanBackup,
          port: options.backupPort ?? options.mainPort,
          connected: false,
          health: 'OFFLINE',
          consecutiveFailures: 0,
          lastAckAt: null,
          lastError: null,
        }
      : null;
  }

  private getNode(id: CasparNodeId): NodeSnapshot | null {
    return id === 'main' ? this.main : this.backup;
  }

  public setConnectionState(id: CasparNodeId, connected: boolean, error?: string | null): void {
    const node = this.getNode(id);
    if (!node) return;
    node.connected = connected;
    if (error !== undefined) node.lastError = error;
    if (!connected) {
      node.health = 'OFFLINE';
    } else if (node.consecutiveFailures === 0) {
      node.health = 'ONLINE';
    } else {
      node.health = 'DEGRADED';
    }

    if (this.enabled && this.autoFailover && !connected && id === this.activeTarget) {
      const other: CasparNodeId = id === 'main' ? 'backup' : 'main';
      const otherNode = this.getNode(other);
      if (otherNode?.connected) {
        this.activeTarget = other;
        this.lastFailoverReason = `${id} disconnected`;
        this.lastFailoverAt = new Date().toISOString();
      }
    }
  }

  public recordBatchOutcome(results: { mainOk: boolean; backupOk?: boolean; mainError?: string | null; backupError?: string | null }): void {
    const now = new Date().toISOString();
    if (results.mainOk) {
      this.main.consecutiveFailures = 0;
      this.main.lastAckAt = now;
      this.main.lastError = null;
      this.main.health = this.main.connected ? 'ONLINE' : 'DEGRADED';
    } else {
      this.main.consecutiveFailures += 1;
      if (results.mainError) this.main.lastError = results.mainError;
      this.main.health = this.main.connected ? 'DEGRADED' : 'OFFLINE';
    }

    if (this.backup && typeof results.backupOk === 'boolean') {
      if (results.backupOk) {
        this.backup.consecutiveFailures = 0;
        this.backup.lastAckAt = now;
        this.backup.lastError = null;
        this.backup.health = this.backup.connected ? 'ONLINE' : 'DEGRADED';
      } else {
        this.backup.consecutiveFailures += 1;
        if (results.backupError) this.backup.lastError = results.backupError;
        this.backup.health = this.backup.connected ? 'DEGRADED' : 'OFFLINE';
      }

      // Split-brain occurs when primary and hot-standby disagree on command ACK
      this.splitBrain = results.mainOk !== results.backupOk;

      if (this.autoFailover) {
        const current = this.getNode(this.activeTarget);
        const otherId: CasparNodeId = this.activeTarget === 'main' ? 'backup' : 'main';
        const other = this.getNode(otherId);
        if (
          current &&
          other &&
          current.consecutiveFailures >= this.failureThreshold &&
          other.consecutiveFailures === 0 &&
          other.connected
        ) {
          this.activeTarget = otherId;
          this.lastFailoverReason = `${current.id} reached ${current.consecutiveFailures} consecutive errors`;
          this.lastFailoverAt = now;
        }
      }
    } else {
      this.splitBrain = false;
    }
  }

  public forceTarget(target: CasparNodeId): boolean {
    if (target === 'backup' && !this.backup) return false;
    this.activeTarget = target;
    this.lastFailoverReason = `Manual operator switch to ${target}`;
    this.lastFailoverAt = new Date().toISOString();
    return true;
  }

  public getStatus(): FailoverStatus {
    return {
      enabled: this.enabled,
      activeTarget: this.activeTarget,
      autoFailover: this.autoFailover,
      splitBrain: this.splitBrain,
      lastFailoverReason: this.lastFailoverReason,
      lastFailoverAt: this.lastFailoverAt,
      nodes: {
        main: { ...this.main },
        backup: this.backup ? { ...this.backup } : null,
      },
    };
  }
}
