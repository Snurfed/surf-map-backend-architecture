import Foundation
import AVFoundation

// Pure Swift helper, no @objc needed here
public class VideoCompressor: NSObject {

    public func compress(
        path: String,
        start: Double?,
        end: Double?,
        targetWidth: Double?,
        bitrateMbps: Double?,
        completion: @escaping (_ result: [String: Any]?, _ error: Error?) -> Void
    ) {
        // Normalize URL
        let url: URL
        if path.hasPrefix("file://") {
            url = URL(string: path) ?? URL(fileURLWithPath: (path as NSString).expandingTildeInPath)
        } else {
            url = URL(fileURLWithPath: (path as NSString).expandingTildeInPath)
        }

        let asset = AVURLAsset(url: url)

        // Use a 720p preset as a good default
        let preset = AVAssetExportPreset1280x720
        guard AVAssetExportSession.exportPresets(compatibleWith: asset).contains(preset),
              let exportSession = AVAssetExportSession(asset: asset, presetName: preset) else {
            let err = NSError(
                domain: "VideoCompressor",
                code: -1,
                userInfo: [NSLocalizedDescriptionKey: "Export preset not supported"]
            )
            completion(nil, err)
            return
        }

        // Output URL in temp directory
        let tempDir = URL(fileURLWithPath: NSTemporaryDirectory(), isDirectory: true)
        let outputURL = tempDir.appendingPathComponent("snurfed_compressed_\(UUID().uuidString).mp4")

        exportSession.outputURL = outputURL
        exportSession.outputFileType = .mp4

        // Optional trim
        if let start = start {
            let startTime = CMTime(seconds: max(0, start), preferredTimescale: 600)
            let durationSeconds: Double
            if let end = end, end > start {
                durationSeconds = end - start
            } else {
                durationSeconds = CMTimeGetSeconds(asset.duration) - start
            }
            let duration = CMTime(seconds: max(0.1, durationSeconds), preferredTimescale: 600)
            exportSession.timeRange = CMTimeRange(start: startTime, duration: duration)
        }

        // Bitrate hint – AVAssetExportSession doesn’t expose direct control, but we log it
        if let bitrateMbps = bitrateMbps {
            let bitsPerSecond = Int(bitrateMbps * 1_000_000.0)
            print("[VideoCompressor] Requested bitrate ~\(bitsPerSecond) bps")
        }

        exportSession.shouldOptimizeForNetworkUse = true

        exportSession.exportAsynchronously {
            switch exportSession.status {
            case .completed:
                let durationSec = CMTimeGetSeconds(asset.duration)
                let fileSize = (try? FileManager.default
                    .attributesOfItem(atPath: outputURL.path)[.size] as? NSNumber)?
                    .intValue ?? 0

                let payload: [String: Any] = [
                    "path": outputURL.absoluteString,
                    "size": fileSize,
                    "duration": durationSec
                ]
                completion(payload, nil)

            case .failed, .cancelled:
                let error = exportSession.error ?? NSError(
                    domain: "VideoCompressor",
                    code: -2,
                    userInfo: [NSLocalizedDescriptionKey: "Export failed"]
                )
                completion(nil, error)

            default:
                let error = exportSession.error ?? NSError(
                    domain: "VideoCompressor",
                    code: -3,
                    userInfo: [NSLocalizedDescriptionKey: "Unknown export state"]
                )
                completion(nil, error)
            }
        }
    }
}

