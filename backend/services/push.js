// backend/services/push.js
const admin = require('firebase-admin');


let initialized = false;
function initFirebase() {
if (initialized) return;
const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
if (!raw) return; // push disabled
try {
const creds = JSON.parse(raw);
if (!admin.apps.length) {
admin.initializeApp({ credential: admin.credential.cert(creds) });
}
initialized = true;
} catch (e) {
console.error('⚠️ Failed to init Firebase admin:', e.message);
}
}


async function sendPushToTokens(tokens, { title, body, data }) {
initFirebase();
if (!initialized || !tokens?.length) return { sent: 0 };
try {
const res = await admin.messaging().sendEachForMulticast({
tokens,
notification: { title, body },
data: Object.fromEntries(Object.entries(data || {}).map(([k,v]) => [k, String(v)])),
android: { priority: 'high' },
apns: { payload: { aps: { sound: 'default' } } }
});
return { sent: res.successCount || 0 };
} catch (e) {
console.error('⚠️ push error:', e.message);
return { sent: 0 };
}
}


module.exports = { sendPushToTokens };