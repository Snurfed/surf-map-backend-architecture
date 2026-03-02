import React, { useEffect, useRef, useState } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import defaultProfilePic from "../assets/default-profile.png";
import Modal from "react-modal";

const API_BASE = process.env.REACT_APP_API_URL || "http://localhost:3001";

const getProfilePicUrl = (path) => {
  if (!path) return defaultProfilePic;
  if (path.startsWith("http")) return path;
  return `${API_BASE}/${path.replace(/^\/+/, "")}`;
};

function Profile() {
  // ... your full Profile component goes here
}

export default Profile;
