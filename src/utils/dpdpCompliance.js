/**
 * YatraAlert — India DPDP Rules 2025 Privacy, Consent & Minimization Utilities
 *
 * Implements:
 *   - Rule 3: Itemized plain-language consent (English, Hindi, Bengali)
 *   - Rule 6: Structured access/security audit logging (1-year retention)
 *   - Rules 7 & 8: Auto-purge of completed trip GPS traces + 48h inactivity erasure notice hook
 *   - Section 9 / Rule 10: Under-18 minor safeguards (verifiable parent/guardian link, no promos/non-essential tracking)
 */

import { storageService } from '../platform/platformAdapter';
import { supabase, isSupabaseConfigured } from './api';

export const DPDP_CONSENT_KEY = 'dpdp_2025_consent_record';
export const DPDP_AUDIT_LOCAL_KEY = 'dpdp_2025_access_audit_log';
export const DPDP_LAST_ACTIVE_KEY = 'dpdp_2025_last_active_at';
export const DPDP_ERASURE_NOTICE_KEY = 'dpdp_2025_erasure_notice';
export const DPDP_ANON_METRICS_KEY = 'dpdp_2025_anon_corridor_metrics';
export const DPDP_CONSENT_VERSION = 'dpdp-2025-v1';

export const DPDP_COPY = Object.freeze({
  en: {
    title: 'Your Privacy & Consent (DPDP 2025)',
    subtitle: 'Please review exactly what personal data YatraAlert uses and why. You can withdraw consent or delete your data anytime in Settings.',
    items: [
      { key: 'gps_active_trips', required: true, title: 'Live GPS (Active Trips Only)', desc: 'Used strictly to power your dynamic destination alarm, route guidance, and Guardian SOS while a trip is active. Raw trip traces auto-purge after completion.' },
      { key: 'profile_name_gender', required: true, title: 'Name & Gender', desc: 'Used only to personalize emergency SOS messages sent to your paired Guardian.' },
      { key: 'emergency_contacts', required: true, title: 'Emergency Contacts & Guardian Link', desc: 'Used only to deliver live SOS coordinates during an active emergency alert.' },
      { key: 'anonymized_corridor_agg', required: false, title: 'Optional: Anonymized Corridor Speed Metrics', desc: 'Helps improve dynamic arrival timing without storing your name or raw GPS trail.' },
    ],
    acceptBtn: 'Save Consent & Continue →',
    declineBtn: 'Exit to Login',
    retentionNote: 'Security access logs are retained for 1 year. Data is protected with encryption in transit (TLS) and at rest (AES-256).',
  },
  hi: {
    title: 'आपकी गोपनीयता और सहमति (DPDP 2025)',
    subtitle: 'कृपया देखें कि YatraAlert कौन सा व्यक्तिगत डेटा और क्यों उपयोग करता है। आप सेटिंग्स में कभी भी सहमति वापस ले सकते हैं या डेटा हटा सकते हैं।',
    items: [
      { key: 'gps_active_trips', required: true, title: 'लाइव GPS (केवल सक्रिय यात्रा के दौरान)', desc: 'डायनेमिक डेस्टिनेशन अलार्म, रूट मार्गदर्शन और SOS के लिए। यात्रा समाप्त होने के बाद कच्चा GPS डेटा स्वतः हटा दिया जाता है।' },
      { key: 'profile_name_gender', required: true, title: 'नाम और लिंग', desc: 'केवल आपके जोड़े गए गार्जियन को भेजे जाने वाले SOS संदेश को व्यक्तिगत बनाने के लिए।' },
      { key: 'emergency_contacts', required: true, title: 'आपातकालीन संपर्क और गार्जियन लिंक', desc: 'केवल आपातकालीन स्थिति में लाइव लोकेशन भेजने के लिए।' },
      { key: 'anonymized_corridor_agg', required: false, title: 'वैकल्पिक: अनाम कॉरिडोर गति मेट्रिक्स', desc: 'आपका नाम या GPS ट्रेस सहेजे बिना ETA सटीकता बेहतर करने में मदद करता है।' },
    ],
    acceptBtn: 'सहमति सहेजें और आगे बढ़ें →',
    declineBtn: 'लॉगिन पर वापस जाएँ',
    retentionNote: 'सुरक्षा ऑडिट लॉग 1 वर्ष तक रखे जाते हैं। आपका डेटा ट्रांसमिशन और स्टोरेज में एन्क्रिप्टेड रहता है।',
  },
  bn: {
    title: 'আপনার গোপনীয়তা ও সম্মতি (DPDP 2025)',
    subtitle: 'YatraAlert কোন ব্যক্তিগত তথ্য কেন ব্যবহার করে তা স্পষ্টভাবে দেখুন। সেটিংস থেকে যেকোনো সময় সম্মতি প্রত্যাহার বা অ্যাকাউন্ট মুছে ফেলতে পারবেন।',
    items: [
      { key: 'gps_active_trips', required: true, title: 'লাইভ GPS (শুধুমাত্র সক্রিয় যাত্রায়)', desc: 'ডায়নামিক অ্যালার্ম, রুট নির্দেশনা ও SOS-এর জন্য। যাত্রা শেষ হলে কাঁচা GPS ট্রেস স্বয়ংক্রিয়ভাবে মুছে যায়।' },
      { key: 'profile_name_gender', required: true, title: 'নাম ও লিঙ্গ', desc: 'শুধুমাত্র আপনার যুক্ত গার্ডিয়ানের কাছে পাঠানো SOS বার্তা সাজাতে ব্যবহৃত হয়।' },
      { key: 'emergency_contacts', required: true, title: 'জরুরি যোগাযোগ ও গার্ডিয়ান লিঙ্ক', desc: 'শুধুমাত্র জরুরি অবস্থায় লাইভ লোকেশন পাঠাতে ব্যবহৃত হয়।' },
      { key: 'anonymized_corridor_agg', required: false, title: 'ঐচ্ছিক: অজ্ঞাত করিডর গতি পরিসংখ্যান', desc: 'আপনার নাম বা GPS ট্রেস সংরক্ষণ না করেই ETA উন্নত করতে সাহায্য করে।' },
    ],
    acceptBtn: 'সম্মতি সংরক্ষণ ও এগিয়ে যান →',
    declineBtn: 'লগইনে ফিরে যান',
    retentionNote: 'নিরাপত্তা অ্যাক্সেস লগ ১ বছর সংরক্ষিত থাকে। তথ্য ট্রানজিটে (TLS) ও স্টোরেজে (AES-256) এনক্রিপ্টেড থাকে।',
  },
});

