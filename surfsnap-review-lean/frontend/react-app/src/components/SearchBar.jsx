import React, { useEffect, useMemo, useRef, useState } from "react";

/* ---------- helpers ---------- */

// debounce
function useDebounce(value, delay = 200) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(id);
  }, [value, delay]);
  return debounced;
}

// slug + deterministic id (if your data doesn’t already have one)
const slug = (s = "") =>
  String(s).toLowerCase().trim()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

const ensureSpotId = (s) =>
  s.id ||
  `${slug(s.name)}_${Number(s.lat).toFixed(4)}_${Number(s.lng).toFixed(4)}`;

const formatLatLng = (s) =>
  `${Number(s.lat).toFixed(4)}, ${Number(s.lng).toFixed(4)}`;

const subtitleFor = (s) =>
  s.region || s.island || s.city || s.state || s.country || formatLatLng(s);

// basic fuzzy match with a light score (prefix > includes > fuzzy)
function score(name, query) {
  const n = name.toLowerCase();
  const q = query.toLowerCase();
  if (!q) return 0;
  if (n.startsWith(q)) return 0;          // best
  if (n.includes(q)) return 1;            // good

  // one-edit fuzzy
  let i = 0, j = 0, edits = 0;
  while (i < n.length && j < q.length) {
    if (n[i] === q[j]) { i++; j++; }
    else {
      edits++;
      if (edits > 1) return 999;
      if (n.length > q.length) i++;
      else if (q.length > n.length) j++;
      else { i++; j++; }
    }
  }
  if (i < n.length || j < q.length) edits++;
  return edits <= 1 ? 2 : 999;            // okay vs. no match
}

const highlight = (text, q) => {
  if (!q) return text;
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  if (i === -1) return text;
  return (
    <>
      {text.slice(0, i)}
      <mark style={{ background: "transparent", fontWeight: 600 }}>
        {text.slice(i, i + q.length)}
      </mark>
      {text.slice(i + q.length)}
    </>
  );
};

/* ---------- component ---------- */

export default function SearchBar({ spots = [], onSelect, placeholder = "Search surf spots..." }) {
  const [text, setText] = useState("");
  const debounced = useDebounce(text, 200);
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(-1);
  const rootRef = useRef(null);
  const listRef = useRef(null);
  const inputRef = useRef(null);

  // normalize spots with stable ids
  const normalizedSpots = useMemo(
    () =>
      (spots || []).map((s) => ({
        ...s,
        id: ensureSpotId(s),
      })),
    [spots]
  );

  const results = useMemo(() => {
    if (!debounced) return [];
    // score, filter, then sort by score then name
    const scored = normalizedSpots
      .map((s) => ({ s, sc: score(s.name || "", debounced) }))
      .filter((x) => x.sc !== 999)
      .sort((a, b) => a.sc - b.sc || (a.s.name || "").localeCompare(b.s.name || ""));
    // avoid duplicates by id
    const seen = new Set();
    const dedup = [];
    for (const { s } of scored) {
      if (!seen.has(s.id)) {
        seen.add(s.id);
        dedup.push(s);
      }
      if (dedup.length >= 50) break;
    }
    return dedup;
  }, [debounced, normalizedSpots]);

  useEffect(() => {
    const onDocMouseDown = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) {
        setOpen(false);
        setHighlighted(-1);
      }
    };
    document.addEventListener("mousedown", onDocMouseDown);
    return () => document.removeEventListener("mousedown", onDocMouseDown);
  }, []);

  const choose = (spot) => {
    if (!spot) return;
    onSelect?.(spot);    // returns the full spot (includes id/lat/lng/region)
    setText("");
    setOpen(false);
    setHighlighted(-1);
    // keep focus on the map, not the input
    inputRef.current?.blur();
  };

  const onKeyDown = (e) => {
    if (!open) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlighted((i) => Math.min(i + 1, results.length - 1));
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlighted((i) => Math.max(i - 1, 0));
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      if (highlighted >= 0) choose(results[highlighted]);
      else if (results.length === 1) choose(results[0]);
      return;
    }
    if (e.key === "Escape") {
      setOpen(false);
      setHighlighted(-1);
      return;
    }
  };

  const inputRadius = open || text ? "20px 20px 0 0" : "20px";

  return (
    <div ref={rootRef} style={{ position: "relative", width: "100%", zIndex: 5000 }}>
      <input
        ref={inputRef}
        type="text"
        value={text}
        onChange={(e) => { setText(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls="spot-search-list"
        style={{
          width: "100%",
          padding: "12px 44px 12px 14px",
          borderRadius: inputRadius,
          border: "1px solid rgba(0,0,0,.16)",
          fontSize: 15,
          outline: "none",
          background: "#fff",
          boxShadow: "0 8px 18px rgba(0,0,0,.08)",
        }}
      />

      {text && (
        <button
          onClick={() => { setText(""); setOpen(false); setHighlighted(-1); }}
          aria-label="Clear"
          style={{
            position: "absolute",
            right: 12, top: "50%", transform: "translateY(-50%)",
            background: "none", border: "none", cursor: "pointer",
            fontSize: 18, color: "#9ca3af"
          }}
        >
          ×
        </button>
      )}

      {open && results.length > 0 && (
        <ul
          id="spot-search-list"
          ref={listRef}
          role="listbox"
          style={{
            position: "absolute",
            top: "calc(100% - 1px)", left: 0, right: 0,
            background: "#fff",
            borderRadius: "0 0 16px 16px",
            boxShadow: "0 16px 30px rgba(0,0,0,.12)",
            maxHeight: 420, overflowY: "auto",
            margin: 0, padding: 0, listStyle: "none",
          }}
        >
          {results.map((s, i) => {
            const active = highlighted === i;
            return (
              <li
                key={s.id}
                role="option"
                aria-selected={active}
                onMouseEnter={() => setHighlighted(i)}
                onMouseDown={(e) => e.preventDefault()} // prevent blur before click
                onClick={() => choose(s)}
                style={{
                  padding: "10px 14px",
                  cursor: "pointer",
                  background: active ? "#f3f4f6" : "#fff",
                  borderBottom: "1px solid #f1f5f9",
                  display: "flex",
                  flexDirection: "column",
                  gap: 4
                }}
              >
                <div style={{ fontSize: 15, color: "#0f172a" }}>
                  {highlight(s.name || "", debounced)}
                </div>
                <div style={{ fontSize: 12, color: "#6b7280" }}>
                  {subtitleFor(s)} • {formatLatLng(s)}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {open && text && results.length === 0 && (
        <div
          style={{
            position: "absolute",
            top: "calc(100% - 1px)", left: 0, right: 0,
            background: "#fff",
            borderRadius: "0 0 16px 16px",
            boxShadow: "0 16px 30px rgba(0,0,0,.12)",
            padding: "12px 14px",
            color: "#6b7280"
          }}
        >
          No matches
        </div>
      )}
    </div>
  );
}
