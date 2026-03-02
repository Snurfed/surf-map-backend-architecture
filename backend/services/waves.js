// backend/services/waves.js
const { createNotification } = require('./notify');


async function notifyWaveSubscribers({ pool, io, spotId, waveHeight, mediaId }) {
// find subscribers who want this range
const { rows } = await pool.query(
`SELECT user_id FROM wave_subscriptions
WHERE spot_id=$1 AND enabled=true AND $2 >= min_height AND $2 <= max_height`,
[spotId, waveHeight]
);
for (const r of rows) {
await createNotification({
pool, io,
userId: r.user_id,
type: 'wave_alert',
title: 'Wave Alert',
body: `Spot ${spotId}: ~${waveHeight} ft reported`,
data: { spotId, waveHeight: String(waveHeight), mediaId }
});
}
}


module.exports = { notifyWaveSubscribers };