export function getDpdpConsent() {
  try {
    const raw = storageService.getItem(DPDP_CONSENT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed?.withdrawn_at ? null : parsed;
  } catch {
    return null;
  }
}

export async function logPersonalDataAccess({
  actorId = 'anonymous',
  actorRole = 'traveler',
  subjectUserId = null,
  resource,
  action,
  metadata = {},
}) {
  const retentionUntil = new Date(Date.now() + 365 * 24 * 3600 * 1000).toISOString();
  const entry = {
    actor_id: actorId,
    actor_role: actorRole,
    subject_user_id: subjectUserId || actorId,
    resource,
    action,
    metadata,
    accessed_at: new Date().toISOString(),
    retention_until: retentionUntil,
  };

  console.info('[DPDP_AUDIT]', JSON.stringify(entry));

  try {
    const existingRaw = storageService.getItem(DPDP_AUDIT_LOCAL_KEY);
    const existing = existingRaw ? JSON.parse(existingRaw) : [];
    const pruned = [...existing, entry]
      .filter((r) => Date.parse(r.retention_until) > Date.now())
      .slice(-100);
    storageService.setItem(DPDP_AUDIT_LOCAL_KEY, JSON.stringify(pruned));
  } catch (_e) {
    // non-critical
  }

  if (isSupabaseConfigured) {
    try {
      await supabase.from('dpdp_access_audit_logs').insert([entry]);
    } catch (_e) {
      // Table may not be migrated yet in local dev
    }
  }

  return entry;
}

export async function saveDpdpConsent(consentInput, userId = 'guest') {
  const record = {
    user_id: userId,
    consent_version: DPDP_CONSENT_VERSION,
    language: consentInput.language || 'en',
    gps_active_trips: Boolean(consentInput.gps_active_trips),
    profile_name_gender: Boolean(consentInput.profile_name_gender),
    emergency_contacts: Boolean(consentInput.emergency_contacts),
    anonymized_corridor_agg: Boolean(consentInput.anonymized_corridor_agg),
    is_minor: Boolean(consentInput.is_minor),
    parent_guardian_name: consentInput.parent_guardian_name || null,
    parent_guardian_contact: consentInput.parent_guardian_contact || null,
    parent_consent_verified: Boolean(consentInput.parent_consent_verified),
    consented_at: new Date().toISOString(),
    withdrawn_at: null,
  };

  storageService.setItem(DPDP_CONSENT_KEY, JSON.stringify(record));
  storageService.setItem(DPDP_LAST_ACTIVE_KEY, new Date().toISOString());

  if (isSupabaseConfigured) {
    try {
      await supabase.from('dpdp_consents').insert([record]);
    } catch (_e) {
      // graceful fallback if migration not yet applied
    }
  }

  await logPersonalDataAccess({
    actorId: userId,
    resource: 'dpdp_consents',
    action: 'consent_granted',
    metadata: { version: DPDP_CONSENT_VERSION, language: record.language, is_minor: record.is_minor },
  });

  return record;
}

/**
 * Rules 7 & 8: Auto-purge raw trip GPS trace immediately upon trip completion,
 * optionally preserving only anonymized corridor speed metrics if consented.
 */
export function purgeCompletedTripTrace({ durationMin = null, distanceKm = null, mode = 'road' } = {}) {
  const consent = getDpdpConsent();
  const canKeepAnon = Boolean(consent?.anonymized_corridor_agg) && !consent?.is_minor;

  // Always wipe raw cached GPS coordinates and route bounding metadata
  storageService.removeItem('cached_route');
  storageService.removeItem('offline_route_bounds');

  if (canKeepAnon && durationMin > 0 && distanceKm > 0) {
    try {
      const raw = storageService.getItem(DPDP_ANON_METRICS_KEY);
      const list = raw ? JSON.parse(raw) : [];
      list.push({
        mode,
        avg_speed_kmh: Math.round((Number(distanceKm) / (durationMin / 60)) * 10) / 10,
        bucket_at: new Date().toISOString().slice(0, 13), // hour bucket only — no exact coords/identity
      });
      storageService.setItem(DPDP_ANON_METRICS_KEY, JSON.stringify(list.slice(-50)));
    } catch (_e) {
      // ignore
    }
  }

  return { purgedRawGps: true, keptAnonymizedMetric: canKeepAnon && durationMin > 0 && distanceKm > 0 };
}

/**
 * Rule 8: 48-hour inactivity erasure notice hook.
 */
export function checkInactivityErasureNotice(thresholdDays = 365) {
  const now = Date.now();
  const lastRaw = storageService.getItem(DPDP_LAST_ACTIVE_KEY);
  storageService.setItem(DPDP_LAST_ACTIVE_KEY, new Date(now).toISOString());

  if (!lastRaw) {
    return { noticeRequired: false, scheduledDeletionAt: null };
  }

  const inactiveMs = now - Date.parse(lastRaw);
  if (inactiveMs >= thresholdDays * 24 * 3600 * 1000) {
    const scheduled = new Date(now + 48 * 3600 * 1000).toISOString();
    const notice = {
      notice_sent_at: new Date(now).toISOString(),
      scheduled_for: scheduled,
      reason: 'inactivity_48h_erasure_notice',
    };
    storageService.setItem(DPDP_ERASURE_NOTICE_KEY, JSON.stringify(notice));
    return { noticeRequired: true, scheduledDeletionAt: scheduled };
  }

  const existingNoticeRaw = storageService.getItem(DPDP_ERASURE_NOTICE_KEY);
  if (existingNoticeRaw) {
    try {
      const parsed = JSON.parse(existingNoticeRaw);
      return { noticeRequired: true, scheduledDeletionAt: parsed.scheduled_for };
    } catch {
      return { noticeRequired: false, scheduledDeletionAt: null };
    }
  }

  return { noticeRequired: false, scheduledDeletionAt: null };
}

/**
 * Rule 3: One-tap Withdraw Consent & Delete Account Data.
 */
export async function withdrawConsentAndDeleteData(userId = 'guest') {
  const existing = getDpdpConsent();

  await logPersonalDataAccess({
    actorId: userId,
    resource: 'account',
    action: 'consent_withdrawn_and_deleted',
    metadata: { version: existing?.consent_version || DPDP_CONSENT_VERSION },
  });

  if (isSupabaseConfigured && userId && userId !== 'guest') {
    try {
      await supabase.from('dpdp_consents').insert([
        {
          user_id: userId,
          consent_version: DPDP_CONSENT_VERSION,
          language: existing?.language || 'en',
          gps_active_trips: false,
          profile_name_gender: false,
          emergency_contacts: false,
          anonymized_corridor_agg: false,
          withdrawn_at: new Date().toISOString(),
        },
      ]);
      await supabase.rpc('dpdp_queue_inactivity_erasure', {
        p_user_id: userId,
        p_reason: 'user_withdrew_consent',
      });
    } catch (_e) {
      // graceful fallback
    }
  }

  // Wipe all local personal data immediately
  [
    'userProfile',
    'emergency_contact_phone',
    'searchHistory',
    'saved_favorite_places',
    'cached_route',
    'offline_route_bounds',
    'sosContacts',
    'sosCustomMessage',
    DPDP_CONSENT_KEY,
    DPDP_ANON_METRICS_KEY,
    DPDP_ERASURE_NOTICE_KEY,
    'yatra_persistent_user_uuid',
  ].forEach((k) => storageService.removeItem(k));
  storageService.removeSessionItem('yatra_guest_skipped');

  return { deleted: true, withdrawnAt: new Date().toISOString() };
}

/**
 * Section 9 / Rule 10: Minor protection gate.
 * Disables non-essential tracking and promotional banners for users under 18.
 */
export function isMinorProfile(userProfile) {
  const consent = getDpdpConsent();
  return Boolean(userProfile?.isMinor || consent?.is_minor);
}

export function isNonEssentialTrackingAllowed(userProfile) {
  if (isMinorProfile(userProfile)) return false;
  const consent = getDpdpConsent();
  return Boolean(consent?.anonymized_corridor_agg);
}
