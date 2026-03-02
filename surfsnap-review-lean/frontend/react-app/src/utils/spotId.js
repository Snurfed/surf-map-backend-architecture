// A tiny helper to make every spot uniquely addressable.
export const slug = (s = "") =>
    String(s).toLowerCase().trim()
      .replace(/['’]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  
  export const formatLatLng = ({ lat, lng }) =>
    `${Number(lat).toFixed(4)}, ${Number(lng).toFixed(4)}`;
  
  // Deterministic ID (works even if your data file has no id field).
  export const makeSpotId = ({ name, lat, lng }) =>
    `${slug(name)}_${Number(lat).toFixed(4)}_${Number(lng).toFixed(4)}`;
  
  // Secondary label to disambiguate duplicates.
  export const spotSubtitle = (s = {}) =>
    s.region || s.island || s.city || s.state || s.country || formatLatLng(s);
  