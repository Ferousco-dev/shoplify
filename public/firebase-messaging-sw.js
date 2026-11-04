/* Firebase Cloud Messaging service worker — receives push notifications while
 * the site is closed. The Firebase config is passed as URL query params at
 * registration time (see lib/push-client.ts), so nothing is hardcoded here. */
importScripts("https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js");

const params = new URL(self.location.href).searchParams;
const config = {
  apiKey: params.get("apiKey"),
  authDomain: params.get("authDomain"),
  projectId: params.get("projectId"),
  messagingSenderId: params.get("messagingSenderId"),
  appId: params.get("appId"),
};

if (config.apiKey && config.projectId) {
  firebase.initializeApp(config);
  const messaging = firebase.messaging();
  messaging.onBackgroundMessage((payload) => {
    const n = payload.notification || {};
    self.registration.showNotification(n.title || "Alivio Hub", {
      body: n.body || "",
      icon: "/favicon.ico",
      data: { link: (payload.fcmOptions && payload.fcmOptions.link) || "/dashboard/hub" },
    });
  });
  self.addEventListener("notificationclick", (event) => {
    event.notification.close();
    const link = (event.notification.data && event.notification.data.link) || "/dashboard/hub";
    event.waitUntil(clients.openWindow(link));
  });
}
