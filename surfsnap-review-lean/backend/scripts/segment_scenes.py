# segment_scenes.py
from scenedetect import VideoManager, SceneManager
from scenedetect.detectors import ContentDetector

def segment_scenes(video_path):
    video_manager = VideoManager([video_path])
    scene_manager = SceneManager()
    scene_manager.add_detector(ContentDetector(threshold=30.0))

    video_manager.set_downscale_factor()
    video_manager.start()
    scene_manager.detect_scenes(frame_source=video_manager)
    scene_list = scene_manager.get_scene_list()

    scenes = []
    for i, (start, end) in enumerate(scene_list):
        scenes.append({
            "scene": i + 1,
            "start": start.get_seconds(),
            "end": end.get_seconds()
        })

    video_manager.release()
    return scenes
