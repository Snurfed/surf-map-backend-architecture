import React, { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';

const API_BASE = process.env.REACT_APP_API_URL || "http://localhost:3001";

function useQuery() {
  return new URLSearchParams(useLocation().search);
}

const getMediaUrl = (path) => {
  if (!path) return `${API_BASE}/uploads/default-thumbnail.jpg`;
  if (path.startsWith("http")) return path;
  const clean = path.replace(/^\/+/, "");
  return `${API_BASE}/${encodeURIComponent(clean)}`;
};

export default function VideoGallery() {
  const query = useQuery();
  const spotName = query.get("spot");
  const [videos, setVideos] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!spotName) return;

    const load = async () => {
      setLoading(true);
      try {
        const res = await fetch(`${API_BASE}/api/videos-by-spot?spot=${encodeURIComponent(spotName)}`);
        const data = await res.json();
        setVideos(Array.isArray(data) ? data : []);
      } catch (err) {
        console.error("❌ Error fetching videos:", err);
      } finally {
        setLoading(false);
      }
    };

    load();
  }, [spotName]);

  return (
    <div style={{ padding: '20px' }}>
      <h2>🎬 Videos for {spotName}</h2>

      {loading ? (
        <p>Loading...</p>
      ) : videos.length === 0 ? (
        <p>No videos yet.</p>
      ) : (
        <div style={{ display: 'grid', gap: '10px' }}>
          {videos.map((video, idx) => {
            const videoUrl = getMediaUrl(video.video_url);
            const poster = getMediaUrl(video.metadata?.thumbnailUrl);

            return (
              <video
                key={idx}
                src={videoUrl}
                poster={poster}
                controls
                style={{
                  width: '100%',
                  maxHeight: '400px',
                  borderRadius: '8px',
                  background: '#000'
                }}
                onError={(e) => {
                  console.warn(`⚠️ Failed to load video: ${videoUrl}`);
                  e.target.poster = getMediaUrl("uploads/default-thumbnail.jpg");
                }}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}
