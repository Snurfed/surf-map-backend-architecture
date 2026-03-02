// src/lib/push.js
import { PushNotifications } from '@capacitor/push-notifications';
import { LocalNotifications } from '@capacitor/local-notifications';


const API_BASE = process.env.REACT_APP_API_BASE || 'http://localhost:3001';


export async function ensurePushPermissions() {
try {
const perms = await PushNotifications.checkPermissions();
if (perms.receive !== 'granted') {
const req = await PushNotifications.requestPermissions();
return req.receive === 'granted';
}
return true;
} catch {
return false;
}
}


export async function registerDeviceToken({ platform, token, authToken }) {
await fetch(`${API_BASE}/api/alerts/register-device`, {
method: 'POST',
headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
body: JSON.stringify({ platform, token })
});
}


export async function initPush({ authToken, onNotification }) {
const has = await ensurePushPermissions();
if (!has) return { enabled: false };


await PushNotifications.register();


PushNotifications.addListener('registration', async (token) => {
const platform = (window?.Capacitor?.getPlatform?.() || 'web');
await registerDeviceToken({ platform, token: token.value, authToken });
});


PushNotifications.addListener('pushNotificationReceived', (n) => {
onNotification?.(n);
});


// local notifications fallback sample
try { await LocalNotifications.requestPermissions(); } catch {}
return { enabled: true };
}


export async function showLocalNotification({ title, body }) {
try {
await LocalNotifications.schedule({ notifications: [{ id: Date.now() % 2147483647, title, body }] });
} catch {}
}