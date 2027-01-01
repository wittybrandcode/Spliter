/**
 * Pure Pre-Show System Check evaluator.
 * Combines local studio state with optional live bridge diagnostics (/api/v1/diagnostics)
 * into a concise PASS / WARN / FAIL checklist for the director before going on air.
 */

export type CheckSeverity = 'pass' | 'warn' | 'fail';

export interface PreShowCheckItem {
  id: string;
  label: string;
  detail: string;
  status: CheckSeverity;
}

export interface BridgeDiagnosticsSnapshot {
  ok?: boolean;
  casparConnected?: boolean;
  casparHost?: string;
  casparPort?: number;
  authRequired?: boolean;
  maintenanceMode?: boolean;
  memoryRssBytes?: number;
  osc?: {
    listening?: boolean;
    port?: number;
    packetCount?: number;
    lastError?: string | null;
  };
  failover?: {
    enabled?: boolean;
    activeTarget?: 'main' | 'backup';
    splitBrain?: boolean;
    nodes?: {
      main?: { health?: string; connected?: boolean };
      backup?: { health?: string; connected?: boolean } | null;
    };
  };
  airLog?: {
    fileCount?: number;
    totalBytes?: number;
  };
}

export interface PreShowCheckInput {
  projectName: string;
  bridgeUrl: string;
  bridgeTokenConfigured: boolean;
  onAirLocked: boolean;
  enabledSources: number;
  offlineSources: number;
  missingNameSlots: number;
  diagnostics: BridgeDiagnosticsSnapshot | null;
  diagnosticsError?: string | null;
}

export interface PreShowCheckSummary {
  items: PreShowCheckItem[];
  passCount: number;
  warnCount: number;
  failCount: number;
  ready: boolean;
}

