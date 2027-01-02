/**
 * Pure domain helpers for the First-Run CasparCG Setup Wizard.
 * Keeps validation, URL conversion, and ready-to-use CasparCG XML generation
 * decoupled from React components and fully unit-tested.
 */

export const FIRST_RUN_DISMISSED_KEY = 'spliter-first-run-setup-dismissed';

export interface CasparSetupInput {
  casparHost: string;
  casparPort: number;
  casparChannel: number;
  fps?: 25 | 30 | 50 | 60;
}

export interface CasparSetupValidationResult {
  valid: boolean;
  error?: string;
}

export function validateCasparSetupInput(
  input: CasparSetupInput,
): CasparSetupValidationResult {
  const host = (input.casparHost ?? '').trim();
  if (!host || host.length > 128 || /\s/.test(host)) {
    return { valid: false, error: 'أدخل عنوان IP أو اسم مضيف صالح لـ CasparCG (بدون مسافات).' };
  }
  if (!Number.isInteger(input.casparPort) || input.casparPort < 1 || input.casparPort > 65535) {
    return { valid: false, error: 'منفذ AMCP يجب أن يكون رقماً صحيحاً بين 1 و 65535.' };
  }
  if (
    !Number.isInteger(input.casparChannel) ||
    input.casparChannel < 1 ||
    input.casparChannel > 16
  ) {
    return { valid: false, error: 'قناة CasparCG يجب أن تكون بين 1 و 16.' };
  }
  return { valid: true };
}

export function wsUrlToHttpBase(wsUrl: string): string | null {
  const clean = (wsUrl ?? '').trim();
  if (!clean) return null;
  try {
    const parsed = new URL(clean);
    if (parsed.protocol === 'ws:') parsed.protocol = 'http:';
    else if (parsed.protocol === 'wss:') parsed.protocol = 'https:';
    else if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    parsed.pathname = '';
    parsed.search = '';
    parsed.hash = '';
    return parsed.toString().replace(/\/$/, '');
  } catch {
    return null;
  }
}

export function shouldAutoOpenFirstRunSetup(options: {
  isDesktop: boolean;
  dismissed: boolean;
  welcomeOpen: boolean;
  casparConnected: boolean;
}): boolean {
  if (!options.isDesktop) return false;
  if (options.dismissed) return false;
  if (options.welcomeOpen) return false;
  if (options.casparConnected) return false;
  return true;
}

export function buildCasparMultiNdiXml(options?: {
  amcpPort?: number;
  oscPort?: number;
  fps?: 25 | 30 | 50 | 60;
}): string {
  const amcpPort =
    options?.amcpPort && Number.isInteger(options.amcpPort) ? options.amcpPort : 5250;
  const oscPort =
    options?.oscPort && Number.isInteger(options.oscPort) ? options.oscPort : 6250;
  const fps = options?.fps ?? 50;
  const videoMode = `1080p${fps}00`;

  return `<?xml version="1.0" encoding="utf-8"?>
<!-- SPLITER Broadcast Studio — Multi-Port NDI CasparCG 2.4+ Config -->
<configuration>
  <paths>
    <media-path>media/</media-path>
    <log-path>log/</log-path>
    <data-path>data/</data-path>
    <template-path>template/</template-path>
  </paths>

  <lock-clear-phrase>secret</lock-clear-phrase>

  <channels>
    <!-- CH1: Main Program Mix (SPLITER-PGM) -->
    <channel>
      <video-mode>${videoMode}</video-mode>
      <consumers>
        <screen>
          <device>1</device>
          <name>Spliter PGM Monitor</name>
          <width>1280</width>
          <height>720</height>
        </screen>
        <ndi>
          <name>SPLITER-PGM</name>
          <allow-fields>false</allow-fields>
        </ndi>
      </consumers>
    </channel>

    <!-- CH2: Transparent Alpha Overlay (SPLITER-OVERLAY) -->
    <channel>
      <video-mode>${videoMode}</video-mode>
      <straight-alpha-output>true</straight-alpha-output>
      <consumers>
        <ndi>
          <name>SPLITER-OVERLAY</name>
          <allow-fields>false</allow-fields>
        </ndi>
      </consumers>
    </channel>

    <!-- CH3: Clean Preview Feed (SPLITER-PVW) -->
    <channel>
      <video-mode>${videoMode}</video-mode>
      <consumers>
        <ndi>
          <name>SPLITER-PVW</name>
          <allow-fields>false</allow-fields>
        </ndi>
      </consumers>
    </channel>
  </channels>

  <controllers>
    <tcp>
      <port>${amcpPort}</port>
      <protocol>AMCP</protocol>
    </tcp>
  </controllers>

  <osc>
    <default-port>${oscPort}</default-port>
    <predefined-clients>
      <predefined-client>
        <address>127.0.0.1</address>
        <port>${oscPort}</port>
      </predefined-client>
    </predefined-clients>
  </osc>
</configuration>
`;
}

export function readFirstRunDismissed(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem(FIRST_RUN_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeFirstRunDismissed(dismissed: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(FIRST_RUN_DISMISSED_KEY, dismissed ? '1' : '0');
  } catch {
    // Ignore storage errors
  }
}
