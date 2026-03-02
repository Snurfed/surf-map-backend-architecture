import MapSwitch from "./common/MapSwitch"; // add this import

// ...inside your return, in the header bar:
<div
  style={{
    height: 56,
    display: "flex",
    alignItems: "center",
    gap: 12,
    padding: "0 12px",
    borderBottom: "1px solid #eee",
    background: "#fff",
    position: "sticky",
    top: 0,
    zIndex: 5,
  }}
>
  <div style={{ fontWeight: 700, fontSize: 16 }}>Surf Map</div>
  <div style={{ flex: 1 }} />
  <MapSwitch active="surf" />
</div>
