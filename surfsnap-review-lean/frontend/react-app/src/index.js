// src/index.js

import React from 'react';
import ReactDOM from 'react-dom/client';

// Since your file is named App.jsx, explicitly import it:
import App from './App.jsx';

import './index.css';  // this file already exists

// Grab the <div id="root"> from public/index.html
const rootElement = document.getElementById('root');
const root = ReactDOM.createRoot(rootElement);

// Render your App once—no StrictMode to avoid Leaflet double-initialize in dev
root.render(
  <App />
);
