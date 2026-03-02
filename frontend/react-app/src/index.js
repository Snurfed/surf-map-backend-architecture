import "./bootstrap/authFetch";
import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";     // ← exact casing, no leading slash, no double slashes
import "./index.css";

const el = document.getElementById("root");
if (!el) throw new Error('#root not found');
createRoot(el).render(<App />);
