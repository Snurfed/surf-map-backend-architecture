import sys
import json
from ultralytics import YOLO

# ✅ Ensure correct usage
if len(sys.argv) < 2:
    print("Usage: python3 analyze_video.py <video_path>")
    sys.exit(1)

video_path = sys.argv[1]

# ✅ Load YOLO model (pretrained on COCO - detects people, surfboards, boats, etc.)
# You can later swap with a fine-tuned surf-specific model if needed.
model = YOLO("yolov8n.pt")

# ✅ Run detection frame-by-frame (stream=True prevents RAM overload)
results = model.predict(source=video_path, stream=True)

all_detections = []

for frame in results:
    frame_detections = []
    for box in frame.boxes:
        cls_id = int(box.cls[0])  # class ID
        cls_name = model.names[cls_id]  # class name
        confidence = float(box.conf[0])  # confidence score
        bbox = [float(x) for x in box.xyxy[0].tolist()]  # [x1, y1, x2, y2]

        frame_detections.append({
            "class": cls_name,
            "confidence": round(confidence, 4),  # Rounded for cleaner JSON
            "bbox": bbox
        })
    # Only keep frames that actually have detections
    if frame_detections:
        all_detections.extend(frame_detections)

# ✅ Output a clean JSON payload that Node.js can safely parse
output = {
    "detections": all_detections,  # single flattened array of detections
    "scenes": [],      # placeholder for future scene detection
    "faces": [],       # placeholder for future face detection
    "highlights": []   # placeholder for future highlight extraction
}

# ✅ Ensure output is valid JSON for Node.js
print(json.dumps(output))
