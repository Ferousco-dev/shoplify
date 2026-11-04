"use client";

/**
 * Browser-side FCM registration. Reads the Firebase web config from
 * NEXT_PUBLIC_FIREBASE_CONFIG (the JSON from Firebase console → project
 * settings → web app) + NEXT_PUBLIC_FIREBASE_VAPID_KEY (Cloud Messaging →
 * web push certificates). Returns the device token, or a reason string.
 */

export function pushConfigured(): boolean {
  return !!(process.env.NEXT_PUBLIC_FIREBASE_CONFIG && process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY);
}

export async function enablePushNotifications(): Promise<{ ok: boolean; message: string }> {
  try {
    const rawCfg = process.env.NEXT_PUBLIC_FIREBASE_CONFIG;
    const vapidKey = process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY;
    if (!rawCfg || !vapidKey) {
      return { ok: false, message: "Push is not configured yet (Firebase keys missing)." };
    }
    if (!("Notification" in window) || !("serviceWorker" in navigator)) {
      return { ok: false, message: "This browser does not support push notifications." };
    }
    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
      return { ok: false, message: "Notification permission was not granted." };
    }

    const config = JSON.parse(rawCfg) as Record<string, string>;
    const qs = new URLSearchParams({
      apiKey: config.apiKey ?? "",
      authDomain: config.authDomain ?? "",
      projectId: config.projectId ?? "",
      messagingSenderId: config.messagingSenderId ?? "",
      appId: config.appId ?? "",
    });
    const registration = await navigator.serviceWorker.register(`/firebase-messaging-sw.js?${qs}`);

    const { initializeApp } = await import("firebase/app");
    const { getMessaging, getToken } = await import("firebase/messaging");
    const app = initializeApp(config);
    const messaging = getMessaging(app);
    const token = await getToken(messaging, { vapidKey, serviceWorkerRegistration: registration });
    if (!token) return { ok: false, message: "Could not get a push token." };

    const res = await fetch("/api/hub/push-tokens", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    });
    if (!res.ok) {
      const b = await res.json().catch(() => ({}));
      return { ok: false, message: b.error || `Saving the token failed (${res.status}).` };
    }
    return { ok: true, message: "Push notifications enabled on this device." };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}
