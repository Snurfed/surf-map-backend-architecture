// src/utils/MediaTransferStore.js
let _file = null;

export function setMediaFile(f) {
  _file = f || null;
}

export function getMediaFile() {
  return _file;
}

export function clearMediaFile() {
  _file = null;
}