export function evaluatePreShowChecks(input: PreShowCheckInput): PreShowCheckSummary {
  const items: PreShowCheckItem[] = [];

  // 1. Project name / file readiness
  const cleanName = input.projectName.trim();
  items.push({
    id: 'project',
    label: 'هوية المشروع',
    detail: cleanName ? `المشروع الحالي: ${cleanName}` : 'يرجى تسمية المشروع وحفظه كملف .spliter',
    status: cleanName ? 'pass' : 'warn',
  });

  // 2. Active sources & offline signals
  if (input.enabledSources === 0) {
    items.push({
      id: 'sources',
      label: 'مصادر البث النشطة',
      detail: 'لا توجد أي نافذة مفعّلة في المعاينة حالياً.',
      status: 'warn',
    });
  } else if (input.offlineSources > 0) {
    items.push({
      id: 'sources',
      label: 'سلامة إشارات المصادر',
      detail: `يوجد ${input.offlineSources} مصدر منقطع من أصل ${input.enabledSources} مفعّل.`,
      status: 'fail',
    });
  } else {
    items.push({
      id: 'sources',
      label: 'سلامة إشارات المصادر',
      detail: `جميع المصادر المفعّلة (${input.enabledSources}) متصلة وسليمة.`,
      status: 'pass',
    });
  }

  // 3. Lower-third guardrails
  items.push({
    id: 'lower-thirds',
    label: 'بطاقات الأسماء (Lower-Third)',
    detail:
      input.missingNameSlots > 0
        ? `يوجد ${input.missingNameSlots} نافذة مفعّلة مع إظهار البطاقة دون اسم مكتوب.`
        : 'جميع البطاقات الظاهرة تحتوي على أسماء جاهزة للبث.',
    status: input.missingNameSlots > 0 ? 'warn' : 'pass',
  });

  // 4. Bridge diagnostics & CasparCG / OSC / Security / Failover
  if (!input.bridgeUrl.trim()) {
    items.push({
      id: 'bridge',
      label: 'جسر CasparCG / NDI',
      detail: 'عنوان الجسر غير مضبوط (العمل حالياً بوضع المتصفح المستقل).',
      status: 'warn',
    });
  } else if (input.diagnosticsError || !input.diagnostics) {
    items.push({
      id: 'bridge',
      label: 'جسر CasparCG / NDI',
      detail: input.diagnosticsError || 'تعذّر قراءة تشخيص الجسر الحالي.',
      status: 'warn',
    });
  } else {
    const d = input.diagnostics;
    items.push({
      id: 'caspar',
      label: 'خادم CasparCG الرئيسي (AMCP)',
      detail: d.casparConnected
        ? `متصل بـ ${d.casparHost ?? ''}:${d.casparPort ?? 5250}`
        : `غير متصل بـ ${d.casparHost ?? '127.0.0.1'}:${d.casparPort ?? 5250}`,
      status: d.casparConnected ? 'pass' : 'fail',
    });

    items.push({
      id: 'osc',
      label: 'مستقبل الصوت OSC',
      detail: d.osc?.listening
        ? `يعمل على المنفذ UDP ${d.osc.port ?? 6250} (استُقبل ${d.osc.packetCount ?? 0} حزمة)`
        : d.osc?.lastError
          ? `خطأ في OSC: ${d.osc.lastError}`
          : 'مستقبل OSC متوقف أو غير مفعّل.',
      status: d.osc?.listening ? 'pass' : 'warn',
    });

    items.push({
      id: 'security',
      label: 'حماية الجسر (Token و RAW_AMCP)',
      detail:
        d.maintenanceMode
          ? 'تحذير: وضع الصيانة مفعّل ويسمح بأوامر RAW_AMCP.'
          : d.authRequired || input.bridgeTokenConfigured
            ? 'المصادقة مفعّلة وأوامر RAW_AMCP محظورة.'
            : 'الجسر يعمل محلياً دون رمز Token (مناسب لـ Loopback فقط).',
      status: d.maintenanceMode ? 'warn' : d.authRequired || input.bridgeTokenConfigured ? 'pass' : 'warn',
    });

    items.push({
      id: 'airlog',
      label: 'سجل التشغيل (Air-Log)',
      detail: `ملفات السجل: ${d.airLog?.fileCount ?? 0} (${Math.round((d.airLog?.totalBytes ?? 0) / 1024)} KB)`,
      status: 'pass',
    });

    if (d.failover?.enabled) {
      const backupConnected = Boolean(d.failover.nodes?.backup?.connected);
      items.push({
        id: 'failover',
        label: 'الخادم الاحتياطي (Failover)',
        detail: d.failover.splitBrain
          ? 'تحذير: اختلاف حالة التنفيذ بين الرئيسي والاحتياطي (Split-Brain).'
          : backupConnected
            ? `متصل وجاهز (الهدف النشط: ${d.failover.activeTarget ?? 'main'})`
            : 'تم ضبط عنوان الاحتياطي لكنه غير متصل حالياً.',
        status: d.failover.splitBrain ? 'fail' : backupConnected ? 'pass' : 'warn',
      });
    } else {
      items.push({
        id: 'failover',
        label: 'الخادم الاحتياطي (Failover)',
        detail: 'خادم واحد فقط مُعدّ حالياً (يمكن إضافة Backup Host في الإخراج).',
        status: 'warn',
      });
    }
  }

  // 5. On-Air Safe Lock reminder
  items.push({
    id: 'lock',
    label: 'قفل وضع الهواء (On-Air Lock)',
    detail: input.onAirLocked
      ? 'القفل مفعّل لحماية البث من الحذف والتعديل الخاطئ.'
      : 'القفل مفتوح — يُنصح بتفعيله قبل بدء البث المباشر.',
    status: input.onAirLocked ? 'pass' : 'warn',
  });

  let passCount = 0;
  let warnCount = 0;
  let failCount = 0;
  for (const item of items) {
    if (item.status === 'pass') passCount += 1;
    else if (item.status === 'warn') warnCount += 1;
    else failCount += 1;
  }

  return {
    items,
    passCount,
    warnCount,
    failCount,
    ready: failCount === 0,
  };
}
