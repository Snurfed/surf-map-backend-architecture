from ultralytics import YOLO

def detect_objects(video_path):
    model = YOLO("yolov8n.pt")  # tiny YOLO for faster inference
    
    # COCO class IDs for person=0, surfboard=36
    surf_classes = ["person", "surfboard"]
    
    detections_summary = []
    
    # Run YOLO in streaming mode
    for result in model(video_path, stream=True, verbose=False):
        frame_data = []
        for box in result.boxes:
            cls_id = int(box.cls)
            cls_name = model.names[cls_id]
            
            # ✅ Only keep surfers & surfboards
            if cls_name in surf_classes:
                confidence = float(box.conf)
                xyxy = box.xyxy.cpu().tolist()[0]  # [x1, y1, x2, y2]
                
                frame_data.append({
                    "class": cls_name,
                    "confidence": round(confidence, 3),
                    "bbox": xyxy
                })
                
        if frame_data:
            detections_summary.append(frame_data)
    
    return detections_summary
